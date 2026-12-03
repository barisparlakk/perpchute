"""Baseline liquidation-risk model (SPEC §7.1).

Model
-----
Treat the log mark price as a driftless Brownian motion with volatility σ (per √hour). A position
is liquidated the first time the price touches its liquidation price. With
``d = |ln(liq_price / mark)|`` the reflection principle gives the first-passage probability

    P(hit within T) = 2 · Φ(−d / (σ·√T))

Why this baseline:
* zero training data needed — works on day 1 and on any market;
* the only inputs are the distance to liquidation and realized vol, which is what a trader
  intuitively watches ("how many σ am I from liq?");
* it is a well-known closed form, so the ML model (M5) has an honest bar to beat.

Known biases (documented, not hidden):
* fat tails / vol clustering → underestimates short-horizon risk in calm-then-crash regimes;
* the liquidation price itself moves with funding and with the other positions in a cross-margin
  account; we treat it as fixed over the horizon;
* discrete candles miss intra-bar wicks, so realized vol from closes is a slight underestimate.
  We use the Parkinson high/low estimator when highs/lows are available to reduce this.

Account-level risk = the riskiest position (max over positions). For a cross-margin account this
is a lower bound on P(any liquidation) if positions are uncorrelated and roughly right if they
are highly correlated (most crypto). We choose max because SPEC defines `sigmaDistance` "for the
riskiest position", and it keeps P(liq) and sigmaDistance consistent with each other.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
from scipy.stats import norm

HORIZONS_H = {"h15m": 0.25, "h1h": 1.0, "h4h": 4.0}

# Floor for σ so a perfectly flat candle window does not give P(liq)=0 with infinite confidence.
MIN_SIGMA_PER_SQRT_H = 1e-4


def realized_vol_close(closes: Sequence[float], bar_seconds: float) -> float:
    """Close-to-close realized vol, annualised to per-√hour. Returns NaN if < 3 closes."""
    c = np.asarray(closes, dtype=float)
    c = c[np.isfinite(c) & (c > 0)]
    if len(c) < 3:
        return float("nan")
    r = np.diff(np.log(c))
    return float(np.std(r, ddof=1) * math.sqrt(3600.0 / bar_seconds))


def realized_vol_parkinson(
    highs: Sequence[float], lows: Sequence[float], bar_seconds: float
) -> float:
    """Parkinson (1980) high/low range estimator, per-√hour.

    σ² = (1 / (4 ln 2)) · mean(ln(H/L)²). Uses the full intra-bar range, so it captures wicks that
    close-to-close misses and is ~5x more statistically efficient for a random walk.
    """
    h = np.asarray(highs, dtype=float)
    lo = np.asarray(lows, dtype=float)
    ok = np.isfinite(h) & np.isfinite(lo) & (h > 0) & (lo > 0) & (h >= lo)
    if ok.sum() < 3:
        return float("nan")
    rng = np.log(h[ok] / lo[ok])
    var = float(np.mean(rng**2) / (4.0 * math.log(2.0)))
    return math.sqrt(var) * math.sqrt(3600.0 / bar_seconds)


def log_distance(mark: float, liq_price: float | None) -> float | None:
    """d = |ln(liq/mark)|. None if there is no liquidation price."""
    if liq_price is None or liq_price <= 0 or mark <= 0:
        return None
    return abs(math.log(liq_price / mark))


def is_past_liq(side: str, mark: float, liq_price: float | None) -> bool:
    """True if the mark is already on the wrong side of the liquidation price."""
    if liq_price is None or liq_price <= 0:
        return False
    return mark <= liq_price if side == "long" else mark >= liq_price


def p_first_passage(d: float | None, sigma: float, horizon_h: float) -> float:
    """P(min/max of a driftless log-BM crosses distance d within horizon_h hours)."""
    if d is None:
        return 0.0
    if d <= 0:
        return 1.0
    s = max(sigma, MIN_SIGMA_PER_SQRT_H) if math.isfinite(sigma) else MIN_SIGMA_PER_SQRT_H
    return float(min(1.0, max(0.0, 2.0 * norm.cdf(-d / (s * math.sqrt(horizon_h))))))


def sigma_distance(d: float | None, sigma: float) -> float | None:
    """Distance to liquidation in 1-hour σ units: d / (σ·√1h)."""
    if d is None:
        return None
    s = max(sigma, MIN_SIGMA_PER_SQRT_H) if math.isfinite(sigma) else MIN_SIGMA_PER_SQRT_H
    return d / s


def risk_score(maintenance_margin: float, effective_collateral: float) -> float:
    """Score = MM / effective collateral × 1000 (SPEC §4; our definition, not a Phoenix field).

    Phoenix tiers compare EC to margins (Rise SDK computeRiskTier), so ≥ 1000 is exactly the
    Liquidatable boundary (EC < MM). Observed IM ≈ 2×MM and cancel ≈ 1.4×MM, so AtRisk starts
    near 500 and Cancellable near 714.
    With non-positive collateral and open margin we return 9999 (underwater sentinel).
    """
    if maintenance_margin <= 0:
        return 0.0
    if effective_collateral <= 0:
        return 9999.0
    return maintenance_margin / effective_collateral * 1000.0


@dataclass(frozen=True)
class PositionRisk:
    symbol: str
    d: float | None
    sigma: float
    p: dict[str, float]
    sigma_dist: float | None


def position_risk(
    symbol: str, side: str, mark: float, liq_price: float | None, sigma: float
) -> PositionRisk:
    if is_past_liq(side, mark, liq_price):
        return PositionRisk(symbol, 0.0, sigma, {k: 1.0 for k in HORIZONS_H}, 0.0)
    d = log_distance(mark, liq_price)
    p = {k: p_first_passage(d, sigma, t) for k, t in HORIZONS_H.items()}
    return PositionRisk(symbol, d, sigma, p, sigma_distance(d, sigma))


def account_risk(positions: Sequence[PositionRisk]) -> tuple[dict[str, float], float | None]:
    """Account P(liq) per horizon and sigmaDistance, from the riskiest position (see module doc)."""
    if not positions:
        return {k: 0.0 for k in HORIZONS_H}, None
    worst = max(positions, key=lambda r: r.p["h1h"])
    return dict(worst.p), worst.sigma_dist
