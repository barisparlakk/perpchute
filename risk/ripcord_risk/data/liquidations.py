"""Real Phoenix liquidation events for the replay lab (S5 / D-005, D-008).

Pipeline (each stage is resumable and caches to risk/data/liq/, which is gitignored):

1. scan     GET /v1/trades/{symbol}/fills over a fixed window, newest-first, 1000/page. Keep rows
            with instructionType == LiquidateViaMarketOrder. Cursor checkpointed after every page,
            so a network burst only costs a re-run.
2. events   Group liquidation fills by transactionSignature (fills are not events). Side of the
            liquidated position = opposite of the fill's baseQty sign (verified on mainnet:
            baseQty −6.54 ↔ liquidation-history side LONG).
3. resolve  Helius getTransaction(signature) → program log
            "Position side for trader [32 bytes] on asset N: Long|Short" → trader PDA, then
            GET /v1/view/trader/{pda} → authority, pdaIndex, subaccountIndex.

CLI:
    uv run python -m ripcord_risk.data.liquidations scan    --symbols SOL,BTC,ETH
    uv run python -m ripcord_risk.data.liquidations resolve --symbols SOL,BTC,ETH
    uv run python -m ripcord_risk.data.liquidations summary --symbols SOL,BTC,ETH
"""

from __future__ import annotations

import argparse
import collections
import json
import re
import threading
import time
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .phoenix import RISK_DIR, PhoenixClient, PhoenixUnavailable
from .solana import b58encode

LIQ_IX = "LiquidateViaMarketOrder"
LIQ_DIR = RISK_DIR / "data" / "liq"

# Fixed window (D-005) so every run is reproducible.
WINDOW_FROM = "2026-11-03"
WINDOW_TO = "2026-12-03"
DEFAULT_SYMBOLS = ("SOL", "BTC", "ETH")

_LOG_RE = re.compile(r"Position side for trader \[([\d,\s]+)\] on asset (\d+): (\w+)")


def day_ms(d: str) -> int:
    return int(datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=UTC).timestamp() * 1000)


def iso_ms(ts: str) -> int:
    return int(datetime.fromisoformat(ts).timestamp() * 1000)


def _tag(symbol: str, start_ms: int, end_ms: int) -> str:
    return f"{symbol}_{start_ms}_{end_ms}"


# --- 1. scan ----------------------------------------------------------------------------------


def scan(
    symbol: str,
    start_ms: int,
    end_ms: int,
    client: PhoenixClient,
    out_dir: Path = LIQ_DIR,
    page_sleep: float = 0.3,
    max_pages: int | None = None,
    log=print,
) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    tag = _tag(symbol, start_ms, end_ms)
    state_p = out_dir / f"{tag}.state.json"
    rows_p = out_dir / f"{tag}.fills.jsonl"
    st: dict[str, Any] = (
        json.loads(state_p.read_text())
        if state_p.exists()
        else {"symbol": symbol, "from": start_ms, "to": end_ms, "cursor": None, "done": False,
              "pages": 0, "fills": 0, "typeCounts": {}, "oldestTs": None}
    )
    if st["done"]:
        return st
    counts = collections.Counter(st["typeCounts"])
    t0 = time.time()
    while not st["done"]:
        page = client.market_fills(symbol, start_ms, end_ms, 1000, st["cursor"])
        data = page.get("data", [])
        liq = [r for r in data if r.get("instructionType") == LIQ_IX]
        if liq:
            with rows_p.open("a") as f:
                for r in liq:
                    f.write(json.dumps(r) + "\n")
        counts.update(r.get("instructionType", "?") for r in data)
        st["pages"] += 1
        st["fills"] += len(data)
        if data:
            st["oldestTs"] = data[-1].get("timestamp")
        st["typeCounts"] = dict(counts)
        st["cursor"] = page.get("nextCursor")
        st["done"] = not page.get("hasMore") or not st["cursor"] or not data
        state_p.write_text(json.dumps(st))
        if st["pages"] % 25 == 0:
            log(f"{symbol}: {st['pages']} pages, {st['fills']} fills, "
                f"{counts.get(LIQ_IX, 0)} liq fills, at {st['oldestTs']} ({time.time()-t0:.0f}s)")
        if max_pages and st["pages"] >= max_pages:
            break
        time.sleep(page_sleep)
    return st


