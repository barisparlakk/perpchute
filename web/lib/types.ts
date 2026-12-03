// UI view models derived from the shared contract (@ripcord/shared). Nothing here crosses a package boundary.
import type { PositionSnapshot, RescuePlan, RiskSnapshot } from "@ripcord/shared";
import type { DataSource } from "@/components/ui/DataBadge";

export type PositionView = PositionSnapshot & {
  /** Maintenance margin attributed to this position by Phoenix (USD), null if unknown. */
  maintenanceMarginUsd: number | null;
  /** |mark − liq| / mark, null when there is no liquidation price. */
  distanceToLiq: number | null;
};

/** RiskSnapshot where the model-dependent fields may be missing (risk engine offline). */
export type SubaccountRisk = Omit<RiskSnapshot, "pLiq" | "sigmaDistance" | "model" | "positions"> & {
  positions: PositionView[];
  pLiq: RiskSnapshot["pLiq"] | null;
  sigmaDistance: number | null;
  model: RiskSnapshot["model"] | null;
  openOrders: number;
  isolated: boolean;
  plan: PlanView | null;
};

export type PlanView =
  | { source: "risk-api" | "fixture"; plan: RescuePlan }
  | { source: "local-estimate"; plan: Omit<RescuePlan, "pLiqAfter"> & { pLiqAfter: null }; fallback?: PlanFallback };

/** Why the web shows its own estimate instead of the Risk API plan. Only "offline" means the API is down. */
export type PlanFallback =
  | { why: "offline" } // RISK_API_URL unset or connection failed
  | { why: "timeout" } // Risk API reachable but didn't answer in time
  | { why: "upstream" } // Risk API up, but it couldn't reach Phoenix (503)
  | { why: "error"; status: number }; // Risk API answered with another error

export type TraderSource = "phoenix-rest" | "hawkeye-rpc" | "fixture";

export interface TraderView {
  authority: string;
  pdaIndex: number;
  ts: number;
  slot: number | null;
  source: TraderSource;
  dataSource: DataSource;
  /** Whether P(liq) came from the Ripcord risk engine. */
  riskEngine: "online" | "offline" | "fixture";
  /** Why the risk engine is not "online" (only set for real accounts). */
  riskEngineIssue?: PlanFallback;
  exists: boolean;
  /** Subaccounts with positions or collateral, riskiest first. Subaccount 0 is always present when the trader exists. */
  subaccounts: SubaccountRisk[];
  notes: string[];
}
