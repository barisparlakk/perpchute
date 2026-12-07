"""Pydantic mirror of packages/shared/src/types.ts.

The TypeScript file is the source of truth. Field names here are snake_case in Python and
serialised as camelCase on the wire (alias generator), so `model_dump(by_alias=True)` matches the
TS interfaces exactly. Keep the field order and optionality identical to types.ts; any change there
must go through docs/DECISIONS.md and be mirrored here in the same commit.
"""

from __future__ import annotations

from typing import Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, model_serializer
from pydantic.alias_generators import to_camel

RiskTier = Literal[
    "Safe", "AtRisk", "Cancellable", "Liquidatable", "BackstopLiquidatable", "HighRisk"
]
RISK_TIERS: tuple[RiskTier, ...] = (
    "Safe",
    "AtRisk",
    "Cancellable",
    "Liquidatable",
    "BackstopLiquidatable",
    "HighRisk",
)
PresetName = Literal["conservative", "balanced", "aggressive"]
PolicyMode = Literal["Auto", "Ladder", "Paused"]
RescueKind = Literal["CancelRiskIncreasing", "ReduceOnly"]
ModelName = Literal["baseline", "lgbm-v1"]
DataSource = Literal["phoenix-rest", "onchain-logs", "synthetic"]


class Wire(BaseModel):
    """Base: camelCase on the wire, accepts either case on input, rejects unknown fields."""

    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid", frozen=False
    )


class LadderRung(Wire):
    symbol: str
    trigger_price: float
    reduce_bps: int
    is_long: bool


class Policy(Wire):
    mode: PolicyMode
    trigger_score: float
    target_score: float
    min_improvement: float
    max_step_bps: int
    max_total_bps: int
    cooldown_slots: int
    max_slippage_bps: int
    bounty_base: str  # USDC atoms
    bounty_bps: int
    bounty_cap: str  # USDC atoms
    ladder: list[LadderRung]


class TraderRef(Wire):
    authority: str
    pda_index: int
    subaccount_index: int


class PositionSnapshot(Wire):
    symbol: str
    side: Literal["long", "short"]
    size_lots: str
    notional_usd: float
    entry_price: float
    mark_price: float
    liq_price: float | None
    leverage: float
    unrealized_pnl_usd: float


class _Literal(Wire):
    """Keys are already wire names (`h15m`, `h1h`); to_camel would mangle them to `h1H`."""

    model_config = ConfigDict(alias_generator=None, populate_by_name=True, extra="forbid")


class PLiq(_Literal):
    h15m: float
    h1h: float
    h4h: float


class RiskSnapshot(Wire):
    trader: TraderRef
    ts: int
    tier: RiskTier
    score: float
    effective_collateral_usd: float
    maintenance_margin_usd: float
    positions: list[PositionSnapshot]
    p_liq: PLiq
    sigma_distance: float | None
    model: ModelName
    # Optional (D-015): set only when Phoenix could not be refreshed (e.g. HTTP 429) and the
    # answer uses the last good copy; ageMs = age of the trader data. Omitted when fresh.
    stale: bool | None = None
    age_ms: int | None = None

    @model_serializer(mode="wrap")
    def _omit_unset_optional(self, handler):
        d = handler(self)
        for k in ("stale", "ageMs", "age_ms"):
            if k in d and d[k] is None:
                del d[k]
        return d


class RescueStep(Wire):
    kind: RescueKind
    symbol: str
    size_lots: str
    reduce_fraction: float
    limit_price: float
    expected_score_after: float
    expected_slippage_bps: float


class PLiqAfter(_Literal):
    h1h: float


class RescuePlan(Wire):
    trader: TraderRef
    ts: int
    needed: bool
    pre_score: float
    steps: list[RescueStep]
    expected_score_after: float
    p_liq_after: PLiqAfter
    reason: str


class RescueEvent(Wire):
    id: str
    mode: Literal["fork", "shadow", "replay"]
    trader: TraderRef
    protection: str | None
    rescuer: str | None
    kind: RescueKind
    symbol: str
    size_lots: str
    pre_score: float
    post_score: float
    pre_tier: RiskTier
    post_tier: RiskTier
    bounty_usdc_atoms: str
    slot: int | None
    signature: str | None
    ts: int


class Window(Wire):
    # `from` is a Python keyword: field is `from_` with explicit alias.
    from_: int
    to: int

    model_config = ConfigDict(
        alias_generator=lambda n: "from" if n == "from_" else to_camel(n),
        populate_by_name=True,
        extra="forbid",
    )


class MarketReplay(Wire):
    symbol: str
    liquidations: int
    prevented: int
    usd_saved: float


class ReplaySummary(Wire):
    preset: PresetName
    window: Window
    liquidations_in_window: int
    liquidations_prevented: int
    prevented_pct: float
    usd_saved: float
    bounties_paid_usd: float
    slippage_cost_usd: float
    false_positive_rescues: int
    false_positive_cost_usd: float
    by_market: list[MarketReplay]
    data_source: DataSource
    # Optional (D-014): % of all episodes prevented and still open at the end of the 12h horizon.
    still_open_12h_pct: float | None = Field(default=None, alias="stillOpen12hPct")

    @model_serializer(mode="wrap")
    def _omit_unset_optional(self, handler):
        # Optional in types.ts (`stillOpen12hPct?`): omit it rather than send null.
        d = handler(self)
        for k in ("stillOpen12hPct", "still_open_12h_pct"):
            if k in d and d[k] is None:
                del d[k]
        return d


class ReplayEvent(Wire):
    trader: TraderRef
    symbol: str
    liquidated_at: int
    liquidation_loss_usd: float
    would_trigger_at: int | None
    rescue_steps: list[RescueStep]
    prevented: bool
    usd_saved: float


class RescuerStats(Wire):
    rescuer: str
    rescues: int
    bounties_usdc_atoms: str
    last_rescue_ts: int | None


# ---- request bodies -------------------------------------------------------------------------


class PlanRequest(Wire):
    """POST /plan body (SPEC §7.3): { authority, pda_index, sub, policy }.

    SPEC writes the keys in snake_case; accept those plus camelCase variants so B and D can send
    either. Serialised form is camelCase like every other wire object.
    """

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    authority: str
    pda_index: int = Field(0, validation_alias=AliasChoices("pda_index", "pdaIndex"))
    sub: int = Field(
        0, validation_alias=AliasChoices("sub", "subaccountIndex", "subaccount_index")
    )
    policy: Policy | None = None
    preset: PresetName | None = None


class Health(BaseModel):
    ok: bool
    model_version: str
    data_through: int | None
