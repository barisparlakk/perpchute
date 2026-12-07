"""Rescue planner (SPEC §7.1, M3): the smallest reduce-only step that brings the account back.

Model (all numbers from the live TraderView + L2 book; nothing invented):

* score = MM / EC × 1000. Phoenix's tier ladder compares EC to margins (Rise SDK
  computeRiskTier), so 1000 is the Liquidatable boundary.
* Closing fraction f of position i at book prices:
    MM_after  = MM − f · MM_i                (position MM is linear in size at a given mark)
    EC_after  = EC − slippage − taker fee    (PnL moves from unrealized to realized; the bounty
                                              is paid from the escrow, not from collateral)
* Liquidation price after, keeping other positions fixed, solves EC(p) = MM(p) with
  r = MM_i / notional_i:
    long:  p = (MM_other + q·mark − EC_after) / (q · (1 − r))
    short: p = (EC_after + q·mark − MM_other) / (q · (1 + r))
  On a real mainnet account this reproduces Phoenix's own liquidationPrice (44875 vs 44874).
* Cancelling risk-increasing orders does not change MM or EC, so it never moves the score. It is
  still step 1 (it stops the position growing back) and is reported with an unchanged score.
* Pick the smallest f on a 5% grid up to maxStepBps such that score_after ≤ targetScore,
  P(liq 1h) ≤ PLIQ_TARGET, improvement ≥ minImprovement and slippage ≤ maxSlippageBps.
  If none qualifies, take the largest step within the slippage limit and say so.
"""

from __future__ import annotations

import math
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from .engine import to_lots, tok
from .models import baseline
from .schemas import PLiqAfter, Policy, RescuePlan, RescueStep, TraderRef

PLIQ_TARGET = 0.05  # P(liq within 1h) the plan aims below
GRID_STEP = 0.05


# Mirror of packages/shared/src/policy.ts PRESETS (shared contract: keep in sync).
_BASE = {
    "mode": "Auto",
    "minImprovement": 50,
    "maxTotalBps": 7500,
    "cooldownSlots": 25,
    "maxSlippageBps": 100,
    "bountyBase": "50000",
    "bountyBps": 10,
    "bountyCap": "5000000",
    "ladder": [],
}
PRESETS: dict[str, Policy] = {
    "conservative": Policy.model_validate(
        {**_BASE, "triggerScore": 700, "targetScore": 500, "maxStepBps": 2000}
    ),
    "balanced": Policy.model_validate(
        {**_BASE, "triggerScore": 800, "targetScore": 600, "maxStepBps": 2500}
    ),
    "aggressive": Policy.model_validate(
        {**_BASE, "triggerScore": 900, "targetScore": 750, "maxStepBps": 3500}
    ),
}


@dataclass
class Fill:
    qty: float  # base filled
    vwap: float
    worst: float
    complete: bool


def walk_book(levels: list[list[float]], qty: float) -> Fill:
    """Fill `qty` base against book levels [[price, size], ...] (best first)."""
    left, cost, worst = qty, 0.0, float("nan")
    for price, size in levels:
        take = min(left, float(size))
        if take <= 0:
            continue
        cost += take * float(price)
        worst = float(price)
        left -= take
        if left <= 1e-12:
            break
    filled = qty - max(left, 0.0)
    return Fill(filled, cost / filled if filled > 0 else float("nan"), worst, left <= 1e-12)


def liq_price_after(side: str, q: float, mark: float, r: float, ec: float, mm_other: float
                    ) -> float | None:
    if q <= 0:
        return None
    if side == "long":
        den = q * (1 - r)
        p = (mm_other + q * mark - ec) / den if den > 0 else None
    else:
        p = (ec + q * mark - mm_other) / (q * (1 + r))
    if p is None or p <= 0 or not math.isfinite(p):
        return None
    return p


def _risk_increasing(order: Mapping[str, Any], pos_side: str | None) -> bool:
    if order.get("isReduceOnly"):
        return False
    side = str(order.get("side", "")).lower()
    buy = side in ("bid", "buy", "0")
    if pos_side == "long":
        return buy
    if pos_side == "short":
        return not buy
    return True  # flat: any order opens risk


def score_of(mm: float, ec: float) -> float:
    return baseline.risk_score(mm, ec)


