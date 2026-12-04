import { z } from "zod";
import type { Policy, RescuePlan, RescueStep } from "@ripcord/shared";
import { riskIncreasing, type PositionView, type TraderHealth } from "../phoenix/health";
import { toWireSymbol } from "../phoenix/symbols";

const RescueStepSchema = z.object({
  kind: z.enum(["CancelRiskIncreasing", "ReduceOnly"]),
  symbol: z.string(),
  sizeLots: z.string().regex(/^\d+$/),
  reduceFraction: z.number().min(0).max(1),
  limitPrice: z.number(),
  expectedScoreAfter: z.number(),
  expectedSlippageBps: z.number(),
});

export const RescuePlanSchema = z.object({
  trader: z.object({ authority: z.string(), pdaIndex: z.number(), subaccountIndex: z.number() }),
  ts: z.number(),
  needed: z.boolean(),
  preScore: z.number(),
  steps: z.array(RescueStepSchema),
  expectedScoreAfter: z.number(),
  pLiqAfter: z.object({ h1h: z.number() }),
  reason: z.string(),
});

export interface PlannerOptions {
  riskApiUrl: string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onFallback?: (reason: string) => void;
}

/** Ask the Risk API for a plan; fall back to the local minimal-reduce planner if it is missing, slow or wrong. */
export async function planRescue(health: TraderHealth, policy: Policy, opts: PlannerOptions): Promise<RescuePlan & { source: "risk-api" | "local" }> {
  if (opts.riskApiUrl) {
    try {
      const plan = await fetchRemotePlan(health, policy, opts);
      return { ...plan, source: "risk-api" };
    } catch (e) {
      opts.onFallback?.((e as Error).message);
    }
  } else {
    opts.onFallback?.("RISK_API_URL not set");
  }
  return { ...localPlan(health, policy), source: "local" };
}

async function fetchRemotePlan(health: TraderHealth, policy: Policy, opts: PlannerOptions): Promise<RescuePlan> {
  const f = opts.fetchImpl ?? fetch;
  const res = await f(new URL("/plan", opts.riskApiUrl!).toString(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      authority: health.trader.authority,
      pda_index: health.trader.pdaIndex,
      sub: health.trader.subaccountIndex,
      policy,
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 3000),
  });
  if (!res.ok) throw new Error(`risk api /plan → HTTP ${res.status}`);
  return RescuePlanSchema.parse(await res.json()) as RescuePlan;
}

const STEP = 0.05; // reduce fractions on a 5% grid (SPEC §7.1)

/**
 * Local fallback: smallest reduce fraction f (5% grid, ≤ maxStep) of the largest position so that
 * score × (1 − f) ≤ targetScore. Assumes maintenance margin scales with size and effective collateral is
 * ~unchanged by a reduce at mark (true up to fees/slippage; checked on the fork, D-202). Shadow mode replaces
 * the estimate with a simulated post-score (M2).
 */
