import type { RiskTier } from "@ripcord/shared";

const TIER_STYLE: Record<RiskTier, string> = {
  Safe: "text-safe border-safe/40",
  AtRisk: "text-chute border-chute/50",
  Cancellable: "text-chute border-chute/70 bg-chute/10",
  Liquidatable: "text-danger border-danger/60 bg-danger/10",
  BackstopLiquidatable: "text-danger border-danger/70 bg-danger/15",
  HighRisk: "text-danger border-danger/80 bg-danger/20",
};

const TIER_LABEL: Record<RiskTier, string> = {
  Safe: "Safe",
  AtRisk: "At risk",
  Cancellable: "Cancellable",
  Liquidatable: "Liquidatable",
  BackstopLiquidatable: "Backstop",
  HighRisk: "High risk",
};

export function TierPill({ tier }: { tier: RiskTier }) {
  return <span className={`inline-flex items-center rounded-sm border px-2 py-1 font-mono text-[11px] leading-none tracking-[0.04em] whitespace-nowrap ${TIER_STYLE[tier]}`}>{TIER_LABEL[tier]}</span>;
}