def plan_from_trader_view(
    tv: Mapping[str, Any],
    sigma_by_symbol: Mapping[str, float],
    books: Mapping[str, Mapping[str, Any]],
    policy: Policy,
    trader: TraderRef,
    ts: int | None = None,
    lot_dec: Mapping[str, int] | None = None,
    taker_fee: Mapping[str, float] | None = None,
) -> RescuePlan:
    ts = ts if ts is not None else int(time.time() * 1000)
    ec = tok(tv.get("effectiveCollateral"))
    mm = tok(tv.get("maintenanceMargin"))
    pre = score_of(mm, ec)

    positions = []
    for p in tv.get("positions", []):
        size = tok(p.get("positionSize"))
        if size == 0:
            continue
        value = abs(tok(p.get("positionValue")))
        positions.append({
            "symbol": str(p.get("symbol")),
            "side": "long" if size > 0 else "short",
            "size": abs(size),
            "mark": value / abs(size),
            "value": value,
            "mm": tok(p.get("maintenanceMargin")),
            "liq": tok(p.get("liquidationPrice")) or None,
        })

    def account_p1h(override: dict[str, float | None]) -> float:
        risks = []
        for q in positions:
            liq = override.get(q["symbol"], q["liq"])
            risks.append(baseline.position_risk(q["symbol"], q["side"], q["mark"], liq,
                                                sigma_by_symbol.get(q["symbol"], float("nan"))))
        return baseline.account_risk(risks)[0]["h1h"]

    base = RescuePlan(
        trader=trader, ts=ts, needed=False, pre_score=round(pre, 2), steps=[],
        expected_score_after=round(pre, 2), p_liq_after=PLiqAfter(h1h=round(account_p1h({}), 6)),
        reason="",
    )
    if pre < policy.trigger_score:
        base.reason = f"Score {pre:.0f} is below the trigger {policy.trigger_score:.0f}; no action."
        return base
    if not positions:
        base.reason = "No open positions to reduce."
        return base

    steps: list[RescueStep] = []
    for sym, orders in (tv.get("limitOrders") or {}).items():
        pos_side = next((q["side"] for q in positions if q["symbol"] == sym), None)
        n = sum(1 for o in orders if _risk_increasing(o, pos_side))
        if n:
            steps.append(RescueStep(kind="CancelRiskIncreasing", symbol=sym, size_lots="0",
                                    reduce_fraction=0, limit_price=0,
                                    expected_score_after=round(pre, 2),
                                    expected_slippage_bps=0))

    # Reduce the position carrying the most maintenance margin: biggest score drop per unit.
    tgt = max(positions, key=lambda q: q["mm"])
    sym, side, size, mark = tgt["symbol"], tgt["side"], tgt["size"], tgt["mark"]
    r = tgt["mm"] / tgt["value"] if tgt["value"] > 0 else 0.0
    mm_other = mm - tgt["mm"]
    book = books.get(sym) or {}
    levels = book.get("bids" if side == "long" else "asks") or []
    max_f = policy.max_step_bps / 10_000

    best = None  # (f, score_after, p1h_after, slip_bps, fill)
    last_ok = None
    n_grid = round(max_f / GRID_STEP)
    for k in range(1, n_grid + 1):
        f = round(k * GRID_STEP, 4)
        q = f * size
        fill = walk_book(levels, q) if levels else Fill(q, mark, mark, True)
        if not fill.complete:
            break
        slip_bps = abs(mark - fill.vwap) / mark * 10_000
        if slip_bps > policy.max_slippage_bps:
            break
        fee = q * fill.vwap * (taker_fee or {}).get(sym, 0.0)
        ec_after = ec - q * abs(mark - fill.vwap) - fee
        mm_after = mm - f * tgt["mm"]
        s_after = score_of(mm_after, ec_after)
        liq_after = liq_price_after(side, size - q, mark, r, ec_after, mm_other)
        p_after = account_p1h({sym: liq_after})
        cand = (f, s_after, p_after, slip_bps, fill)
        last_ok = cand
        if (s_after <= policy.target_score and p_after <= PLIQ_TARGET
                and pre - s_after >= policy.min_improvement):
            best = cand
            break

    chosen = best or last_ok
    if chosen is None:
        base.needed = True
        base.steps = steps
        base.reason = (f"Score {pre:.0f} ≥ trigger {policy.trigger_score:.0f}, but the {sym} book cannot"
                       f" absorb a {GRID_STEP:.0%} close within {policy.max_slippage_bps} bps.")
        return base

    f, s_after, p_after, slip_bps, fill = chosen
    sgn = -1 if side == "long" else 1  # long: sell, accept down to mark·(1 − maxSlip)
    limit = mark * (1 + sgn * policy.max_slippage_bps / 10_000)
    steps.append(RescueStep(
        kind="ReduceOnly", symbol=sym,
        # Lots = base × 10^baseLotsDecimals (D-008); base units only if decimals are unknown.
        size_lots=to_lots(f * size, (lot_dec or {}).get(sym)),
        reduce_fraction=f, limit_price=round(limit, 6),
        expected_score_after=round(s_after, 2), expected_slippage_bps=round(slip_bps, 2),
    ))
    sd = baseline.sigma_distance(baseline.log_distance(mark, tgt["liq"]),
                                 sigma_by_symbol.get(sym, float("nan")))
    where = f"{sd:.2f}σ from liquidation" if sd is not None and math.isfinite(sd) else "at risk"
    cancel_txt = f"Cancel risk-increasing orders on {len(steps) - 1} market(s), " if len(steps) > 1 \
        else ""
    tail = "" if best else " Max step reached; another rescue may follow after the cooldown."
    return RescuePlan(
        trader=trader, ts=ts, needed=True, pre_score=round(pre, 2), steps=steps,
        expected_score_after=round(s_after, 2), p_liq_after=PLiqAfter(h1h=round(p_after, 6)),
        reason=(f"{sym} {side} is {where}. {cancel_txt}close {f:.0%} → score {pre:.0f} → "
                f"{s_after:.0f}, P(liq 1h) {p_after:.1%}.{tail}"),
    )


