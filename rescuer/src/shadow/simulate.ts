/**
 * Shadow simulation (D-003): what would a reduce-only rescue do to a REAL mainnet trader, right now?
 * One simulateTransaction of [ComputeBudget, Phoenix PlaceMarketOrder(ReduceOnly) as the trader, Hawkeye view_margin]
 * with sigVerify:false + replaceRecentBlockhash:true. Hawkeye's return data = margin after the order.
 * Never signs, never sends (the fetch guard in ./guard.ts blocks send methods in shadow mode anyway).
 */
import {
  OrderFlags,
  Side,
  buildHawkeyeViewMarginIx,
  decodeHawkeyeReturnData,
  encodeHawkeyeSimulationTransaction,
  type HawkeyeMarginReturn,
  type PhoenixClient,
} from "@ellipsis-labs/rise";
import type { Blockhash } from "@solana/kit";
import type { RiskTier, TraderRef } from "@ripcord/shared";
import { QUOTE_LOTS_PER_USD, computeScore, toRiskTier } from "../phoenix/health";

export interface MarginView {
  tier: RiskTier;
  score: number;
  effectiveCollateralUsd: number;
  maintenanceMarginUsd: number;
}

export interface ShadowSimulation {
  ok: boolean;
  error: string | null;
  pre: MarginView | null;
  post: MarginView | null;
  unitsConsumed: number | null;
  symbol: string;
  sizeLots: string;
  side: "sell" | "buy";
}

export type JsonRpc = <T>(method: string, params: unknown[]) => Promise<T>;

export function toMarginView(m: HawkeyeMarginReturn): MarginView {
  const ec = Number(m.effectiveCollateralQuoteLots) / QUOTE_LOTS_PER_USD;
  const mm = Number(m.maintenanceMarginQuoteLots) / QUOTE_LOTS_PER_USD;
  return { tier: toRiskTier(m.riskTier.label), score: computeScore(mm, ec), effectiveCollateralUsd: ec, maintenanceMarginUsd: mm };
}

/** Simulate reducing `sizeLots` of the trader's `symbol` position (`positionLots` signed: >0 long). */
export async function simulateReduce(
  client: PhoenixClient,
  rpc: JsonRpc,
  trader: TraderRef,
  symbol: string,
  positionLots: bigint,
  sizeLots: bigint
): Promise<ShadowSimulation> {
  const side = positionLots > 0n ? Side.Ask : Side.Bid; // opposite of the position
  const base = { symbol, sizeLots: sizeLots.toString(), side: side === Side.Ask ? ("sell" as const) : ("buy" as const) };
  const fail = (error: string, pre: MarginView | null = null): ShadowSimulation => ({ ok: false, error, pre, post: null, unitsConsumed: null, ...base });

  const lookup = { authority: trader.authority as any, traderPdaIndex: trader.pdaIndex, traderSubaccountIndex: trader.subaccountIndex };
  const preSim = await client.rpc.hawkeye.viewMargin(lookup);
  if (preSim.err || !preSim.returnData) return fail(`pre view_margin failed: ${JSON.stringify(preSim.err)}`);
  const pre = toMarginView(preSim.returnData.decoded);

  const packet = await client.orderPackets.buildMarketOrderPacket({ symbol, side, baseUnits: 1, orderFlags: OrderFlags.ReduceOnly });
  packet.numBaseLots = sizeLots as any;
  packet.minBaseLotsToFill = 0n as any;
  const orderIx = await client.ixs.buildPlaceMarketOrder({
    authority: trader.authority as any,
    symbol: symbol as any,
    orderPacket: packet,
    traderPdaIndex: trader.pdaIndex,
    traderSubaccountIndex: trader.subaccountIndex,
  });

  await client.exchange.ready();
  const ex: any = client.exchange.snapshot().exchange;
  const traderAccount = await client.pda.getTraderAddress({
    authority: trader.authority as any,
    traderPdaIndex: trader.pdaIndex,
    subaccountIndex: trader.subaccountIndex,
    phoenixProgramAddress: client.pda.getProgramAddress(),
  } as any);
  const viewIx = buildHawkeyeViewMarginIx({
    phoenixProgramAddress: ex.programId ?? client.pda.getProgramAddress(),
    globalConfigurationAddress: ex.globalConfig,
    globalTraderIndex: ex.globalTraderIndex,
    activeTraderBuffer: ex.activeTraderBuffer,
    perpAssetMap: ex.perpAssetMap,
    traderAccount,
  });

  const bh = await rpc<any>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const wire = encodeHawkeyeSimulationTransaction({
    instruction: viewIx as any,
    preInstructions: [orderIx as any],
    blockhash: bh.value.blockhash as Blockhash,
    lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight),
    // fee payer = Hawkeye's simulation payer; the trader is a signer with a zeroed signature (sigVerify:false)
  });
  const sim = await rpc<any>("simulateTransaction", [
    wire,
    { commitment: "confirmed", encoding: "base64", sigVerify: false, replaceRecentBlockhash: true },
  ]);
  const v = sim.value;
  if (v.err) {
    const reason = (v.logs ?? []).find((l: string) => /Error|failed|Insufficient|Denied|Unavailable/i.test(l) && !/invoke|consumed/.test(l));
    return { ...fail(`simulation failed: ${reason ?? JSON.stringify(v.err)}`, pre), unitsConsumed: v.unitsConsumed ?? null };
  }
  const data = v.returnData?.data;
  if (!data) return fail("simulation returned no Hawkeye data", pre);
  const post = toMarginView(decodeHawkeyeReturnData(Buffer.from(Array.isArray(data) ? data[0] : data, "base64")) as HawkeyeMarginReturn);
  return { ok: true, error: null, pre, post, unitsConsumed: v.unitsConsumed ?? null, ...base };
}