def load_fills(symbol: str, start_ms: int, end_ms: int, out_dir: Path = LIQ_DIR) -> list[dict]:
    p = out_dir / f"{_tag(symbol, start_ms, end_ms)}.fills.jsonl"
    if not p.exists():
        return []
    seen: set[tuple] = set()
    out = []
    for line in p.read_text().splitlines():
        r = json.loads(line)
        k = (r["transactionSignature"], r["baseQty"], r["price"], r["timestamp"])
        if k in seen:  # a page re-fetched after a crash appends duplicates
            continue
        seen.add(k)
        out.append(r)
    return out


# --- 2. events --------------------------------------------------------------------------------


@dataclass
class LiqEvent:
    signature: str
    symbol: str
    ts: int  # unix ms
    side: str  # side of the liquidated position: "long" | "short"
    size: float  # base units closed
    price: float  # size-weighted fill price
    notional_usd: float
    n_fills: int


def group_events(fills: Iterable[dict]) -> list[LiqEvent]:
    by_sig: dict[str, list[dict]] = collections.defaultdict(list)
    for r in fills:
        by_sig[r["transactionSignature"]].append(r)
    out = []
    for sig, rs in by_sig.items():
        qty = sum(float(r["baseQty"]) for r in rs)
        size = sum(abs(float(r["baseQty"])) for r in rs)
        notional = sum(abs(float(r["quoteQty"])) for r in rs)
        out.append(
            LiqEvent(
                signature=sig,
                symbol=rs[0]["marketSymbol"],
                ts=min(iso_ms(r["timestamp"]) for r in rs),
                # the liquidated trader's fill closes the position: selling (qty<0) closes a long
                side="long" if qty < 0 else "short",
                size=size,
                price=notional / size if size else float("nan"),
                notional_usd=notional,
                n_fills=len(rs),
            )
        )
    out.sort(key=lambda e: e.ts)
    return out


# --- 3. resolve -------------------------------------------------------------------------------


def parse_liquidatees(log_messages: list[str]) -> list[tuple[str, int, str]]:
    """Program logs → [(trader PDA, asset id, 'long'|'short')]."""
    out = []
    for line in log_messages or []:
        m = _LOG_RE.search(line)
        if m:
            pk = b58encode(bytes(int(x) for x in m.group(1).split(",")))
            out.append((pk, int(m.group(2)), m.group(3).lower()))
    return out


def _resolve_one(sig: str, rpc, client: PhoenixClient, pdas: dict[str, dict],
                 lock: threading.Lock) -> tuple[dict | None, str | None]:
    """→ (record, error). Record is None on a transient failure (retried next run)."""
    try:
        tx = rpc.get_transaction(sig)
    except Exception as ex:  # noqa: BLE001 — never log the RPC URL; RpcUnavailable text is safe
        return None, f"rpc fail {sig[:10]}…: {ex}"
    hits = parse_liquidatees(((tx or {}).get("meta") or {}).get("logMessages") or [])
    rec: dict[str, Any] = {"signature": sig, "traderPda": None, "logSide": None,
                           "nTargets": len(hits)}
    if not hits:
        return rec, None
    pda, _asset, side = hits[0]
    rec.update(traderPda=pda, logSide=side)
    with lock:
        known = pdas.get(pda)
    if known is None:
        try:
            tv = client.trader_view(pda)
        except PhoenixUnavailable as ex:
            # Not cached: a network burst must not mark a trader as unknown forever.
            return None, f"trader view fail {pda[:10]}…: {str(ex)[-60:]}"
        known = {
            "authority": tv.get("authority"),
            "pdaIndex": tv.get("traderPdaIndex", 0),
            "subaccountIndex": tv.get("traderSubaccountIndex", 0),
        }
        with lock:
            pdas[pda] = known
    rec.update(known)
    return rec, None


