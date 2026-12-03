"""Spike S5 probe: verify the Phoenix REST routes we rely on and measure data coverage.

    uv run python -m ripcord_risk.probe [--authority <wallet>] [--scan-days 30]

Prints a short report and writes risk/data/probe_report.json (+ raw responses in risk/data/raw/).
Read-only, public endpoints, no key. Paste the printed summary into docs/DECISIONS.md.
"""

from __future__ import annotations

import argparse
import json
import time
from collections import Counter
from typing import Any

from .data.phoenix import RISK_DIR, PhoenixClient, PhoenixUnavailable, trader_pda

DAY_MS = 86_400_000


def _try(fn, *a, **k) -> tuple[bool, Any]:
    try:
        return True, fn(*a, **k)
    except PhoenixUnavailable as e:
        return False, str(e)


def _symbols(markets: Any) -> list[str]:
    rows = markets if isinstance(markets, list) else (
        markets.get("markets") or markets.get("data") or [] if isinstance(markets, dict) else []
    )
    out = []
    for m in rows:
        if isinstance(m, dict):
            s = m.get("symbol") or m.get("marketSymbol") or m.get("name")
            if s:
                out.append(str(s))
    return out


def _rows(page: Any) -> list[dict]:
    if isinstance(page, dict):
        return page.get("data") or []
    return page if isinstance(page, list) else []


def scan_fills(c: PhoenixClient, symbol: str, days: int, now: int) -> dict:
    """Walk /v1/trades/{symbol}/fills back `days` days; count instructionType values."""
    types: Counter[str] = Counter()
    liq_sigs: set[str] = set()
    oldest = None
    cursor = None
    pages = 0
    start = now - days * DAY_MS
    while pages < 400:
        ok, page = _try(c.market_fills, symbol, start, now, 1000, cursor)
        if not ok:
            return {"ok": False, "error": page, "pages": pages}
        rows = _rows(page)
        for r in rows:
            t = str(r.get("instructionType"))
            types[t] += 1
            if "iquidat" in t:
                liq_sigs.add(str(r.get("transactionSignature")))
            ts = r.get("timestamp")
            if isinstance(ts, (int, float)):
                oldest = ts if oldest is None else min(oldest, ts)
        pages += 1
        cursor = page.get("nextCursor") if isinstance(page, dict) else None
        if not rows or not cursor or not (isinstance(page, dict) and page.get("hasMore")):
            break
    return {
        "ok": True,
        "pages": pages,
        "fills": sum(types.values()),
        "instructionTypes": dict(types.most_common()),
        "liquidationTxs": len(liq_sigs),
        "oldestFillTs": oldest,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--authority", help="a Phoenix trader wallet to test per-user routes")
    ap.add_argument("--scan-days", type=int, default=30)
    ap.add_argument("--max-symbols", type=int, default=3)
    args = ap.parse_args()

    c = PhoenixClient()
    now = int(time.time() * 1000)
    rep: dict[str, Any] = {"apiUrl": c.base_url, "ranAt": now, "routes": {}}

    ok, markets = _try(c.markets)
    rep["routes"]["markets"] = {"ok": ok, "error": None if ok else markets}
    syms = _symbols(markets) if ok else []
    rep["symbols"] = syms
    print(f"markets: ok={ok} symbols={syms[:12]}")
    if not ok:
        print("Phoenix API unreachable from this machine:", markets)

    for sym in syms[: args.max_symbols]:
        r: dict[str, Any] = {}
        # ≤2500 bars per call (more → HTTP 400 "Requested time range"): 60d of 1h, 8d of 5m.
        for tf, days in (("1h", 60), ("5m", 8)):
            ok, cd = _try(c.candles, sym, tf, now - days * DAY_MS, now, 2500)
            if ok and isinstance(cd, list) and cd:
                r[f"candles_{tf}"] = {"ok": True, "n": len(cd), "first": cd[0].get("time"),
                                      "last": cd[-1].get("time"), "keys": sorted(cd[0])}
            else:
                r[f"candles_{tf}"] = {"ok": ok, "n": 0 if ok else None,
                                      "error": None if ok else cd}
        ok, ob = _try(c.orderbook, sym)
        r["orderbook"] = {"ok": ok, "keys": sorted(ob)[:20] if ok and isinstance(ob, dict) else None}
        r["fills_scan"] = scan_fills(c, sym, args.scan_days, now)
        rep["routes"][sym] = r
        f = r["fills_scan"]
        print(f"{sym}: candles1h={r['candles_1h'].get('n')} candles5m={r['candles_5m'].get('n')} "
              f"fills={f.get('fills')} liqTxs={f.get('liquidationTxs')} "
              f"types={list((f.get('instructionTypes') or {}).keys())[:8]}")

    if args.authority:
        a = args.authority
        pda = trader_pda(a)
        rr: dict[str, Any] = {"traderPda": pda}
        for name, fn in [
            ("traderView", lambda: c.trader_view(pda)),
            ("traderState", lambda: c.trader_state(a)),
            ("liquidationHistory", lambda: c.liquidation_history(a)),
            ("collateralHistory", lambda: c.collateral_history(a)),
            ("orderHistory", lambda: c.order_history(a)),
        ]:
            ok, d = _try(fn)
            info: dict[str, Any] = {"ok": ok}
            if ok:
                info["keys"] = sorted(d)[:25] if isinstance(d, dict) else f"list[{len(d)}]"
                if name == "traderView" and isinstance(d, dict):
                    info["riskTier"] = d.get("riskTier")
                if name == "liquidationHistory":
                    info["n"] = len(_rows(d))
            else:
                info["error"] = d
            rr[name] = info
            print(f"{name}: {info}")
        rep["routes"]["authority"] = rr

    out = RISK_DIR / "data" / "probe_report.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(rep, indent=2, default=str))
    print(f"\nreport → {out}")


if __name__ == "__main__":
    main()
