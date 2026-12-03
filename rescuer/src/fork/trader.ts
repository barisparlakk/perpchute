/**
 * Fork-only test traders: persistent keypairs in .keys/ (gitignored, never funded on any real cluster),
 * register → activate (cheat) → fund (cheat) → deposit → open position, and reduce-only orders.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { webcrypto } from "node:crypto";
import { MarginType, OrderFlags, Side, buildSetComputeUnitLimitIx, type PhoenixClient } from "@ellipsis-labs/rise";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairFromBytes,
  createKeyPairFromPrivateKeyBytes,
  createTransactionMessage,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransaction,
  type Address,
  type Blockhash,
  type Instruction,
} from "@solana/kit";
import { activateTrader, fundWallet, setMarks, setSplines, type Rpc } from "./cheats";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const ORDER_CU = 1_400_000;

export interface ForkWallet {
  keyPair: CryptoKeyPair;
  address: Address;
}

/** Solana-CLI-compatible 64-byte JSON keypair. Created on first use. Fork/test only. */
export async function loadOrCreateWallet(path: string): Promise<ForkWallet> {
  if (existsSync(path)) {
    const bytes = new Uint8Array(JSON.parse(await readFile(path, "utf8")));
    const keyPair = await createKeyPairFromBytes(bytes);
    return { keyPair, address: await getAddressFromPublicKey(keyPair.publicKey) };
  }
  const seed = webcrypto.getRandomValues(new Uint8Array(32));
  const keyPair = await createKeyPairFromPrivateKeyBytes(seed, true);
  const pub = new Uint8Array(await webcrypto.subtle.exportKey("raw", keyPair.publicKey));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify([...seed, ...pub]), { mode: 0o600 });
  return { keyPair: await createKeyPairFromBytes(new Uint8Array([...seed, ...pub])), address: await getAddressFromPublicKey(keyPair.publicKey) };
}

