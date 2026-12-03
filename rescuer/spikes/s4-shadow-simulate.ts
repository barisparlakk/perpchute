/**
 * Spike S4: can shadow mode simulate a reduce-only order for a REAL mainnet trader
 * (no signature, no keys) and read back the post-trade health?
 *
 * Approach: one v0 tx = [ComputeBudget, Phoenix PlaceMarketOrder(ReduceOnly), Hawkeye view_margin].
 * simulateTransaction(sigVerify:false, replaceRecentBlockhash:true) → Hawkeye return data = margin AFTER
 * the order. Baseline = Hawkeye view_margin alone. Also asks the RPC for post-state accounts.
 *
 * Read + simulate only. Nothing here can sign or send: there is no keypair, and the only RPC
 * methods called are listed in ALLOWED_RPC_METHODS.
 *
 * Usage: pnpm --filter @ripcord/rescuer spike:s4 [authority] [subaccountIndex]
 */
import {
  OrderFlags,
  Side,
  buildHawkeyeViewMarginIx,
  createPhoenixClient,
  decodeHawkeyeReturnData,
  decodeTrader,
  encodeHawkeyeSimulationTransaction,
  type HawkeyeMarginReturn,
} from "@ellipsis-labs/rise";
import type { Address, Blockhash } from "@solana/kit";

const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const RPC_URL = process.env.RPC_URL_MAINNET || process.env.RPC_URL || PUBLIC_RPC;
const REDACTED_RPC = RPC_URL === PUBLIC_RPC ? PUBLIC_RPC : new URL(RPC_URL).host + " (key redacted)";
const ALLOWED_RPC_METHODS = new Set([
  "getTransaction",
  "getLatestBlockhash",
  "simulateTransaction",
  "getAccountInfo",
]);
const REDUCE_FRACTION = 0.25;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  if (!ALLOWED_RPC_METHODS.has(method)) throw new Error(`shadow: RPC method ${method} not allowed`);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (res.status === 429 && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const body = (await res.json()) as { result?: T; error?: unknown };
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
    return body.result as T;
  }
}

const client = createPhoenixClient({ rpcUrl: RPC_URL, ws: false });

/** Score as in SPEC §4: maintenance margin / effective collateral × 1000. */
function score(m: HawkeyeMarginReturn): number {
  if (m.effectiveCollateralQuoteLots <= 0n) return Infinity;
  return Number((m.maintenanceMarginQuoteLots * 1_000_000n) / m.effectiveCollateralQuoteLots) / 1000;
}

function summarize(m: HawkeyeMarginReturn) {
  return {
    tier: m.riskTier.label,
    state: m.riskState.label,
    score: Number(score(m).toFixed(1)),
    positions: m.positionCount,
    effectiveCollateralQL: m.effectiveCollateralQuoteLots.toString(),
    maintenanceMarginQL: m.maintenanceMarginQuoteLots.toString(),
    initialMarginQL: m.initialMarginQuoteLots.toString(),
    uPnlQL: m.unrealizedPnlQuoteLots.toString(),
  };
}

type Candidate = { authority: string; sub: number; symbol: string; lots: bigint; score: number; tier: string };

