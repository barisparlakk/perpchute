// Source of truth for every JSON object that crosses a package boundary.
// Python mirror: risk/ripcord_risk/schemas.py (pydantic). Change only via docs/DECISIONS.md.

/** Phoenix risk tiers, in order of increasing danger. */
export type RiskTier =
  | "Safe"
  | "AtRisk"
  | "Cancellable"
  | "Liquidatable"
  | "BackstopLiquidatable"
  | "HighRisk";

export type PresetName = "conservative" | "balanced" | "aggressive";

export type PolicyMode = "Auto" | "Ladder" | "Paused";

export interface LadderRung {
  symbol: string;
  triggerPrice: number;
  reduceBps: number;
  isLong: boolean;
}

/** Mirrors the on-chain `Policy` struct (SPEC §5.1). Atom amounts are strings. */
export interface Policy {
  mode: PolicyMode;
  triggerScore: number; // 1000 ≈ liquidatable
  targetScore: number;
  minImprovement: number;
  maxStepBps: number;
  maxTotalBps: number;
  cooldownSlots: number;
  maxSlippageBps: number;
  bountyBase: string; // USDC atoms
  bountyBps: number;
  bountyCap: string; // USDC atoms
  ladder: LadderRung[]; // max 4
}

export interface TraderRef {
  authority: string; // wallet (base58)
  pdaIndex: number;
  subaccountIndex: number;
}

export interface PositionSnapshot {
  symbol: string; // e.g. "SOL-PERP"
  side: "long" | "short";
  sizeLots: string;
  notionalUsd: number;
  entryPrice: number;
  markPrice: number;
  liqPrice: number | null;
  leverage: number;
  unrealizedPnlUsd: number;
}

/** GET /risk/{authority} */
export interface RiskSnapshot {
  trader: TraderRef;
  ts: number; // unix ms
  tier: RiskTier;
  score: number; // Phoenix-style score, ~MM / effective collateral × 1000
  effectiveCollateralUsd: number;
  maintenanceMarginUsd: number;
  positions: PositionSnapshot[];
  /** Probability of reaching Liquidatable within the horizon. */
  pLiq: { h15m: number; h1h: number; h4h: number };
  /** Distance to liquidation in volatility units (d / σ√1h) for the riskiest position. */
  sigmaDistance: number | null;
  model: "baseline" | "lgbm-v1";
  /** Present only when Phoenix could not be refreshed (e.g. HTTP 429) and this answer uses the
   *  last good data (D-015). `ageMs` = age of that trader data. Omitted when fresh. */
  stale?: boolean;
  ageMs?: number;
}

export type RescueKind = "CancelRiskIncreasing" | "ReduceOnly";

export interface RescueStep {
  kind: RescueKind;
  symbol: string;
  sizeLots: string; // "0" for cancels
  reduceFraction: number; // 0..1 of the position
  limitPrice: number;
  expectedScoreAfter: number;
  expectedSlippageBps: number;
}

/** POST /plan */
export interface RescuePlan {
  trader: TraderRef;
  ts: number;
  needed: boolean; // false if score < triggerScore
  preScore: number;
  steps: RescueStep[];
  expectedScoreAfter: number;
  pLiqAfter: { h1h: number };
  reason: string; // human-readable, shown in UI and Telegram
}

/**
 * Emitted by the rescuer (SSE /events) — mirrors on-chain RescueExecuted + context. Per mode (D-212):
 * - fork:   a landed Guard `rescue` tx. protection, rescuer (base58), slot and signature are all set.
 * - shadow: a mainnet simulation, never sent. protection, rescuer, slot and signature are null; bounty "0".
 * - replay: C's replayed liquidations (D-210). protection, slot and signature are null; rescuer is a simulated
 *           bot id ("replay:<name>", not an address); ts is the historical time of the step.
 * Frames: `id: <id>` + `data: <RescueEvent JSON>` (no event name) on GET /events.
 */
export interface RescueEvent {
  id: string;
  mode: "fork" | "shadow" | "replay";
  trader: TraderRef;
  protection: string | null; // Protection PDA; null in shadow and replay
  rescuer: string | null; // fork: rescuer wallet; replay: "replay:<bot>"; shadow: null
  kind: RescueKind; // CancelRiskIncreasing: sizeLots "0", position untouched (D-111/D-211)
  symbol: string; // Phoenix market symbol as emitted, e.g. "SOL" (no "-PERP" suffix; rescuer WIRE_SUFFIX)
  sizeLots: string;
  preScore: number;
  postScore: number;
  preTier: RiskTier;
  postTier: RiskTier;
  bountyUsdcAtoms: string;
  slot: number | null; // null in shadow and replay
  signature: string | null; // null in shadow and replay
  ts: number;
}

/** GET /replay/summary */
export interface ReplaySummary {
  preset: PresetName;
  window: { from: number; to: number };
  liquidationsInWindow: number;
  liquidationsPrevented: number;
  preventedPct: number;
  usdSaved: number; // avoided penalty + kept collateral − slippage − bounties
  bountiesPaidUsd: number;
  slippageCostUsd: number;
  falsePositiveRescues: number;
  falsePositiveCostUsd: number;
  byMarket: { symbol: string; liquidations: number; prevented: number; usdSaved: number }[];
  dataSource: "phoenix-rest" | "onchain-logs" | "synthetic";
  /** % of all episodes prevented AND still open at the end of the 12h replay horizon (D-014). Optional: fixtures omit it. */
  stillOpen12hPct?: number;
}

/** GET /replay/events */
export interface ReplayEvent {
  trader: TraderRef;
  symbol: string;
  liquidatedAt: number;
  liquidationLossUsd: number;
  wouldTriggerAt: number | null;
  rescueSteps: RescueStep[];
  prevented: boolean;
  usdSaved: number;
}

export interface RescuerStats {
  rescuer: string;
  rescues: number;
  bountiesUsdcAtoms: string;
  lastRescueTs: number | null;
}