export async function send(rpc: Rpc, ixs: Instruction[], w: ForkWallet, label: string): Promise<{ signature: string; unitsConsumed: number | null }> {
  const bh = await rpc<any>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const msg = appendTransactionMessageInstructions(
    ixs,
    setTransactionMessageLifetimeUsingBlockhash(
      { blockhash: bh.value.blockhash as Blockhash, lastValidBlockHeight: BigInt(bh.value.lastValidBlockHeight) },
      setTransactionMessageFeePayer(w.address, createTransactionMessage({ version: 0 }))
    )
  );
  const wire = getBase64EncodedWireTransaction(await signTransaction([w.keyPair], compileTransaction(msg)));
  // Surfpool can answer a simulate with an RPC "Internal error" when its lazy mainnet fetch times out: retry that
  // transport failure once (D-208). A simulation that RAN and failed is never retried: it is the real answer.
  const simulate = () => rpc<any>("simulateTransaction", [wire, { encoding: "base64", commitment: "confirmed" }]);
  const sim = await simulate().catch(async () => (await new Promise((r) => setTimeout(r, 1500)), simulate()));
  if (sim.value.err) {
    const logs: string[] = sim.value.logs ?? [];
    if (process.env.FORK_SEND_LOGS) console.error(`--- ${label} simulation logs ---\n${logs.join("\n")}\n---`); // debug aid, fork only
    const panic = logs.findIndex((l) => l.includes("PANICKED"));
    const reason =
      panic >= 0
        ? logs.slice(Math.max(0, panic - 3), panic + 1) // the panic location is logged just before the marker
        : logs.filter((l) => /Error|failed|Insufficient|Denied|Unavailable|Invalid/i.test(l) && !/invoke \[|consumed/.test(l)).slice(-3);
    throw new Error(`${label} failed: ${JSON.stringify(sim.value.err)} ${reason.join(" | ")}`);
  }
  const signature = await rpc<string>("sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]);
  for (let i = 0; i < 60; i++) {
    const st = (await rpc<any>("getSignatureStatuses", [[signature]])).value[0];
    if (st?.err) throw new Error(`${label} on-chain error ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus) return { signature, unitsConsumed: sim.value.unitsConsumed ?? null };
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${label}: not confirmed`);
}

export async function traderAccountOf(client: PhoenixClient, authority: Address, subaccountIndex = 0): Promise<string> {
  return client.pda.getTraderAddress({ authority: authority as any, traderPdaIndex: 0, subaccountIndex, phoenixProgramAddress: client.pda.getProgramAddress() } as any);
}

async function isRegistered(rpc: Rpc, address: string) {
  return Boolean((await rpc<any>("getAccountInfo", [address, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]))?.value);
}

export interface SeedOptions {
  usdc: bigint;
  lots: bigint;
  symbol: string;
  side: "long" | "short";
  log?: (msg: string) => void;
}

/** Idempotent-ish: registers only if needed; always tops up, deposits and adds the position. */
export async function seedTrader(rpc: Rpc, client: PhoenixClient, w: ForkWallet, o: SeedOptions) {
  const log = o.log ?? (() => {});
  const trader = await traderAccountOf(client, w.address);
  await fundWallet(rpc, w.address, USDC_MINT, o.usdc);
  if (!(await isRegistered(rpc, trader))) {
    const reg = await client.ixs.buildRegisterTrader({ authority: w.address as any, marginType: MarginType.Cross, traderPdaIndex: 0, traderSubaccountIndex: 0 });
    await send(rpc, ([] as Instruction[]).concat(reg as any), w, "RegisterTrader");
    log(`registered trader ${trader}`);
  }
  const { before } = await activateTrader(rpc, trader);
  if (before !== 0x3e) log(`activated trader (flags 0x${before.toString(16)} → 0x3e, fork cheat)`);
  // Needs a client from readyForkClient(): it corrects Rise's RPC-snapshot usdcMint (D-208), else Ember fails 6010.
  const dep: any = await client.ixs.buildDepositIxs({ authority: w.address as any, amount: o.usdc * 1_000_000n });
  await send(rpc, Array.isArray(dep) ? dep : dep.instructions ?? Object.values(dep), w, "Deposit");
  log(`deposited ${o.usdc} USDC`);
  await setMarks(rpc, client); // marks must be fresh to trade on a fork
  await setSplines(rpc, client, o.symbol, 1); // refill the cloned maker book: an earlier seed may have eaten it
  await marketOrder(rpc, client, w, o.symbol, o.side === "long" ? Side.Bid : Side.Ask, o.lots, false);
  log(`opened ${o.side} ${o.lots} lots ${o.symbol}`);
  return { trader };
}

export async function marketOrder(rpc: Rpc, client: PhoenixClient, w: ForkWallet, symbol: string, side: Side, lots: bigint, reduceOnly: boolean) {
  const packet = await client.orderPackets.buildMarketOrderPacket({ symbol, side, baseUnits: 1, orderFlags: reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None });
  packet.numBaseLots = lots as any;
  packet.minBaseLotsToFill = 0n as any;
  const ix = await client.ixs.buildPlaceMarketOrder({ authority: w.address as any, symbol: symbol as any, orderPacket: packet, traderPdaIndex: 0, traderSubaccountIndex: 0 });
  return send(rpc, [buildSetComputeUnitLimitIx(ORDER_CU), ix as any], w, `${reduceOnly ? "ReduceOnly " : ""}${side === Side.Bid ? "buy" : "sell"} ${lots} ${symbol}`);
}

/** Fork only: a resting post-only-ish limit order at `priceTicks` (D-211: a same-side bid for the CancelRiskIncreasing demo). */
export async function limitOrder(rpc: Rpc, client: PhoenixClient, w: ForkWallet, symbol: string, side: Side, lots: bigint, priceTicks: bigint) {
  const packet = await client.orderPackets.buildLimitOrderPacket({ symbol, side, priceUsd: 1, baseUnits: 1 });
  packet.priceInTicks = priceTicks as any;
  packet.numBaseLots = lots as any;
  const ix = await client.ixs.buildPlaceLimitOrder({ authority: w.address as any, symbol: symbol as any, orderPacket: packet, traderPdaIndex: 0, traderSubaccountIndex: 0 });
  return send(rpc, [buildSetComputeUnitLimitIx(ORDER_CU), ix as any], w, `limit ${side === Side.Bid ? "bid" : "ask"} ${lots} ${symbol} @ ${priceTicks} ticks`);
}
