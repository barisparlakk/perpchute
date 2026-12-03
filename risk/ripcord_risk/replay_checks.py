"""Pre-replay measurements on the real liquidation set (decide what the replay can honestly claim).

    uv run python -m ripcord_risk.replay_checks            # prints JSON, writes data/liq/checks.json

Single-position reconstruction (isolated view of the liquidated market, liq price L ≈ the
liquidation fill price, MM rate r from the market config):
    long : EC(p) = r·Q·L + Q·(p − L),  MM(p) = r·Q·p  →  score(p) = 1000 · r·p / (r·L + p − L)
    short: EC(p) = r·Q·L + Q·(L − p)                  →  score(p) = 1000 · r·p / (r·L + L − p)
Q cancels, so the score path depends only on the real mark path, L and r.
"""

from __future__ import annotations

import bisect
import itertools
import json
import statistics
from collections import defaultdict

from .data import liquidations as L
from .data.candles import BAR_MS, fetch_1m, window
from .data.phoenix import PhoenixClient
from .planner import PRESETS

EPISODE_GAP_MS = 30 * 60_000
CROSS_MARGIN_MS = 15 * 60_000
LOOKBACK_BARS = 24 * 60


def mm_rate(market: dict) -> float:
    """MM / notional for the first leverage tier: (maintenanceBps / 1e4) / maxLeverage."""
    lev = float(market["leverageTiers"][0]["maxLeverage"])
    return float(market["riskFactors"]["maintenanceBps"]) / 10_000 / lev


def score_at(p: float, liq: float, r: float, side: str) -> float:
    ec = r * liq + ((p - liq) if side == "long" else (liq - p))
    if ec <= 0:
        return 9999.0
    return 1000.0 * r * p / ec


def load_resolved() -> dict[str, dict]:
    out = {}
    p = L.LIQ_DIR / "resolved_sigs.jsonl"
    if p.exists():
        for line in p.read_text().splitlines():
            r = json.loads(line)
            out[r["signature"]] = r
    return out


def episodes(events: list[L.LiqEvent], resolved: dict[str, dict]) -> list[list[L.LiqEvent]]:
    """Group events of the same trader PDA + symbol closer than EPISODE_GAP_MS."""
    by_key: dict[tuple, list[L.LiqEvent]] = defaultdict(list)
    for e in events:
        pda = (resolved.get(e.signature) or {}).get("traderPda") or e.signature
        by_key[(pda, e.symbol)].append(e)
    out = []
    for evs in by_key.values():
        evs.sort(key=lambda e: e.ts)
        cur = [evs[0]]
        for e in evs[1:]:
            if e.ts - cur[-1].ts <= EPISODE_GAP_MS:
                cur.append(e)
            else:
                out.append(cur)
                cur = [e]
        out.append(cur)
    out.sort(key=lambda ep: ep[0].ts)
    return out


def main() -> dict:
    client = PhoenixClient(cache=False, retries=8)
    resolved = load_resolved()
    s0, s1 = window()
    start, end = L.day_ms(L.WINDOW_FROM), L.day_ms(L.WINDOW_TO)
    report: dict = {"window": [start, end], "markets": {}}
    all_eps: list[tuple[str, list[L.LiqEvent]]] = []
    for sym in L.DEFAULT_SYMBOLS:
        evs = L.group_events(L.load_fills(sym, start, end))
        if not evs:
            continue
        r = mm_rate(client.market(sym))
        bars = fetch_1m(sym, s0, s1, client)
        times = [int(b["time"]) for b in bars]
        eps = episodes(evs, resolved)
        all_eps += [(sym, ep) for ep in eps]
        gaps_bps, leads = [], {k: [] for k in PRESETS}
        for ep in eps:
            e = ep[0]
            liq = e.price
            i = bisect.bisect_right(times, e.ts) - 1  # bar containing the event
            if i < 1:
                continue
            mark = float(bars[i]["markClose"])
            gaps_bps.append(abs(mark - liq) / liq * 10_000)
            for name, pol in PRESETS.items():
                t = pol.trigger_score
                lead = None
                for j in range(i - 1, max(i - LOOKBACK_BARS, 0), -1):
                    if score_at(float(bars[j]["markClose"]), liq, r, e.side) < t:
                        # last bar below trigger is j → trigger fires at the close of bar j+1
                        lead = (e.ts - (int(bars[j + 1]["time"]) + BAR_MS)) / 60_000
                        break
                leads[name].append(lead)
        res_eps = [ep for ep in eps if (resolved.get(ep[0].signature) or {}).get("authority")]
        mk = {
            "mmRate": r,
            "events": len(evs),
            "episodes": len(eps),
            "episodesResolved": len(res_eps),
            "multiEventEpisodes": sum(1 for ep in eps if len(ep) > 1),
            "markVsFillGapBps": {
                "median": round(statistics.median(gaps_bps), 1) if gaps_bps else None,
                "p90": round(sorted(gaps_bps)[int(0.9 * len(gaps_bps))], 1) if gaps_bps else None,
            },
            "triggerLead": {},
        }
        for name, ls in leads.items():
            known = [x for x in ls if x is not None]
            mk["triggerLead"][name] = {
                "trigger": PRESETS[name].trigger_score,
                "n": len(ls),
                "noCrossingInLookback": sum(1 for x in ls if x is None),
                "leadLt1min": sum(1 for x in known if x < 1),
                "leadGe5min": sum(1 for x in known if x >= 5),
                "leadGe60min": sum(1 for x in known if x >= 60),
                "medianLeadMin": round(statistics.median(known), 1) if known else None,
            }
        report["markets"][sym] = mk

    # cross-margin: same trader liquidated in ≥2 markets within CROSS_MARGIN_MS
    by_trader: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for sym, ep in all_eps:
        pda = (resolved.get(ep[0].signature) or {}).get("traderPda")
        if pda:
            by_trader[pda].append((ep[0].ts, sym))
    multi = 0
    for lst in by_trader.values():
        lst.sort()
        if any(b[0] - a[0] <= CROSS_MARGIN_MS and a[1] != b[1]
               for a, b in itertools.pairwise(lst)):
            multi += 1
    report["traders"] = len(by_trader)
    report["tradersMultiMarketWithin15min"] = multi
    (L.LIQ_DIR / "checks.json").write_text(json.dumps(report, indent=1))
    return report


if __name__ == "__main__":
    print(json.dumps(main(), indent=1))
