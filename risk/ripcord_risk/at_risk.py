"""`/markets/at-risk`: real Phoenix accounts closest to liquidation right now.

Phoenix has no public "list all traders" route, so we watch a list of known traders. The list is
built from real liquidations (`data/liquidations.py resolve` records each liquidatee's trader
PDA → authority): people who were liquidated recently and still trade with leverage.

    uv run python -m ripcord_risk.at_risk build     # data/liq/trader_pdas.json → watchlist.json
    uv run python -m ripcord_risk.at_risk scan      # print the current top 20
    uv run python -m ripcord_risk.at_risk refs      # data/watchlist_refs.txt for a host secret

Watchlist source, first match: env RIPCORD_WATCHLIST_REFS ("authority:pdaIndex:subaccountIndex"
comma-separated, e.g. a Hugging Face Space secret, so real wallets never sit in a public repo),
then the file RIPCORD_WATCHLIST / data/watchlist.json. No watchlist → the route returns [].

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
from .engine import SIGMA_STALE, fetch_sigma, lot_decimals, snapshot_from_trader_view
from .schemas import RiskSnapshot, TraderRef

DEFAULT_WATCHLIST = RISK_DIR / "data" / "watchlist.json"
TTL_S = 60.0
SIGMA_TTL_S = 300.0
SIGMA_RETRY_S = 30.0  # how long a fallback σ (failed fetch) is reused before trying again
MAX_WATCH = 300
WORKERS = 3  # Phoenix answers 429 above a few req/s


def watchlist_path() -> Path:
    return Path(os.environ.get("RIPCORD_WATCHLIST", DEFAULT_WATCHLIST))


def parse_refs(text: str) -> list[TraderRef]:
    out = []
    for item in text.replace("\n", ",").split(","):
        parts = item.strip().split(":")
        if parts[0]:
            out.append(TraderRef(authority=parts[0],
                                 pda_index=int(parts[1]) if len(parts) > 1 else 0,
                                 subaccount_index=int(parts[2]) if len(parts) > 2 else 0))
    return out[:MAX_WATCH]


def refs_text(refs: list[TraderRef]) -> str:
    return ",".join(f"{r.authority}:{r.pda_index}:{r.subaccount_index}" for r in refs)


def load_watchlist() -> list[TraderRef]:
    if inline := os.environ.get("RIPCORD_WATCHLIST_REFS", "").strip():
        return parse_refs(inline)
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


def build_watchlist(
    liq_dir: Path = RISK_DIR / "data" / "liq",
    symbols: tuple[str, ...] | None = None,
) -> int:
    """Unique liquidated traders, most recently liquidated first (most likely still active)."""
    from .data import liquidations as L

    resolved = {}
    sig_p = liq_dir / "resolved_sigs.jsonl"
    if sig_p.exists():
        for line in sig_p.read_text().splitlines():
            r = json.loads(line)
            resolved[r["signature"]] = r
    start, end = L.day_ms(L.WINDOW_FROM), L.day_ms(L.WINDOW_TO)
    events = []
    for sym in symbols or L.DEFAULT_SYMBOLS:
        events += L.group_events(L.load_fills(sym, start, end, liq_dir))
    events.sort(key=lambda e: e.ts, reverse=True)
    seen, rows = set(), []
    for e in events:
        r = resolved.get(e.signature) or {}
        if not r.get("authority"):
            continue
        k = (r["authority"], r.get("pdaIndex", 0), r.get("subaccountIndex", 0))
        if k in seen:
            continue
        seen.add(k)
        rows.append({"authority": k[0], "pdaIndex": k[1], "subaccountIndex": k[2],
                     "lastLiquidatedAt": e.ts, "lastLiquidatedSymbol": e.symbol})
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
        self._running = False

    def _sigma_for(self, sym: str) -> float:
        hit = self._sigma.get(sym)
        if hit and time.time() - hit[1] < SIGMA_TTL_S:
            return hit[0]
        s = fetch_sigma(self.client, sym)
        # A fallback σ (fetch failed) is cached only briefly, so a fresh one replaces it soon.
        ttl_start = time.time() - (SIGMA_TTL_S - SIGMA_RETRY_S if SIGMA_STALE.get(sym) else 0)
        self._sigma[sym] = (s, ttl_start)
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
        try:
            dec = lot_decimals(self.client)
        except (PhoenixUnavailable, AttributeError):
            dec = None
        return snapshot_from_trader_view(tv, sigma, ref, lot_dec=dec)

    def scan(self, watch: list[TraderRef]) -> list[RiskSnapshot]:
        with ThreadPoolExecutor(WORKERS) as ex:
            snaps = [s for s in ex.map(self._one, watch) if s is not None]
        snaps.sort(key=rank_key)
        return snaps

    def refresh(self) -> None:
        res = self.scan(load_watchlist())
        with self._lock:
            self._result, self._ts = res, time.time()

    def _refresh_bg(self) -> None:
        try:
            self.refresh()
        finally:
            self._running = False

    def get(self, limit: int) -> list[RiskSnapshot]:
        """First call scans synchronously; afterwards serve the last result and refresh in the
        background when it is older than TTL_S, so a page load never waits on 300 lookups."""
        if self._ts == 0.0 and not self._running:
            self.refresh()
        elif self._ts == 0.0:
            return []  # warm-up scan still running (started at API startup)
        elif time.time() - self._ts > TTL_S and not self._running:
            self._running = True
            threading.Thread(target=self._refresh_bg, daemon=True).start()
        with self._lock:
            return self._result[:limit]

    def warm_up(self) -> None:
        if not self._running and load_watchlist():
            self._running = True
            threading.Thread(target=self._refresh_bg, daemon=True).start()

    @property
    def age_s(self) -> float | None:
        return None if self._ts == 0.0 else time.time() - self._ts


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
    elif cmd == "refs":
        n = int(sys.argv[2]) if len(sys.argv) > 2 else MAX_WATCH
        out = RISK_DIR / "data" / "watchlist_refs.txt"  # gitignored (real wallets)
        refs = load_watchlist()[:n]
        out.write_text(refs_text(refs))
        print(f"{len(refs)} refs, {out.stat().st_size / 1e3:.1f} kB → {out}")
    else:
        t0 = time.time()
        res = AtRiskScanner().scan(load_watchlist())
        print(f"{len(res)} accounts with open positions ({time.time() - t0:.1f}s)")
        for s in res[:20]:
            pos = ", ".join(f"{p.symbol} {p.side} lev {p.leverage:.1f}" for p in s.positions)
            print(f"{s.trader.authority[:6]}… tier={s.tier:<12} score={s.score:>7.1f} "
                  f"p1h={s.p_liq.h1h:.3f} σd={s.sigma_distance}  [{pos}]")
