import type { Policy, RescueStep } from "@ripcord/shared";
import type { PlanView, SubaccountRisk } from "./types";

/**
 * Local fallback for "what PerpChute would do now" when the Risk API planner is offline.
 * Model: maintenance margin scales linearly with position size and effective collateral is unchanged
 * by a reduce (uPnL is already counted), so closing fraction f of position p lowers the score by
 * f × MM_p / EC × 1000. Slippage and fees are not modelled; the UI labels this "estimate".
 */
export function localPlan(sub: SubaccountRisk, policy: Policy): Extract<PlanView, { source: "local-estimate" }> {
  const ec = sub.effectiveCollateralUsd;
  const base = {
    trader: sub.trader,
    ts: Date.now(),
    preScore: sub.score,
    pLiqAfter: null,
  };

  if (sub.score < policy.triggerScore) {
    return {
      source: "local-estimate",
      plan: {
        ...base,
        needed: false,
        steps: [],
        expectedScoreAfter: sub.score,
        reason: `Score ${fmt(sub.score)} is below the ${policy.triggerScore} trigger. PerpChute would do nothing.`,
      },
    };
  }

  const steps: RescueStep[] = [];
  let mm = sub.maintenanceMarginUsd;
  const targetMm = (policy.targetScore * ec) / 1000;
  const maxStep = policy.maxStepBps / 10_000;
  const byMargin = [...sub.positions]
    .filter((p) => (p.maintenanceMarginUsd ?? 0) > 0)
    .sort((a, b) => (b.maintenanceMarginUsd ?? 0) - (a.maintenanceMarginUsd ?? 0));

  if (sub.openOrders > 0) {
    steps.push({
      kind: "CancelRiskIncreasing",
      symbol: byMargin[0]?.symbol ?? "ALL",
      sizeLots: "0",
      reduceFraction: 0,
      limitPrice: 0,
      expectedScoreAfter: score(mm, ec),
      expectedSlippageBps: 0,
    });
  }

  for (const p of byMargin) {
    if (mm <= targetMm || ec <= 0) break;
    const mmP = p.maintenanceMarginUsd ?? 0;
    const f = Math.min(maxStep, (mm - targetMm) / mmP);
    if (f <= 0) continue;
    const fr = Math.ceil(f * 100) / 100; // whole percent, rounded up
    mm -= Math.min(fr, maxStep) * mmP;
    const band = policy.maxSlippageBps / 10_000;
    steps.push({
      kind: "ReduceOnly",
      symbol: p.symbol,
      sizeLots: String(Math.round(Number(p.sizeLots) * Math.min(fr, maxStep))),
      reduceFraction: Math.min(fr, maxStep),
      limitPrice: p.side === "long" ? p.markPrice * (1 - band) : p.markPrice * (1 + band),
      expectedScoreAfter: score(mm, ec),
      expectedSlippageBps: 0,
    });
    // One rescue reduces at most one position by maxStep; further steps happen in later rescues.
    break;
  }

  const after = score(mm, ec);
  const reduce = steps.find((s) => s.kind === "ReduceOnly");
  const reason = reduce
    ? `Close ${Math.round(reduce.reduceFraction * 100)}% of the ${reduce.symbol} ${sideOf(sub, reduce.symbol)} → score ${Math.round(sub.score)} → ${Math.round(after)}` +
      (after > policy.targetScore ? ` (above the ${policy.targetScore} target; more rescues would follow after the cooldown).` : ".")
    : "Score is above the trigger, but no position carries maintenance margin to reduce.";

  return { source: "local-estimate", plan: { ...base, needed: true, steps, expectedScoreAfter: after, reason } };
}

const fmt = (s: number) => (s < 10 ? s.toFixed(1) : String(Math.round(s)));

function score(mm: number, ec: number): number {
  if (ec <= 0) return 1000;
  return Math.round((mm / ec) * 10_000) / 10;
}

function sideOf(sub: SubaccountRisk, symbol: string) {
  return sub.positions.find((p) => p.symbol === symbol)?.side ?? "position";
}
