"""`/markets/at-risk`: real Phoenix accounts closest to liquidation right now.

Phoenix has no public "list all traders" route, so we watch a list of known traders. The list is
built from real liquidations (`data/liquidations.py resolve` records each liquidatee's trader
PDA → authority): people who were liquidated recently and still trade with leverage.

    uv run python -m ripcord_risk.at_risk build     # data/liq/trader_pdas.json → watchlist.json
    uv run python -m ripcord_risk.at_risk scan      # print the current top 20

The scan is cached (TTL) and fans out over a small thread pool so a page load costs nothing.
"""

from __future__ import annotations

import json
import math
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .data.phoenix import RISK_DIR, PhoenixClient, PhoenixUnavailable, trader_pda
from .engine import fetch_sigma, snapshot_from_trader_view
from .schemas import RiskSnapshot, TraderRef

DEFAULT_WATCHLIST = RISK_DIR / "data" / "watchlist.json"
TTL_S = 60.0
SIGMA_TTL_S = 300.0
MAX_WATCH = 300
WORKERS = 6


def watchlist_path() -> Path:
    return Path(os.environ.get("RIPCORD_WATCHLIST", DEFAULT_WATCHLIST))


def load_watchlist() -> list[TraderRef]:
    p = watchlist_path()
    if not p.exists():
        return []
    out = []
    for r in json.loads(p.read_text())[:MAX_WATCH]:
        out.append(
            TraderRef(
                authority=r["authority"],
                pda_index=r.get("pdaIndex", 0),
                subaccount_index=r.get("subaccountIndex", 0),
            )
        )
    return out


def build_watchlist(pdas_file: Path = RISK_DIR / "data" / "liq" / "trader_pdas.json") -> int:
    pdas = json.loads(pdas_file.read_text()) if pdas_file.exists() else {}
    seen = set()
    rows = []
    for v in pdas.values():
        if not v.get("authority"):
            continue
        k = (v["authority"], v.get("pdaIndex", 0), v.get("subaccountIndex", 0))
        if k in seen:
            continue
        seen.add(k)
        rows.append({"authority": k[0], "pdaIndex": k[1], "subaccountIndex": k[2]})
    p = watchlist_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(rows, indent=1))
    return len(rows)


def rank_key(s: RiskSnapshot) -> tuple[float, float]:
    p = s.p_liq.h1h if math.isfinite(s.p_liq.h1h) else 0.0
    return (-p, -s.score)


class AtRiskScanner:
    def __init__(self, client: PhoenixClient | None = None):
        self.client = client or PhoenixClient(retries=2, cache=False)
        self._lock = threading.Lock()
        self._result: list[RiskSnapshot] = []
        self._ts = 0.0
        self._sigma: dict[str, tuple[float, float]] = {}

    def _sigma_for(self, sym: str) -> float:
        hit = self._sigma.get(sym)
        if hit and time.time() - hit[1] < SIGMA_TTL_S:
            return hit[0]
        s = fetch_sigma(self.client, sym)
        self._sigma[sym] = (s, time.time())
        return s

    def _one(self, ref: TraderRef) -> RiskSnapshot | None:
        try:
            tv = self.client.trader_view(trader_pda(ref.authority, ref.pda_index,
                                                    ref.subaccount_index))
        except (PhoenixUnavailable, ValueError):
            return None
        if not any(_nonzero(p) for p in tv.get("positions", [])):
            return None
        syms = {str(p.get("symbol")) for p in tv.get("positions", [])}
        sigma = {s: self._sigma_for(s) for s in syms}
        return snapshot_from_trader_view(tv, sigma, ref)

    def scan(self, watch: list[TraderRef]) -> list[RiskSnapshot]:
        with ThreadPoolExecutor(WORKERS) as ex:
            snaps = [s for s in ex.map(self._one, watch) if s is not None]
        snaps.sort(key=rank_key)
        return snaps

    def get(self, limit: int) -> list[RiskSnapshot]:
        with self._lock:
            if time.time() - self._ts > TTL_S:
                self._result = self.scan(load_watchlist())
                self._ts = time.time()
            return self._result[:limit]


def _nonzero(p: dict) -> bool:
    ps = p.get("positionSize")
    v = ps.get("value") if isinstance(ps, dict) else ps
    try:
        return float(v or 0) != 0
    except (TypeError, ValueError):
        return False


_scanner: AtRiskScanner | None = None


def scanner() -> AtRiskScanner:
    global _scanner
    if _scanner is None:
        _scanner = AtRiskScanner()
    return _scanner


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "scan"
    if cmd == "build":
        print(f"watchlist: {build_watchlist()} traders → {watchlist_path()}")
    else:
        t0 = time.time()
        res = AtRiskScanner().scan(load_watchlist())
        print(f"{len(res)} accounts with open positions ({time.time() - t0:.1f}s)")
        for s in res[:20]:
            pos = ", ".join(f"{p.symbol} {p.side} lev {p.leverage:.1f}" for p in s.positions)
            print(f"{s.trader.authority[:6]}… tier={s.tier:<12} score={s.score:>7.1f} "
                  f"p1h={s.p_liq.h1h:.3f} σd={s.sigma_distance}  [{pos}]")
