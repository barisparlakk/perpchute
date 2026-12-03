/**
 * Spike S3 (part 2): a FRESH fork-only keypair registers on Phoenix, deposits USDC and opens a leveraged
 * SOL long on the local Surfpool fork. Funds come from Surfpool cheatcodes (airdrop + surfnet_setTokenAccount),
 * so nothing real is ever spent. The keypair is generated in memory and never written anywhere.
 *
 * FORK ONLY: refuses to run unless RPC_URL_FORK points at localhost.
 * Usage: tsx spikes/s3-fork-seed.ts [--usdc 1000] [--lots 100] [--symbol SOL]
 */
import { MarginType, OrderFlags, Side, buildSetComputeUnitLimitIx, createPhoenixClient } from "@ellipsis-labs/rise";
import { localRpc, readMark, setMarks } from "./fork-cheats";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  generateKeyPair,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransaction,
  type Address,
  type Blockhash,
  type Instruction,
} from "@solana/kit";

const FORK = process.env.RPC_URL_FORK || "http://127.0.0.1:8899";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(FORK)) throw new Error(`refusing: ${FORK} is not a local fork`);
const args = process.argv.slice(2);
const opt = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const USDC = BigInt(opt("usdc", "1000"));
const LOTS = BigInt(opt("lots", "100"));
const SYMBOL = opt("symbol", "SOL");
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(FORK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: unknown };
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result as T;
}

const client = createPhoenixClient({ rpcUrl: FORK, ws: false });

