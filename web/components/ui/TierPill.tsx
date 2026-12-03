import type { RiskTier } from "@ripcord/shared";

const TIER_STYLE: Record<RiskTier, string> = {
  Safe: "text-safe bg-safe/10",
  AtRisk: "text-warn bg-warn/10",
  Cancellable: "text-chute bg-chute/10",
  Liquidatable: "text-danger bg-danger/10",
  BackstopLiquidatable: "text-danger bg-danger/15",
  HighRisk: "text-danger bg-danger/20",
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
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TIER_STYLE[tier]}`}>{TIER_LABEL[tier]}</span>;
}