/** Find real traders with open positions: recent fills → tx signers → REST trader state. */
async function findCandidates(): Promise<Candidate[]> {
  const sigs = new Set<string>();
  for (const sym of ["SOL", "BTC", "ETH"]) {
    const r = await fetch(`https://perp-api.phoenix.trade/v1/trades/${sym}/fills?limit=20`);
    const j = (await r.json()) as { data: { transactionSignature: string }[] };
    j.data.forEach((f) => sigs.add(f.transactionSignature));
  }
  const signers = new Set<string>();
  for (const sig of [...sigs].slice(0, 25)) {
    try {
      const tx = await rpc<any>("getTransaction", [
        sig,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" },
      ]);
      tx?.transaction?.message?.accountKeys?.filter((k: any) => k.signer).forEach((k: any) => signers.add(k.pubkey));
    } catch (e) {
      console.warn("getTransaction failed", sig.slice(0, 8), (e as Error).message.slice(0, 80));
    }
  }
  console.log(`signers from ${sigs.size} fill txs: ${signers.size}`);
  const out: Candidate[] = [];
  for (const authority of signers) {
    try {
      const snap = await client.api.traders().getTraderStateSnapshot(authority);
      for (const sa of (snap as any).snapshot?.subaccounts ?? []) {
        const m = sa.margin;
        for (const p of sa.positions ?? []) {
          const lots = BigInt(p.basePositionLots);
          if (lots === 0n || !m) continue;
          const ec = Number(m.effectiveCollateral?.ui ?? m.effectiveCollateral?.value ?? 0);
          const mm = Number(m.maintenanceMargin?.ui ?? m.maintenanceMargin?.value ?? 0);
          out.push({ authority, sub: sa.subaccountIndex, symbol: p.symbol, lots, score: ec > 0 ? (mm / ec) * 1000 : Infinity, tier: m.riskTier });
        }
      }
    } catch (e) {
      console.warn("trader state failed", authority.slice(0, 6), (e as Error).message.slice(0, 120));
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

async function exchangeAccounts() {
  await client.exchange.ready();
  const ex = client.exchange.snapshot().exchange as any;
  return {
    phoenixProgramAddress: (ex.programId ?? client.pda.getProgramAddress()) as any,
    globalConfigurationAddress: ex.globalConfig,
    globalTraderIndex: ex.globalTraderIndex,
    activeTraderBuffer: ex.activeTraderBuffer,
    perpAssetMap: ex.perpAssetMap,
  };
}

async function main() {
  console.log("RPC:", REDACTED_RPC);
  let target: Candidate;
  if (process.argv[2]) {
    const authority = process.argv[2];
    const sub = Number(process.argv[3] ?? 0);
    const snap = (await client.api.traders().getTraderStateSnapshot(authority)) as any;
    const sa = snap.snapshot.subaccounts.find((s: any) => s.subaccountIndex === sub);
    const p = sa?.positions?.find((x: any) => BigInt(x.basePositionLots) !== 0n);
    if (!p) throw new Error("no open position for that trader/subaccount");
    target = { authority, sub, symbol: p.symbol, lots: BigInt(p.basePositionLots), score: NaN, tier: sa.margin?.riskTier };
  } else {
    const cands = await findCandidates();
    console.log(`traders with open positions: ${cands.length}`);
    console.table(cands.slice(0, 10).map((c) => ({ ...c, lots: c.lots.toString(), score: c.score.toFixed(1) })));
    if (!cands.length) throw new Error("no candidate traders found");
    target = cands[0];
  }

  const { authority, sub, symbol, lots } = target;
  const reduceLots = (lots < 0n ? -lots : lots) * BigInt(Math.round(REDUCE_FRACTION * 100)) / 100n || 1n;
  const side = lots > 0n ? Side.Ask : Side.Bid; // opposite of the position
  console.log(`\ntarget ${authority} sub=${sub} ${symbol} lots=${lots} → reduce ${reduceLots} lots (${side === Side.Ask ? "sell" : "buy"}, ReduceOnly)`);

  const traderAccount = await client.pda.getTraderAddress({
    authority: authority as any,
    traderPdaIndex: 0,
    subaccountIndex: sub,
    phoenixProgramAddress: client.pda.getProgramAddress(),
  } as any);

  // 1. Baseline health (Hawkeye only).
  const pre = await client.rpc.hawkeye.viewMargin({ authority: authority as any, traderSubaccountIndex: sub });
  if (pre.err || !pre.returnData) throw new Error(`pre view failed: ${JSON.stringify(pre.err)}\n${pre.logs.slice(-5).join("\n")}`);
  const preM = pre.returnData.decoded;
  console.log("PRE ", summarize(preM));

  // 2. Reduce-only market order "as the trader" + Hawkeye view after it, in one tx.
  const packet = await client.orderPackets.buildMarketOrderPacket({ symbol, side, baseUnits: 1, orderFlags: OrderFlags.ReduceOnly });
  packet.numBaseLots = reduceLots as any;
  packet.minBaseLotsToFill = 0n as any;
  const orderIx = await client.ixs.buildPlaceMarketOrder({
    authority: authority as any,
    symbol: symbol as any,
    orderPacket: packet,
    traderPdaIndex: 0,
    traderSubaccountIndex: sub,
  });
  const viewIx = buildHawkeyeViewMarginIx({ ...(await exchangeAccounts()), traderAccount });

  const bh = await rpc<any>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const wire = encodeHawkeyeSimulationTransaction({
    instruction: viewIx as any,
    preInstructions: [orderIx as any],
    blockhash: bh.value.blockhash as Blockhash,
    lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight),
    // fee payer = Hawkeye simulation payer (funded); the trader authority is an extra signer whose
    // signature slot stays zeroed; sigVerify:false skips the check.
  });
  console.log(`tx size: ${Buffer.from(wire, "base64").length} bytes`);

  const t0 = Date.now();
  const sim = await rpc<any>("simulateTransaction", [
    wire,
    {
      commitment: "confirmed",
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
      accounts: { encoding: "base64", addresses: [traderAccount] },
    },
  ]);
  const v = sim.value;
  console.log(`simulate: ${Date.now() - t0} ms, err=${JSON.stringify(v.err)}, CU=${v.unitsConsumed}`);
  if (v.err) {
    console.log((v.logs ?? []).slice(-25).join("\n"));
    process.exitCode = 1;
    return;
  }
  const postM = decodeHawkeyeReturnData(Buffer.from(v.returnData.data[0], "base64")) as HawkeyeMarginReturn;
  console.log("POST", summarize(postM));
  const fillLog = (v.logs ?? []).filter((l: string) => /fill|Fill|matched|base_lots/i.test(l)).slice(0, 5);
  if (fillLog.length) console.log("fill logs:", fillLog);

  // 3. Post-state account (literal S4 question): decode the trader account with the Rise codec.
  const acc = v.accounts?.[0];
  if (acc?.data?.[0]) {
    const bytes = Buffer.from(acc.data[0], "base64");
    try {
      const t = decodeTrader(bytes) as any;
      console.log(`post-state trader account: ${bytes.length} bytes, decoded keys: ${Object.keys(t).slice(0, 12).join(", ")}`);
    } catch (e) {
      console.log(`post-state trader account: ${bytes.length} bytes, decode failed: ${(e as Error).message}`);
    }
  } else {
    console.log("post-state accounts: none returned");
  }

  console.log(
    `\nRESULT score ${score(preM).toFixed(1)} → ${score(postM).toFixed(1)} | tier ${preM.riskTier.label} → ${postM.riskTier.label} | MM ${preM.maintenanceMarginQuoteLots} → ${postM.maintenanceMarginQuoteLots} QL`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