export function localPlan(health: TraderHealth, policy: Policy): RescuePlan {
  const base = {
    trader: health.trader,
    ts: Date.now(),
    preScore: round(health.score),
    pLiqAfter: { h1h: 0 }, // INTEGRATION: only the Risk API estimates probabilities
  };
  if (!(health.score >= policy.triggerScore)) {
    return { ...base, needed: false, steps: [], expectedScoreAfter: round(health.score), reason: `score ${round(health.score)} < trigger ${policy.triggerScore}` };
  }
  const pos = largest(health.positions);
  if (!pos) {
    return { ...base, needed: false, steps: [], expectedScoreAfter: round(health.score), reason: "at risk but no open position found" };
  }
  const maxStep = policy.maxStepBps / 10_000;
  const exact = Number.isFinite(health.score) ? 1 - policy.targetScore / health.score : 1;
  const fraction = Math.min(maxStep, Math.max(STEP, Math.ceil(exact / STEP - 1e-9) * STEP));
  const abs = pos.baseLots < 0n ? -pos.baseLots : pos.baseLots;
  const sizeLots = maxBig(1n, (abs * BigInt(Math.round(fraction * 10_000))) / 10_000n);
  // D-213: the Guard caps a step at floor(|pos| × max_step_bps / 10⁴) lots. A 1-lot minimum above that cap would be
  // a plan the Guard can't execute (the executor rounds it to 0): say so instead of planning a 100% close.
  const guardCap = (abs * BigInt(policy.maxStepBps)) / 10_000n;
  if (guardCap < 1n) {
    return { ...base, needed: false, steps: [], expectedScoreAfter: round(health.score), reason: `${pos.symbol} position of ${abs} lot(s) is too small for one max-step rescue (${policy.maxStepBps / 100}% rounds to 0 lots)` };
  }
  const realFraction = Number(sizeLots) / Number(abs);
  const after = Number.isFinite(health.score) ? health.score * (1 - realFraction) : Infinity;
  const step: RescueStep = {
    kind: "ReduceOnly",
    symbol: toWireSymbol(pos.symbol),
    sizeLots: sizeLots.toString(),
    reduceFraction: round(realFraction, 4),
    limitPrice: 0, // executor derives the band from mark ± policy.maxSlippageBps
    expectedScoreAfter: round(after),
    expectedSlippageBps: 0,
  };
  const capped = exact > maxStep;
  // D-213: cancel first when the trader has same-side resting orders (they add margin; the Guard's
  // CancelRiskIncreasing removes them without trading). Only the REST source can see orders.
  const cancels: RescueStep[] = health.positions
    .filter((p) => riskIncreasing(health.restingOrders, p).length > 0)
    .map((p) => ({ kind: "CancelRiskIncreasing", symbol: toWireSymbol(p.symbol), sizeLots: "0", reduceFraction: 0, limitPrice: 0, expectedScoreAfter: round(health.score), expectedSlippageBps: 0 }));
  const nOrders = health.positions.reduce((n, p) => n + riskIncreasing(health.restingOrders, p).length, 0);
  return {
    ...base,
    needed: true,
    steps: [...cancels, step],
    expectedScoreAfter: round(after),
    reason:
      (cancels.length ? `cancel ${nOrders} risk-increasing order(s) on ${cancels.map((c) => c.symbol).join(",")}, then if still at risk: ` : "") +
      `${pos.symbol} ${pos.baseLots > 0n ? "long" : "short"}: close ${Math.round(realFraction * 100)}% → score ${round(health.score)} → ${round(after)}` +
      (capped ? ` (capped at max step ${policy.maxStepBps / 100}%, target ${policy.targetScore} needs more rescues)` : ""),
  };
}

function largest(positions: PositionView[]): PositionView | undefined {
  const abs = (x: bigint) => (x < 0n ? -x : x);
  return [...positions].sort((a, b) => (abs(b.baseLots) > abs(a.baseLots) ? 1 : -1))[0];
}
const maxBig = (a: bigint, b: bigint) => (a > b ? a : b);
/** JSON has no Infinity: an underwater account (EC ≤ 0) goes on the wire as SCORE_CAP. */
export const SCORE_CAP = 99_999;
const round = (x: number, d = 1) => (Number.isFinite(x) ? Math.min(SCORE_CAP, Math.round(x * 10 ** d) / 10 ** d) : SCORE_CAP);

/**
 * The plan line people read (Telegram AtRisk warning), built from the steps that will actually be tried, in order:
 * `steps` = plan.steps for a planner that knows the orders, or ForkExecutor.preview() on the fork, where the first
 * cancel is a probe the Guard may refuse with NothingToCancel (hence "if any"). No cancel → the planner's own reason.
 */
export function planText(plan: RescuePlan, steps: RescueStep[] = plan.steps): string {
  const cancels = steps.filter((s) => s.kind === "CancelRiskIncreasing");
  if (!cancels.length) return plan.reason;
  const probe = !plan.steps.some((s) => s.kind === "CancelRiskIncreasing"); // the planner didn't see orders: executor probe
  const syms = [...new Set(cancels.map((s) => s.symbol))].join(", ");
  const reduce = steps.find((s) => s.kind === "ReduceOnly");
  const head = `cancel risk-increasing ${syms} orders first${probe ? " (if any)" : ""}`;
  if (!reduce) return head;
  const pct = Math.round(reduce.reduceFraction * 100);
  return `${head}, then close up to ${pct}% ${reduce.symbol} if still at risk (score ${round(plan.preScore)} → ${round(reduce.expectedScoreAfter)})`;
}
