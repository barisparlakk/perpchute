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

# When the candle fetch fails (e.g. Phoenix 429), σ must never fall to the 1e-4 floor: that turned
# every P(liq) into 0.0. Fallback order: the last good σ for the market, then a default = p90 of
# the 24h σ over 2026-11-03 → 12-03 (per √h, from real 5m candles), then a high generic value.
# All of them err towards higher P(liq), i.e. warning early.
DEFAULT_SIGMA = {"SOL": 0.0098, "BTC": 0.0078, "ETH": 0.0095}
FALLBACK_SIGMA = 0.02
_SIGMA_GOOD: dict[str, float] = {}  # symbol → last σ fetched successfully (process lifetime)
SIGMA_STALE: dict[str, bool] = {}  # symbol → True when the last fetch failed and σ is a fallback


def tok(x: Any) -> float:
    """Phoenix TokenAmount {value, decimals, ui} → float in human units.

    Verified on mainnet (D-008): `value` is integer atoms and ui == value / 10**decimals.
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


def tier_from_margins(
    ec: float,
    initial: float,
    cancel: float,
    maintenance: float,
    backstop: float = 0.0,
    high_risk: float = 0.0,
) -> RiskTier:
    """Phoenix tier ladder, copied from Rise SDK src/margin/compute.ts `computeRiskTier`:
    EC < highRisk → HighRisk; < backstop → BackstopLiquidatable; < MM → Liquidatable;
    < cancel → Cancellable; < IM → AtRisk; else Safe."""
    if ec < 0 or ec < high_risk:
        return "HighRisk"
    if ec < backstop:
        return "BackstopLiquidatable"
    if ec < maintenance:
        return "Liquidatable"
    if ec < cancel:
        return "Cancellable"
    if ec < initial:
        return "AtRisk"
    return "Safe"


def map_tier(phoenix_tier: str | None, score: float, tv: Mapping[str, Any] | None = None) -> RiskTier:
    if phoenix_tier and phoenix_tier in _TIER_MAP:
        return _TIER_MAP[phoenix_tier]
    # Phoenix did not report a tier (e.g. replay/synthetic input): recompute from margins if we
    # have them, else a score-only approximation (score 1000 == the MM boundary exactly).
    if tv is not None and tv.get("initialMargin") is not None:
        backstop = sum(tok(p.get("backstopMargin")) for p in tv.get("positions", []))
        return tier_from_margins(
            tok(tv.get("effectiveCollateral")),
            tok(tv.get("initialMargin")),
            tok(tv.get("cancelMargin")),
            tok(tv.get("maintenanceMargin")),
            backstop,
        )
    if score >= 1000:
        return "Liquidatable"
    if score >= 500:  # IM ≈ 2×MM on observed markets → AtRisk from ~500
        return "AtRisk"
    return "Safe"


_MARKET_META: dict[str, dict] = {}
_MARKET_META_TS = 0.0
MARKET_META_TTL_S = 3600.0


def market_meta(client: PhoenixClient) -> dict[str, dict]:
    """symbol → {baseLotsDecimals, takerFee, ...} from /v1/view/exchange/markets (cached 1h)."""
    global _MARKET_META_TS
    if not _MARKET_META or time.time() - _MARKET_META_TS > MARKET_META_TTL_S:
        rows = client.markets()
        rows = rows if isinstance(rows, list) else rows.get("markets", [])
        _MARKET_META.clear()
        _MARKET_META.update({str(m["symbol"]): m for m in rows if "symbol" in m})
        _MARKET_META_TS = time.time()
    return _MARKET_META


def lot_decimals(client: PhoenixClient) -> dict[str, int]:
    return {s: int(m["baseLotsDecimals"]) for s, m in market_meta(client).items()
            if m.get("baseLotsDecimals") is not None}


def to_lots(base_units: float, decimals: int | None) -> str:
    """Base units → integer base lots (string), e.g. SOL (2 decimals): 6.54 → "654".
    Without decimals we return base units and the caller must not send it on-chain."""
    if decimals is None:
        return _fmt_num(base_units)
    return str(round(base_units * 10**decimals))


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
    lot_dec: Mapping[str, int] | None = None,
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
        # Verified on mainnet (D-008): a long has positionSize > 0 and virtualQuotePosition < 0.
        side = "long" if size > 0 else "short"
        value = abs(tok(p.get("positionValue")))
        # Verified (D-008): positionValue = |size| × mark (BTC long: 57.8985 / 0.0011 = 52635,
        # consistent with entry 86023 and uPnL −36.73).
        mark = value / abs(size) if size else 0.0
        liq = tok(p.get("liquidationPrice")) or None
        sym = str(p.get("symbol"))
        sigma = sigma_by_symbol.get(sym, float("nan"))
        pr = baseline.position_risk(sym, side, mark, liq, sigma)
        prisks.append(pr)
        positions.append(
            PositionSnapshot(
                symbol=sym,
                side=side,
                # Lots = base × 10^baseLotsDecimals (market config, verified D-008).
                size_lots=to_lots(abs(size), (lot_dec or {}).get(sym)),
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
        tier=map_tier(tv.get("riskTier"), score, tv),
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


def held_symbols(tv: dict) -> set[str]:
    """Markets with an open position. Phoenix's trader view can list every market it has ever
    touched with positionSize 0 (one mainnet trader lists 94); reading σ or books for those cost
    ~0.2 s each, hit Phoenix's rate limit and marked every answer stale (issue #35)."""
    return {str(p.get("symbol")) for p in tv.get("positions", []) if tok(p.get("positionSize")) != 0}