async function send(label: string, ixs: Instruction[], payer: Address, keyPair: CryptoKeyPair) {
  const bh = await rpc<any>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const msg = appendTransactionMessageInstructions(
    ixs,
    setTransactionMessageLifetimeUsingBlockhash(
      { blockhash: bh.value.blockhash as Blockhash, lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight) },
      setTransactionMessageFeePayer(payer, createTransactionMessage({ version: 0 }))
    )
  );
  const tx = await signTransaction([keyPair], compileTransaction(msg));
  const wire = getBase64EncodedWireTransaction(tx);
  // Preflight via simulate first to get logs on failure.
  const sim = await rpc<any>("simulateTransaction", [wire, { encoding: "base64", commitment: "confirmed" }]);
  if (sim.value.err) {
    console.log(`✗ ${label}: ${JSON.stringify(sim.value.err)}\n  ${(sim.value.logs ?? []).slice(-12).join("\n  ")}`);
    throw new Error(`${label} failed`);
  }
  const sig = await rpc<string>("sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]);
  for (let i = 0; i < 40; i++) {
    const st = await rpc<any>("getSignatureStatuses", [[sig]]);
    const s = st.value[0];
    if (s?.err) throw new Error(`${label} on-chain err ${JSON.stringify(s.err)}`);
    if (s?.confirmationStatus) {
      console.log(`✓ ${label} (${sim.value.unitsConsumed} CU) ${sig.slice(0, 16)}…`);
      return sig;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${label}: not confirmed`);
}

async function main() {
  const kp = await generateKeyPair();
  const me = await getAddressFromPublicKey(kp.publicKey);
  console.log("fork trader (ephemeral):", me);

  await rpc("requestAirdrop", [me, 10_000_000_000]);
  await rpc("surfnet_setTokenAccount", [me, USDC_MINT, { amount: Number(USDC * 1_000_000n) }]);
  const bal = await rpc<any>("getTokenAccountsByOwner", [me, { mint: USDC_MINT }, { encoding: "jsonParsed" }]);
  console.log("USDC on fork:", bal.value[0]?.account.data.parsed.info.tokenAmount.uiAmountString);

  const register = await client.ixs.buildRegisterTrader({ authority: me as any, marginType: MarginType.Cross, traderPdaIndex: 0, traderSubaccountIndex: 0 });
  await send("RegisterTrader", ([] as Instruction[]).concat(register as any), me, kp);

  // Fresh traders get capability flags 0x06 (place limit/market only). Mainnet activation (invite) is what
  // grants DepositCollateral etc.; real activated traders show 0x3E. On the FORK we set it directly:
  // Trader layout = disc(8) seq(16) key(32) authority(32) quoteLotCollateral(8) → flags u32 @ 96.
  const traderAddr = await client.pda.getTraderAddress({ authority: me as any, traderPdaIndex: 0, subaccountIndex: 0, phoenixProgramAddress: client.pda.getProgramAddress() } as any);
  const ta = await rpc<any>("getAccountInfo", [traderAddr, { encoding: "base64" }]);
  const tdata = Buffer.from(ta.value.data[0], "base64");
  const FLAGS_OFF = 96;
  console.log(`trader ${traderAddr} capability flags before: 0x${tdata.readUInt32LE(FLAGS_OFF).toString(16)}`);
  tdata.writeUInt32LE(0x3e, FLAGS_OFF);
  await rpc("surfnet_setAccount", [traderAddr, { data: tdata.toString("hex"), lamports: ta.value.lamports, owner: ta.value.owner, executable: false }]);
  console.log("✓ fork cheat: capability flags → 0x3e (activated)");

  const dep: any = await client.ixs.buildDepositIxs({ authority: me as any, amount: USDC * 1_000_000n });
  const depIxs: Instruction[] = Array.isArray(dep) ? dep : dep.instructions ?? Object.values(dep);
  await send("Deposit (ATA + Ember + DepositFunds)", depIxs, me, kp);

  await setMarks(localRpc(FORK), client); // fork has no oracle crank: refresh every market (makers touch them all)
  console.log("✓ fork cheat: all marks refreshed to current slot");
  const packet = await client.orderPackets.buildMarketOrderPacket({ symbol: SYMBOL, side: Side.Bid, baseUnits: 1, orderFlags: OrderFlags.None });
  packet.numBaseLots = LOTS as any;
  packet.minBaseLotsToFill = 0n as any;
  const order = await client.ixs.buildPlaceMarketOrder({ authority: me as any, symbol: SYMBOL as any, orderPacket: packet, traderPdaIndex: 0, traderSubaccountIndex: 0 });
  await send(`PlaceMarketOrder ${SYMBOL} buy ${LOTS} lots`, [buildSetComputeUnitLimitIx(1_400_000), order as any], me, kp);

  const show = async (label: string) => {
    const v = await client.rpc.hawkeye.viewMargin({ authority: me as any, traderSubaccountIndex: 0 });
    const m = v.returnData!.decoded;
    const score = m.effectiveCollateralQuoteLots > 0n ? Number((m.maintenanceMarginQuoteLots * 1_000_000n) / m.effectiveCollateralQuoteLots) / 1000 : Infinity;
    console.log(`${label}: tier ${m.riskTier.label} | score ${score.toFixed(1)} | positions ${m.positionCount} | EC ${m.effectiveCollateralQuoteLots} IM ${m.initialMarginQuoteLots} MM ${m.maintenanceMarginQuoteLots}`);
  };
  await show("margin after open");

  // --rescue-test <dropPct>: crash the mark, then send the reduce-only order a rescue would send (25%).
  if (args.includes("--rescue-test")) {
    const drop = Number(opt("rescue-test", "1.5"));
    const rpcL = localRpc(FORK);
    const { markTicks } = await readMark(rpcL, client, SYMBOL);
    const ticks = (markTicks * BigInt(Math.round((100 - drop) * 100))) / 10_000n;
    await setMarks(rpcL, client, { prices: { [SYMBOL]: ticks } });
    await show(`after −${drop}% (mark ${markTicks}→${ticks})`);
    const ro = await client.orderPackets.buildMarketOrderPacket({ symbol: SYMBOL, side: Side.Ask, baseUnits: 1, orderFlags: OrderFlags.ReduceOnly });
    ro.numBaseLots = (LOTS / 4n) as any;
    ro.minBaseLotsToFill = 0n as any;
    const roIx = await client.ixs.buildPlaceMarketOrder({ authority: me as any, symbol: SYMBOL as any, orderPacket: ro, traderPdaIndex: 0, traderSubaccountIndex: 0 });
    await send(`ReduceOnly sell ${LOTS / 4n} lots`, [buildSetComputeUnitLimitIx(1_400_000), roIx as any], me, kp);
    await show("after reduce-only");
  }
  console.log(`\nnext: npx tsx spikes/s3-fork-crash.ts ${me} 0 ${SYMBOL} --drop 12 --steps 6`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
