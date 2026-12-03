// RPC-only Phoenix margin read via Hawkeye (simulateTransaction, read-only).
// Works without perp-api.phoenix.trade and stays inside Helius free-tier limits:
// 3 account reads (cached 10 min) + getLatestBlockhash + simulateTransaction per trader.
// No "server-only" import so the Node spike script can reuse it; only route handlers import it in the app.
import {
  PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
  PHOENIX_PROGRAM_ADDRESS,
  buildHawkeyeViewMarginIx,
  createPhoenixClient,
  decodeGlobalConfiguration,
  getActiveTraderBufferAddresses,
  getGlobalTraderIndexAddresses,
  getPhoenixTraderSubaccountAddress,
  type HawkeyeMarginReturn,
} from "@ellipsis-labs/rise";
import { address, type Address } from "@solana/kit";
import type { RiskTier } from "@ripcord/shared";

const TIER: Record<string, RiskTier> = {
  safe: "Safe",
  at_risk: "AtRisk",
  cancellable: "Cancellable",
  liquidatable: "Liquidatable",
  backstop_liquidatable: "BackstopLiquidatable",
  high_risk: "HighRisk",
};

export interface HawkeyeMargin {
  authority: string;
  traderAccount: string;
  pdaIndex: number;
  subaccountIndex: number;
  exists: boolean;
  tier: RiskTier | null;
  riskState: string | null;
  isLiquidatable: boolean;
  positionCount: number;
  /** maintenance_margin / effective_collateral × 1000 ([VERIFY] vs Phoenix's own score formula). */
  score: number | null;
  quoteDecimals: number;
  /** Raw quote lots as strings (bigint on the wire). */
  lots: {
    collateral: string;
    effectiveCollateral: string;
    maintenanceMargin: string;
    initialMargin: string;
    unrealizedPnl: string;
  } | null;
  slotMs: number;
}

type Exchange = Awaited<ReturnType<typeof loadExchange>>;
let exchangeCache: { at: number; rpcUrl: string; value: Promise<Exchange> } | undefined;

async function rpcCall<T>(rpcUrl: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`RPC ${method} failed with ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error) throw new Error(`RPC ${method}: ${json.error.message ?? "error"}`);
  return json.result as T;
}

async function fetchAccountData(rpcUrl: string, addr: Address): Promise<Uint8Array | null> {
  const r = await rpcCall<{ value: { data: [string, string] } | null }>(rpcUrl, "getAccountInfo", [
    addr,
    { encoding: "base64", commitment: "confirmed" },
  ]);
  if (!r.value) return null;
  return Uint8Array.from(Buffer.from(r.value.data[0], "base64"));
}

async function loadExchange(rpcUrl: string) {
  const lookup = {
    fetchAccount: async (addr: Address) => {
      const data = await fetchAccountData(rpcUrl, addr);
      if (!data) throw new Error(`account not found: ${addr}`);
      return { data };
    },
    addresses: {
      globalConfigurationAddress: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
      phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
    },
  };
  const { data } = await lookup.fetchAccount(PHOENIX_GLOBAL_CONFIGURATION_ADDRESS);
  const config = decodeGlobalConfiguration(data);
  // Sequential on purpose: Helius free tier 429s on bursts.
  const globalTraderIndex = await getGlobalTraderIndexAddresses(lookup as never, config);
  const activeTraderBuffer = await getActiveTraderBufferAddresses(lookup as never, config);
  return {
    phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
    globalConfigurationAddress: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
    globalTraderIndex,
    activeTraderBuffer,
    perpAssetMap: config.perpAssetMapKey,
    quoteDecimals: config.quoteDecimals,
  };
}

function exchange(rpcUrl: string): Promise<Exchange> {
  const fresh = exchangeCache && exchangeCache.rpcUrl === rpcUrl && Date.now() - exchangeCache.at < 10 * 60_000;
  if (!fresh) {
    const value = loadExchange(rpcUrl);
    value.catch(() => (exchangeCache = undefined));
    exchangeCache = { at: Date.now(), rpcUrl, value };
  }
  return exchangeCache!.value;
}

export async function readHawkeyeMargin(
  rpcUrl: string,
  authority: string,
  pdaIndex = 0,
  subaccountIndex = 0,
): Promise<HawkeyeMargin> {
  const started = Date.now();
  const ex = await exchange(rpcUrl);
  const traderAccount = await getPhoenixTraderSubaccountAddress({
    authority: address(authority) as never,
    traderPdaIndex: pdaIndex,
    subaccountIndex,
  });
  const base = { authority, traderAccount, pdaIndex, subaccountIndex, quoteDecimals: ex.quoteDecimals };

  const exists = (await fetchAccountData(rpcUrl, traderAccount)) !== null;
  if (!exists) {
    return { ...base, exists, tier: null, riskState: null, isLiquidatable: false, positionCount: 0, score: null, lots: null, slotMs: Date.now() - started };
  }

  const client = createPhoenixClient({
    rpcUrl,
    ws: false,
    exchangeMetadata: { api: { enabled: false }, rpc: { enabled: false } },
  });
  const ix = buildHawkeyeViewMarginIx({ ...ex, traderAccount } as never);
  const sim = await client.rpc.hawkeye.simulateInstruction<HawkeyeMarginReturn>(ix as never);
  const d = sim.returnData?.decoded;
  if (!d) throw new Error(`Hawkeye returned no data (err=${JSON.stringify(sim.err)})`);

  const ec = d.effectiveCollateralQuoteLots;
  const mm = d.maintenanceMarginQuoteLots;
  const score = ec > 0n ? Number((mm * 1_000_000n) / ec) / 1000 : mm > 0n ? Infinity : 0;

  return {
    ...base,
    exists,
    tier: TIER[d.riskTier.label] ?? null,
    riskState: d.riskState.label,
    isLiquidatable: d.isLiquidatable,
    positionCount: d.positionCount,
    score: Number.isFinite(score) ? Math.round(score * 10) / 10 : null,
    lots: {
      collateral: d.collateralQuoteLots.toString(),
      effectiveCollateral: ec.toString(),
      maintenanceMargin: mm.toString(),
      initialMargin: d.initialMarginQuoteLots.toString(),
      unrealizedPnl: d.unrealizedPnlQuoteLots.toString(),
    },
    slotMs: Date.now() - started,
  };
}