def live_plan(
    authority: str,
    pda_index: int = 0,
    sub: int = 0,
    policy: Policy | None = None,
    client=None,
) -> RescuePlan:
    from .data.phoenix import PhoenixUnavailable, trader_pda
    from .engine import fetch_sigma, held_symbols, lot_decimals, market_meta

    if client is None:  # API path: shared client + TTL caches, last good data on a 429 (live.py)
        from . import live

        policy = policy or PRESETS["balanced"]
        tv = live.trader_view(trader_pda(authority, pda_index, sub)).value
        syms = held_symbols(tv)
        meta = live.market_meta()
        # The order book only matters when a reduce step is planned (score ≥ trigger). Most
        # accounts are below it, so skip the read; a 429 on it used to turn the whole plan into a
        # 503 (issue #35). When it is needed but unavailable, plan at the mark and say so.
        pre = score_of(tok(tv.get("maintenanceMargin")), tok(tv.get("effectiveCollateral")))
        books: dict[str, Any] = {}
        missing: set[str] = set()
        if pre >= policy.trigger_score:
            for s in syms:
                try:
                    books[s] = live.orderbook_quick(s).value
                except PhoenixUnavailable:
                    missing.add(s)
        plan = plan_from_trader_view(
            tv, {s: r.value for s, r in live.sigmas(syms).items()}, books, policy,
            TraderRef(authority=authority, pda_index=pda_index, subaccount_index=sub),
            lot_dec={s: int(m["baseLotsDecimals"]) for s, m in meta.items()
                     if m.get("baseLotsDecimals") is not None},
            taker_fee={s: float(m.get("takerFee") or 0.0) for s, m in meta.items()},
        )
        reduced = {st.symbol for st in plan.steps if st.kind == "ReduceOnly"}
        if reduced & missing:
            plan.reason += (f" The {', '.join(sorted(reduced & missing))} order book is unavailable"
                            " right now, so this step is priced at the mark (slippage not modelled).")
        return plan
    own = False
    try:
        tv = client.trader_view(trader_pda(authority, pda_index, sub))
        syms = held_symbols(tv)
        sigma = {s: fetch_sigma(client, s) for s in syms}
        books = {s: client.orderbook(s) for s in syms}
        meta = market_meta(client)
        return plan_from_trader_view(
            tv, sigma, books, policy or PRESETS["balanced"],
            TraderRef(authority=authority, pda_index=pda_index, subaccount_index=sub),
            lot_dec=lot_decimals(client),
            taker_fee={s: float(m.get("takerFee") or 0.0) for s, m in meta.items()},
        )
    finally:
        if own:
            client.close()