def fetch_sigma(client: PhoenixClient, symbol: str, now_ms: int | None = None) -> float:
    now_ms = now_ms or int(time.time() * 1000)
    start = now_ms - CANDLE_LOOKBACK_BARS * CANDLE_BAR_SECONDS * 1000
    # Verified (D-005): positions and candles both use bare symbols ("SOL"); the base_symbol try is
    # only a fallback for "SOL-PERP"-style input.
    for sym in dict.fromkeys((symbol, base_symbol(symbol))):
        try:
            c = client.candles(sym, CANDLE_TIMEFRAME, start, now_ms, CANDLE_LOOKBACK_BARS)
        except Exception:  # noqa: BLE001, S112 — try the next symbol form
            continue
        if isinstance(c, list) and c:
            s = vol_from_candles(c, CANDLE_BAR_SECONDS)
            if math.isfinite(s) and s > 0:
                _SIGMA_GOOD[symbol] = s
                SIGMA_STALE[symbol] = False
                return s
    SIGMA_STALE[symbol] = True
    return fallback_sigma(symbol)


def fallback_sigma(symbol: str) -> float:
    if symbol in _SIGMA_GOOD:
        return _SIGMA_GOOD[symbol]
    return DEFAULT_SIGMA.get(base_symbol(symbol), FALLBACK_SIGMA)


def live_snapshot(
    authority: str,
    pda_index: int = 0,
    sub: int = 0,
    client: PhoenixClient | None = None,
    sigma_fn: Callable[[PhoenixClient, str], float] = fetch_sigma,
) -> RiskSnapshot:
    ref = TraderRef(authority=authority, pda_index=pda_index, subaccount_index=sub)
    if client is None:
        return _live_snapshot_cached(ref)
    own = False
    try:
        tv = client.trader_view(trader_pda(authority, pda_index, sub))
        syms = held_symbols(tv)
        sigma = {s: sigma_fn(client, s) for s in syms}
        return snapshot_from_trader_view(
            tv, sigma, TraderRef(authority=authority, pda_index=pda_index, subaccount_index=sub),
            lot_dec=lot_decimals(client),
        )
    finally:
        if own:
            client.close()


def _live_snapshot_cached(ref: TraderRef) -> RiskSnapshot:
    """API path (live.py): shared client, TTL caches, last good data when Phoenix rate-limits."""
    from . import live

    tv = live.trader_view(trader_pda(ref.authority, ref.pda_index, ref.subaccount_index))
    syms = held_symbols(tv.value)
    sig = live.sigmas(syms)
    meta = live.market_meta()
    dec = {s: int(m["baseLotsDecimals"]) for s, m in meta.items()
           if m.get("baseLotsDecimals") is not None}
    snap = snapshot_from_trader_view(tv.value, {s: r.value for s, r in sig.items()}, ref,
                                     lot_dec=dec)
    if tv.stale or any(r.stale for r in sig.values()):
        snap = snap.model_copy(update={"stale": True, "age_ms": tv.age_ms})
    return snap
