"""Hand-computed cases for the first-passage baseline."""

import math

import numpy as np
import pytest

from ripcord_risk.models import baseline as b


def test_first_passage_hand_case():
    # d = 0.05, σ = 0.02/√h, T = 1h → z = 2.5 → 2Φ(−2.5) = 2 × 0.0062097 = 0.0124193
    assert b.p_first_passage(0.05, 0.02, 1.0) == pytest.approx(0.0124193, abs=1e-6)
    # T = 4h → z = 1.25 → 2Φ(−1.25) = 2 × 0.1056498 = 0.2112995
    assert b.p_first_passage(0.05, 0.02, 4.0) == pytest.approx(0.2112995, abs=1e-6)
    # d = 0 means already at the liquidation price
    assert b.p_first_passage(0.0, 0.02, 1.0) == 1.0
    assert b.p_first_passage(None, 0.02, 1.0) == 0.0


def test_monotone_in_horizon_and_distance():
    ps = [b.p_first_passage(0.03, 0.01, t) for t in (0.25, 1, 4)]
    assert ps == sorted(ps)
    assert b.p_first_passage(0.01, 0.01, 1) > b.p_first_passage(0.02, 0.01, 1)


def test_sigma_distance():
    assert b.sigma_distance(0.05, 0.02) == pytest.approx(2.5)
    assert b.sigma_distance(None, 0.02) is None


def test_score():
    assert b.risk_score(1069.3, 1240.5) == pytest.approx(862.0, abs=0.1)
    assert b.risk_score(0, 100) == 0.0
    assert b.risk_score(10, -5) == 9999.0


def test_past_liq_is_certain():
    r = b.position_risk("SOL-PERP", "long", 240.0, 243.8, 0.01)
    assert r.p == {"h15m": 1.0, "h1h": 1.0, "h4h": 1.0}
    r = b.position_risk("SOL-PERP", "short", 250.0, 243.8, 0.01)
    assert r.p["h1h"] == 1.0


def test_realized_vol_recovers_known_sigma():
    rng = np.random.default_rng(0)
    sigma_h = 0.01  # per √hour
    bar_s = 300
    step = sigma_h * math.sqrt(bar_s / 3600)
    logp = np.cumsum(rng.normal(0, step, 20_000))
    closes = 100 * np.exp(logp)
    assert b.realized_vol_close(closes, bar_s) == pytest.approx(sigma_h, rel=0.03)


def test_parkinson_on_simulated_bars():
    rng = np.random.default_rng(1)
    sigma_h, bar_s, sub = 0.01, 300, 60
    step = sigma_h * math.sqrt(bar_s / 3600 / sub)
    path = 100 * np.exp(np.cumsum(rng.normal(0, step, 3000 * sub)))
    bars = path.reshape(3000, sub)
    est = b.realized_vol_parkinson(bars.max(1), bars.min(1), bar_s)
    # Discrete sampling of the range biases Parkinson slightly low; within 10% is the contract.
    assert est == pytest.approx(sigma_h, rel=0.10)


def test_account_risk_takes_worst():
    a = b.position_risk("A", "long", 100, 90, 0.01)
    c = b.position_risk("C", "long", 100, 99, 0.01)
    p, sd = b.account_risk([a, c])
    assert p == c.p and sd == c.sigma_dist
    assert b.account_risk([]) == ({"h15m": 0.0, "h1h": 0.0, "h4h": 0.0}, None)