def resolve(events: list[LiqEvent], rpc, client: PhoenixClient, out_dir: Path = LIQ_DIR,
            log=print, workers: int = 4) -> dict[str, dict]:
    """signature → {traderPda, authority, pdaIndex, subaccountIndex, logSide}. Cached on disk."""
    sig_p = out_dir / "resolved_sigs.jsonl"
    pda_p = out_dir / "trader_pdas.json"
    resolved: dict[str, dict] = {}
    if sig_p.exists():
        for line in sig_p.read_text().splitlines():
            r = json.loads(line)
            resolved[r["signature"]] = r
    pdas: dict[str, dict] = json.loads(pda_p.read_text()) if pda_p.exists() else {}
    todo = list(dict.fromkeys(e.signature for e in events if e.signature not in resolved))
    log(f"resolve: {len(resolved)} cached, {len(todo)} to fetch")
    lock = threading.Lock()
    done = 0
    with sig_p.open("a") as f, ThreadPoolExecutor(workers) as ex:
        futs = [ex.submit(_resolve_one, sig, rpc, client, pdas, lock) for sig in todo]
        for fut in as_completed(futs):
            rec, err = fut.result()
            done += 1
            if err:
                log("  " + err)
            if rec is not None:
                resolved[rec["signature"]] = rec
                f.write(json.dumps(rec) + "\n")
                f.flush()
            if done % 100 == 0:
                with lock:
                    pda_p.write_text(json.dumps(pdas))
                log(f"  resolved {done}/{len(todo)}")
    pda_p.write_text(json.dumps(pdas))
    return resolved


# --- CLI --------------------------------------------------------------------------------------


def _window(a) -> tuple[int, int]:
    return day_ms(a.date_from), day_ms(a.date_to)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="ripcord_risk.data.liquidations")
    ap.add_argument("cmd", choices=["scan", "resolve", "summary"])
    ap.add_argument("--symbols", default=",".join(DEFAULT_SYMBOLS))
    ap.add_argument("--from", dest="date_from", default=WINDOW_FROM)
    ap.add_argument("--to", dest="date_to", default=WINDOW_TO)
    ap.add_argument("--max-hours", type=float, default=3.0, help="give up after this long")
    a = ap.parse_args(argv)
    deadline = time.time() + a.max_hours * 3600
    syms = [s.strip() for s in a.symbols.split(",") if s.strip()]
    start, end = _window(a)
    client = PhoenixClient(cache=False, retries=8)

    if a.cmd == "scan":
        for s in syms:
            attempt = 0
            while time.time() < deadline:  # outer retry: the dev network drops for minutes
                try:
                    st = scan(s, start, end, client)
                    print(f"{s}: done={st['done']} pages={st['pages']} fills={st['fills']} "
                          f"liqFills={st['typeCounts'].get(LIQ_IX, 0)} oldest={st['oldestTs']}")
                    break
                except PhoenixUnavailable as ex:
                    attempt += 1
                    print(f"{s}: upstream burst ({str(ex)[-60:]}), retry {attempt} in 30s")
                    time.sleep(30)
    elif a.cmd == "resolve":
        from .rpc import RpcClient

        rpc = RpcClient()
        for s in syms:
            ev = group_events(load_fills(s, start, end))
            print(f"{s}: {len(ev)} events")
            resolve(ev, rpc, client)
    else:
        summ = summary(syms, start, end)
        print(json.dumps(summ, indent=1))


def summary(syms: list[str], start: int, end: int) -> dict:
    sig_p = LIQ_DIR / "resolved_sigs.jsonl"
    resolved = {}
    if sig_p.exists():
        for line in sig_p.read_text().splitlines():
            r = json.loads(line)
            resolved[r["signature"]] = r
    out: dict[str, Any] = {"window": {"from": start, "to": end}, "markets": {}}
    for s in syms:
        stp = LIQ_DIR / f"{_tag(s, start, end)}.state.json"
        st = json.loads(stp.read_text()) if stp.exists() else {}
        ev = group_events(load_fills(s, start, end))
        res = [resolved[e.signature] for e in ev if e.signature in resolved]
        side_ok = sum(1 for e in ev if e.signature in resolved
                      and resolved[e.signature].get("logSide") == e.side)
        out["markets"][s] = {
            "scanDone": st.get("done"),
            "fillsScanned": st.get("fills"),
            "oldestFill": st.get("oldestTs"),
            "liqFills": len(load_fills(s, start, end)),
            "liqEvents": len(ev),
            "liqNotionalUsd": round(sum(e.notional_usd for e in ev), 2),
            "resolved": len(res),
            "resolvedWithAuthority": sum(1 for r in res if r.get("authority")),
            "uniqueTraders": len({r.get("traderPda") for r in res if r.get("traderPda")}),
            "sideMatchesLog": side_ok,
        }
    return out


def events_as_dicts(events: list[LiqEvent]) -> list[dict]:
    return [asdict(e) for e in events]


if __name__ == "__main__":
    main()
