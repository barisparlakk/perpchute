"""Planner: hand-computed cases (see each docstring for the arithmetic)."""

import json
from pathlib import Path

import pytest

from ripcord_risk import planner
from ripcord_risk.schemas import TraderRef

REF = TraderRef(authority="11111111111111111111111111111111", pda_index=0, subaccount_index=0)
SAMPLE = Path(__file__).resolve().parents[1] / "data" / "sample"


def amt(x, dec=6):
    return {"value": round(x * 10**dec), "decimals": dec, "ui": f"{x:.{dec}f}"}


def tv_long(ec, mm_i=50.0, size=10.0, mark=100.0, orders=None):
    """One SOL long: size 10 @ mark 100 → notional 1000, MM 50 (r = 5%)."""
    return {
        "effectiveCollateral": amt(ec), "maintenanceMargin": amt(mm_i),
        "initialMargin": amt(2 * mm_i), "cancelMargin": amt(1.4 * mm_i), "riskTier": "atRisk",
        "positions": [{"symbol": "SOL", "positionSize": amt(size, 2),
                       "positionValue": amt(size * mark), "maintenanceMargin": amt(mm_i),
                       "liquidationPrice": amt((size * mark - ec) / (size * (1 - mm_i / 1000)), 2),
                       "entryPrice": amt(mark), "unrealizedPnl": amt(0)}],
        "limitOrders": orders or {},
    }


DEEP = {"SOL": {"bids": [[100.0, 1000.0]], "asks": [[100.1, 1000.0]], "mid": 100.05}}


def test_not_needed_below_trigger():
    """EC 70 → score 50/70·1000 = 714 < balanced trigger 800."""
    p = planner.plan_from_trader_view(tv_long(70), {"SOL": 0.002}, DEEP,
                                      planner.PRESETS["balanced"], REF, ts=1)
    assert p.needed is False and p.steps == [] and p.pre_score == pytest.approx(714.29, abs=0.01)


def test_aggressive_smallest_step_no_slippage():
    """EC 52 → 961.5. Aggressive (target 750): f=.20 → 40/52 = 769 (no), f=.25 → 37.5/52 = 721."""
    p = planner.plan_from_trader_view(tv_long(52), {"SOL": 0.002}, DEEP,
                                      planner.PRESETS["aggressive"], REF, ts=1)
    (step,) = p.steps
    assert step.kind == "ReduceOnly" and step.reduce_fraction == pytest.approx(0.25)
    assert step.size_lots == "2.5"
    assert p.expected_score_after == pytest.approx(37.5 / 52 * 1000, abs=0.01)
    assert step.limit_price == pytest.approx(99.0)  # mark · (1 − 100 bps)
    assert p.p_liq_after.h1h < planner.PLIQ_TARGET


def test_slippage_from_book_moves_collateral():
    """Bids 2 @ 99.5 then 99. f=.20: vwap 99.5 → EC 51 → 40/51 = 784 (no).
    f=.25: 2·99.5 + .5·99 = 248.5 → vwap 99.4 (60 bps) → EC 52 − 2.5·0.6 = 50.5 → 742.6."""
    book = {"SOL": {"bids": [[99.5, 2.0], [99.0, 100.0]], "asks": [], "mid": 99.75}}
    p = planner.plan_from_trader_view(tv_long(52), {"SOL": 0.002}, book,
                                      planner.PRESETS["aggressive"], REF, ts=1)
    (step,) = p.steps
    assert step.reduce_fraction == pytest.approx(0.25)
    assert step.expected_slippage_bps == pytest.approx(60.0, abs=0.01)
    assert p.expected_score_after == pytest.approx(37.5 / 50.5 * 1000, abs=0.01)


def test_max_step_when_target_unreachable_and_cancel_first():
    """EC 55 → 909. Balanced max 25%: 37.5/55 = 682 > 600 → take 25%, say so.
    The resting non-reduce-only bid adds to a long → cancel step first, score unchanged."""
    orders = {"SOL": [{"side": "bid", "isReduceOnly": False}, {"side": "ask", "isReduceOnly": False},
                      {"side": "bid", "isReduceOnly": True}]}
    p = planner.plan_from_trader_view(tv_long(55, orders=orders), {"SOL": 0.002}, DEEP,
                                      planner.PRESETS["balanced"], REF, ts=1)
    cancel, reduce = p.steps
    assert cancel.kind == "CancelRiskIncreasing" and cancel.expected_score_after == p.pre_score
    assert reduce.reduce_fraction == pytest.approx(0.25)
    assert p.expected_score_after == pytest.approx(37.5 / 55 * 1000, abs=0.01)
    assert "Max step reached" in p.reason


def test_thin_book_gives_no_reduce_step():
    book = {"SOL": {"bids": [[90.0, 100.0]], "asks": [], "mid": 95.0}}  # 10% away > 100 bps
    p = planner.plan_from_trader_view(tv_long(52), {"SOL": 0.002}, book,
                                      planner.PRESETS["aggressive"], REF, ts=1)
    assert p.needed is True and p.steps == [] and "cannot absorb" in p.reason


def test_liq_price_formula_reproduces_phoenix_on_mainnet_sample():
    """Real account: EC 9.153415, MM 0.723731, long 0.0011 BTC, value 57.8985 → Phoenix liq 44874."""
    tv = json.loads((SAMPLE / "trader_view_mainnet_anon.json").read_text())
    (pos,) = tv["positions"]
    size, value = 0.0011, 57.8985
    r = 0.723731 / value
    p = planner.liq_price_after("long", size, value / size, r, 9.153415, 0.0)
    assert p == pytest.approx(float(pos["liquidationPrice"]["ui"]), rel=1e-4)


def test_lots_and_taker_fee():
    """Same as the aggressive case with SOL lots (2 decimals) and 3.5 bps taker fee:
    fee = 2.5 · 100 · 0.00035 = 0.0875 → EC 51.9125 → 37.5/51.9125 = 722.37; 2.5 SOL = 250 lots."""
    p = planner.plan_from_trader_view(tv_long(52), {"SOL": 0.002}, DEEP,
                                      planner.PRESETS["aggressive"], REF, ts=1,
                                      lot_dec={"SOL": 2}, taker_fee={"SOL": 0.00035})
    (step,) = p.steps
    assert step.size_lots == "250"
    assert p.expected_score_after == pytest.approx(37.5 / 51.9125 * 1000, abs=0.01)


def test_to_lots():
    from ripcord_risk.engine import to_lots

    assert to_lots(6.54, 2) == "654" and to_lots(0.0011, 4) == "11" and to_lots(2.5, None) == "2.5"
