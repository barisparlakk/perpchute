import type { PhoenixClient } from "@ellipsis-labs/rise";
import type { RiskTier, TraderRef } from "@ripcord/shared";

/** Phoenix quote lots are 1e-6 USD (verified on the fork: 100 USDC deposit → ~99.5M quote lots). */
export const QUOTE_LOTS_PER_USD = 1_000_000;

export interface PositionView {
  symbol: string; // Phoenix symbol, e.g. "SOL"
  baseLots: bigint; // signed: >0 long, <0 short
}

/** Health of one Phoenix trader subaccount, source-independent. */
export interface TraderHealth {
  trader: TraderRef;
  ts: number;
  tier: RiskTier;
  score: number; // maintenance margin / effective collateral × 1000 (Infinity when EC ≤ 0)
  effectiveCollateralUsd: number;
  maintenanceMarginUsd: number;
  positions: PositionView[];
  /**
   * Resting limit orders (REST source only; Hawkeye/fork can't see them, D-211). Unknown = undefined, none = [].
   * Used by the planner for cancel-first (D-213).
   */
  restingOrders?: RestingOrder[];
  source: "rest" | "hawkeye";
}

export interface RestingOrder {
  symbol: string;
  side: "bid" | "ask";
  lots: bigint;
  reduceOnly: boolean;
}

/** Orders the Guard's CancelRiskIncreasing would take: not reduce-only, on the position's own side (long → bids). */
export function riskIncreasing(orders: RestingOrder[] | undefined, pos: PositionView): RestingOrder[] {
  if (!orders || pos.baseLots === 0n) return [];
  const side = pos.baseLots > 0n ? "bid" : "ask";
  return orders.filter((o) => o.symbol === pos.symbol && o.side === side && !o.reduceOnly && o.lots > 0n);
}

const TIERS: Record<string, RiskTier> = {
  safe: "Safe",
  atrisk: "AtRisk",
  cancellable: "Cancellable",
  liquidatable: "Liquidatable",
  backstopliquidatable: "BackstopLiquidatable",
  highrisk: "HighRisk",
};

/** Accepts Hawkeye labels (`at_risk`), REST enum values (`atRisk`) and shared names (`AtRisk`). */
export function toRiskTier(label: string): RiskTier {
  const tier = TIERS[label.replace(/[_\s-]/g, "").toLowerCase()];
  if (!tier) throw new Error(`unknown Phoenix risk tier "${label}"`);
  return tier;
}

export function computeScore(maintenanceMargin: number, effectiveCollateral: number): number {
  if (effectiveCollateral <= 0) return maintenanceMargin > 0 ? Infinity : 0;
  return (maintenanceMargin / effectiveCollateral) * 1000;
}

export interface HealthSource {
  read(trader: TraderRef): Promise<TraderHealth | null>;
}

/** Shadow / mainnet: one REST call gives positions + margin (computed by Phoenix at the snapshot slot). */
export class RestHealthSource implements HealthSource {
  constructor(private readonly client: PhoenixClient) {}

  async read(trader: TraderRef): Promise<TraderHealth | null> {
    const snap: any = await this.client.api.traders().getTraderStateSnapshot(trader.authority, { traderPdaIndex: trader.pdaIndex });
    const sa = (snap?.snapshot?.subaccounts ?? []).find((s: any) => s.subaccountIndex === trader.subaccountIndex);
    if (!sa?.margin) return null;
    const ec = Number(sa.margin.effectiveCollateral.ui);
    const mm = Number(sa.margin.maintenanceMargin.ui);
    return {
      trader,
      ts: Date.now(),
      tier: toRiskTier(sa.margin.riskTier),
      score: computeScore(mm, ec),
      effectiveCollateralUsd: ec,
      maintenanceMarginUsd: mm,
      positions: (sa.positions ?? [])
        .map((p: any) => ({ symbol: String(p.symbol), baseLots: BigInt(p.basePositionLots) }))
        .filter((p: PositionView) => p.baseLots !== 0n),
      restingOrders: (sa.orders ?? []).flatMap((m: any) =>
        (m.orders ?? [])
          .filter((o: any) => !o.isConditionalOrder && !o.isStopLoss)
          .map((o: any) => ({ symbol: String(m.symbol), side: String(o.side).toLowerCase() === "ask" ? "ask" : "bid", lots: BigInt(o.sizeRemainingLots ?? "0"), reduceOnly: Boolean(o.reduceOnly) }))
      ),
      source: "rest",
    };
  }
}

/**
 * Fork: Phoenix REST knows nothing about the fork, so read Hawkeye views over the fork RPC.
 * Positions come from view_margin_for_asset for each configured symbol (Hawkeye has no "list positions" view).
 */
export class HawkeyeHealthSource implements HealthSource {
  constructor(
    private readonly client: PhoenixClient,
    private readonly symbols: string[]
  ) {}

  async read(trader: TraderRef): Promise<TraderHealth | null> {
    const lookup = { authority: trader.authority as any, traderPdaIndex: trader.pdaIndex, traderSubaccountIndex: trader.subaccountIndex };
    const margin = await this.client.rpc.hawkeye.viewMargin(lookup);
    if (margin.err || !margin.returnData) {
      // Surface Phoenix's own reason (e.g. OracleMarkPriceUnavailable on a fork without a mark keeper).
      const reason = margin.logs.find((l) => /Error|Unavailable|failed|not found/i.test(l) && !/invoke|consumed/.test(l));
      throw new Error(`hawkeye view_margin failed: ${reason ?? JSON.stringify(margin.err ?? "no return data")}`);
    }
    const m = margin.returnData.decoded;
    const positions: PositionView[] = [];
    for (const symbol of this.symbols) {
      const a = await this.client.rpc.hawkeye.viewMarginForAsset({ ...lookup, symbol: symbol as any });
      const lots = a.returnData?.decoded.baseLots ?? 0n;
      if (!a.err && lots !== 0n) positions.push({ symbol, baseLots: lots });
    }
    const ec = Number(m.effectiveCollateralQuoteLots) / QUOTE_LOTS_PER_USD;
    const mm = Number(m.maintenanceMarginQuoteLots) / QUOTE_LOTS_PER_USD;
    return {
      trader,
      ts: Date.now(),
      tier: toRiskTier(m.riskTier.label),
      score: computeScore(mm, ec),
      effectiveCollateralUsd: ec,
      maintenanceMarginUsd: mm,
      positions,
      source: "hawkeye",
    };
  }
}
