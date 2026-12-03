"""Replay lab: hand-computed single-position cases (synthetic bars, real formulas)."""

import pytest

from ripcord_risk.data.liquidations import LiqEvent
from ripcord_risk.planner import PRESETS
from ripcord_risk.replay import Pos, replay_episode, rescue_step

R = 0.02
BAL = PRESETS["balanced"]


def test_pos_score_and_liq():
    """L=100, r=2%: EC(L)=rQL=20. At 100.4: EC 24, MM 20.08 → 836.7."""
    pos = Pos("long", 10, R * 10 * 100, 100, R)
    assert pos.liq_price() == pytest.approx(100.0)
    assert pos.score_at(100.4) == pytest.approx(836.667, abs=1e-3)
    short = Pos("short", 10, R * 10 * 100, 100, R)
    assert short.liq_price() == pytest.approx(100.0)
    assert short.score_at(99.6) == pytest.approx(1000 * R * 10 * 99.6 / (20 + 4), abs=1e-6)


def test_rescue_step_hand_case():
    """Close 25% (balanced max) at 100.4: cost 2.5·100.4·(10 bps + 3.5 bps) = 0.33885,
    score → 15.06 / 23.66115 = 636.49, new liq (753 − 23.66115)/(7.5·0.98) = 99.2298,
    bounty 0.05 + 251·0.001 = 0.301."""
    p = Pos("long", 10, 24.0, 100.4, R)
    st = rescue_step(p, 100.4, 10, BAL, 0.00035, 0.0, 0)
    assert st.frac_of_original == pytest.approx(0.25)
    assert st.cost_usd == pytest.approx(0.33885)
    assert st.score_after == pytest.approx(636.486, abs=1e-3)
    assert st.bounty_usd == pytest.approx(0.301)
    after = Pos("long", 7.5, 24.0 - 0.33885, 100.4, R)
    assert after.liq_price() == pytest.approx(99.22978, abs=1e-4)


def _bars(closes, lows=None, t0=0):
    lows = lows or closes
    return [{"time": t0 + i * 60_000, "markClose": c, "markLow": lo, "markHigh": c}
            for i, (c, lo) in enumerate(zip(closes, lows, strict=True))]


def test_episode_prevented_when_dip_stays_above_new_liq():
    # bars: safe, safe, trigger (100.4 → 836.7), dip to low 99.9 (real liq at bar 3), recover.
    closes = [101.0, 101.0, 100.4, 99.95] + [101.0] * 300
    lows = [101.0, 101.0, 100.4, 99.9] + [101.0] * 300
    bars = _bars(closes, lows)
    times = [b["time"] for b in bars]
    ev = LiqEvent("sig", "SOL", ts=3 * 60_000 + 30_000, side="long", size=10.0, price=100.0,
                  notional_usd=1000.0, n_fills=1)
    res = replay_episode([ev], {}, bars, times, R, 0.00035, BAL)
    assert res is not None and not res.too_late
    assert res.trigger_at == 3 * 60_000 and res.lead_min == pytest.approx(0.5)
    assert res.steps and res.steps[0].frac_of_original == pytest.approx(0.25)
    assert res.reliquidated_at is None and res.prevented
    # without: kept EC(L)=20 minus taker fee on 1000 notional = 19.65
    assert res.equity_without == pytest.approx(20 - 1000 * 0.00035)
    # with, at 1h: 7.5 left from 100.4 to 101 → 23.66115 + 7.5·0.6 = 28.16115 (if no more steps)
    assert res.equity_with["h1h"] == pytest.approx(23.66115 + 7.5 * 0.6, abs=1e-6)
    assert res.saved["h1h"] == pytest.approx(28.16115 - 19.65 - 0.301, abs=1e-6)


def test_episode_too_late_when_crossing_in_liquidation_bar():
    closes = [101.0, 101.0, 101.0, 99.9] + [99.0] * 10
    bars = _bars(closes)
    ev = LiqEvent("sig", "SOL", ts=3 * 60_000 + 10_000, side="long", size=10.0, price=100.0,
                  notional_usd=1000.0, n_fills=1)
    res = replay_episode([ev], {}, bars, [b["time"] for b in bars], R, 0.00035, BAL)
    assert res.too_late and not res.steps and not res.prevented
