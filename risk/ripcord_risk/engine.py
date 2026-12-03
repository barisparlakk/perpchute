"""Turn raw Phoenix data into a RiskSnapshot using the baseline model.

Pure functions (`snapshot_from_trader_view`) are separated from I/O (`live_snapshot`) so they are
unit-tested offline against committed samples in risk/data/sample/.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable, Mapping
from typing import Any

from .data.phoenix import PhoenixClient, trader_pda
from .models import baseline
from .schemas import PLiq, PositionSnapshot, RiskSnapshot, RiskTier, TraderRef

# Phoenix wire tiers (Rise SDK src/types/trader.ts RiskTier enum) → our shared names.
_TIER_MAP: dict[str, RiskTier] = {
    "safe": "Safe",
    "atRisk": "AtRisk",
    "cancellable": "Cancellable",
    "liquidatable": "Liquidatable",
    "backstopLiquidatable": "BackstopLiquidatable",
    "highRisk": "HighRisk",
}

CANDLE_TIMEFRAME = "5m"
CANDLE_BAR_SECONDS = 300
CANDLE_LOOKBACK_BARS = 288  # 24h of 5m bars


def tok(x: Any) -> float:
    """Phoenix TokenAmount {value, decimals, ui} → float in human units (uses `ui`).

    [VERIFY] whether `value` is raw atoms or already human units; `ui` is unambiguous.
    """
    if x is None:
        return 0.0
    if isinstance(x, (int, float)):
        return float(x)
    if isinstance(x, str):
        return float(x)
    if "ui" in x and x["ui"] not in (None, ""):
        return float(x["ui"])
    return float(x.get("value", 0)) / (10 ** int(x.get("decimals", 0)))


def map_tier(phoenix_tier: str | None, score: float) -> RiskTier:
    if phoenix_tier and phoenix_tier in _TIER_MAP:
        return _TIER_MAP[phoenix_tier]
    # Fallback when Phoenix does not report a tier (synthetic data): score-only approximation.
    if score >= 1000:
        return "Liquidatable"
    if score >= 800:
        return "AtRisk"
    return "Safe"


def base_symbol(symbol: str) -> str:
    return symbol.split("-")[0]


def vol_from_candles(candles: list[Mapping[str, Any]], bar_seconds: int) -> float:
    """Prefer the Parkinson estimator on mark-price high/low; fall back to close-to-close."""
    if not candles:
        return float("nan")
    hi = [c.get("markHigh", c.get("high")) for c in candles]
    lo = [c.get("markLow", c.get("low")) for c in candles]
    s = baseline.realized_vol_parkinson(hi, lo, bar_seconds)
    if math.isfinite(s) and s > 0:
        return s
    closes = [c.get("markClose", c.get("close")) for c in candles]
    return baseline.realized_vol_close(closes, bar_seconds)


def snapshot_from_trader_view(
    tv: Mapping[str, Any],
    sigma_by_symbol: Mapping[str, float],
    trader: TraderRef,
    ts: int | None = None,
) -> RiskSnapshot:
    ec = tok(tv.get("effectiveCollateral"))
    mm = tok(tv.get("maintenanceMargin"))
    score = baseline.risk_score(mm, ec)

    positions: list[PositionSnapshot] = []
    prisks: list[baseline.PositionRisk] = []
    for p in tv.get("positions", []):
        size = tok(p.get("positionSize"))
        if size == 0:
            continue
        side = "long" if size > 0 else "short"  # [VERIFY] sign convention
        value = abs(tok(p.get("positionValue")))
        mark = value / abs(size) if size else 0.0  # [VERIFY] positionValue is valued at mark
        liq = tok(p.get("liquidationPrice")) or None
        sym = str(p.get("symbol"))
        sigma = sigma_by_symbol.get(sym, float("nan"))
        pr = baseline.position_risk(sym, side, mark, liq, sigma)
        prisks.append(pr)
        positions.append(
            PositionSnapshot(
                symbol=sym,
                side=side,
                # INTEGRATION: lots come from /v1/trader/state basePositionLots; until then base units
                size_lots=_fmt_num(abs(size)),
                notional_usd=round(value, 6),
                entry_price=tok(p.get("entryPrice")),
                mark_price=round(mark, 8),
                liq_price=liq,
                leverage=round(value / ec, 4) if ec > 0 else 0.0,
                unrealized_pnl_usd=tok(p.get("unrealizedPnl")),
            )
        )

    p_acc, sd = baseline.account_risk(prisks)
    return RiskSnapshot(
        trader=trader,
        ts=ts if ts is not None else int(time.time() * 1000),
        tier=map_tier(tv.get("riskTier"), score),
        score=round(score, 2),
        effective_collateral_usd=ec,
        maintenance_margin_usd=mm,
        positions=positions,
        p_liq=PLiq(**{k: round(v, 6) for k, v in p_acc.items()}),
        sigma_distance=None if sd is None else round(sd, 4),
        model="baseline",
    )


def _fmt_num(x: float) -> str:
    return f"{x:.9f}".rstrip("0").rstrip(".") or "0"


def fetch_sigma(client: PhoenixClient, symbol: str, now_ms: int | None = None) -> float:
    now_ms = now_ms or int(time.time() * 1000)
    start = now_ms - CANDLE_LOOKBACK_BARS * CANDLE_BAR_SECONDS * 1000
    for sym in (symbol, base_symbol(symbol)):  # [VERIFY] candles keyed by "SOL" or "SOL-PERP"
        try:
            c = client.candles(sym, CANDLE_TIMEFRAME, start, now_ms, CANDLE_LOOKBACK_BARS)
        except Exception:  # noqa: BLE001, S112 — try the next symbol form
            continue
        if isinstance(c, list) and c:
            return vol_from_candles(c, CANDLE_BAR_SECONDS)
    return float("nan")


def live_snapshot(
    authority: str,
    pda_index: int = 0,
    sub: int = 0,
    client: PhoenixClient | None = None,
    sigma_fn: Callable[[PhoenixClient, str], float] = fetch_sigma,
) -> RiskSnapshot:
    own = client is None
    client = client or PhoenixClient()
    try:
        tv = client.trader_view(trader_pda(authority, pda_index, sub))
        syms = {str(p.get("symbol")) for p in tv.get("positions", [])}
        sigma = {s: sigma_fn(client, s) for s in syms}
        return snapshot_from_trader_view(
            tv, sigma, TraderRef(authority=authority, pda_index=pda_index, subaccount_index=sub)
        )
    finally:
        if own:
            client.close()
