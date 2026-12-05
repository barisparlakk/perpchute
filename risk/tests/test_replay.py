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


def test_steps_sized_against_current_position_like_the_guard():
    """Guard rules.rs: step_bps is of the CURRENT position, window sum ≤ maxTotalBps (7500).
    With an unreachable target each balanced step hits the 25% cap: 10 → 7.5 → 5.625 →
    4.21875, then the 7500 bps window is full and the 4th step is refused."""
    p, q0, fee = 100.4, 10.0, 0.00035
    pol = BAL.model_copy(update={"target_score": 0})
    pos = Pos("long", q0, 21.0, p, R)  # score 1000·20.08/21 = 956
    used, sizes = 0, []
    for _ in range(3):
        st = rescue_step(pos, p, q0, pol, fee, used, 0)
        assert st.step_bps == 2500
        assert st.size == pytest.approx(0.25 * pos.q)
        sizes.append(st.frac_of_original)
        pos = Pos("long", pos.q - st.size, pos.ec_at(p) - st.cost_usd, p, R)
        used += st.step_bps
    assert sizes == pytest.approx([0.25, 0.1875, 0.140625])
    assert pos.q == pytest.approx(q0 * 0.75 ** 3)
    assert used == 7500
    assert rescue_step(pos, p, q0, pol, fee, used, 0) is None


def test_step_limited_by_window_room():
    """5000 bps already used out of 7500 with a 3500 bps max step: only 2500 bps of current."""
    agg = PRESETS["aggressive"]
    pos = Pos("long", 4.0, 8.0, 100.4, R)  # score ≈ 1004
    st = rescue_step(pos, 100.4, 10.0, agg, 0.00035, 5000, 0)
    assert st.step_bps == 2500 and st.size == pytest.approx(1.0)
    assert st.frac_of_original == pytest.approx(0.1)


def test_step_rejected_below_min_improvement():
    """Guard rejects pre − post < minImprovement. Nearly no collateral headroom: a 5% step
    (window room 500 bps) cannot lower the score by 50."""
    pos = Pos("long", 10.0, 20.5, 100.4, R)  # score 979.5
    st = rescue_step(pos, 100.4, 10.0, BAL, 0.00035, 7000, 0)
    assert st is None


def test_guard_window_carries_across_a_traders_episodes():
    """One Protection per trader account: 7500 bps used by an earlier episode leave no room
    within 24h; after the window the room is back. Cooldown blocks a second step 5 s later."""
    from ripcord_risk.replay import WINDOW_MS, new_window

    win = new_window(BAL)
    for i in range(3):
        win.add(i * 60_000, 2500)
    assert win.used_at(3 * 60_000) == 7500
    assert win.used_at(WINDOW_MS) == 0
    assert win.cooling(2 * 60_000 + 5_000) and not win.cooling(2 * 60_000 + 10_000)
    assert not win.cooling(0)  # a step earlier than the last one (overlapping episodes)


def test_steps_floor_to_whole_lots_like_max_step_lots():
    """rules.rs max_step_lots floors: 3 lots at 2500 bps → 0, so no rescue. 10 lots at 25% → 2
    lots, counted as ceil(2/10) = 2000 bps."""
    pol = BAL.model_copy(update={"target_score": 0})
    tiny = Pos("long", 0.03, 0.061, 100.4, R)  # 3 SOL lots (2 decimals), score ≈ 987
    assert rescue_step(tiny, 100.4, 0.03, pol, 0.00035, 0, 0, lot_dec=2) is None
    pos = Pos("long", 0.10, 0.21, 100.4, R)  # 10 lots
    st = rescue_step(pos, 100.4, 0.10, pol, 0.00035, 0, 0, lot_dec=2)
    assert st.size == pytest.approx(0.02) and st.step_bps == 2000


def test_last_window_room_below_one_grid_step_is_used():
    """7100 bps used → 400 bps left: the Guard allows a 400 bps step; the grid must offer it."""
    pol = BAL.model_copy(update={"target_score": 0, "min_improvement": 1})
    pos = Pos("long", 10.0, 21.0, 100.4, R)
    st = rescue_step(pos, 100.4, 10.0, pol, 0.00035, 7100, 0)
    assert st.step_bps == 400 and st.size == pytest.approx(0.4)
