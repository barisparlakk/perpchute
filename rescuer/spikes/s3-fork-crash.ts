/**
 * Spike S3: on a local Surfpool mainnet fork, move a Phoenix market's mark price and watch a real
 * (lazily cloned) leveraged trader go Safe → AtRisk → … via Hawkeye view_margin.
 *
 * Price override = Surfpool cheatcode `surfnet_setAccount` on the PerpAssetMap account: we rewrite the
 * asset's `oraclePrice.markPrice.price` (slot, ticks) and `finalizedMarkPrice`. Offsets are found by
 * decoding with the Rise SDK and locating the decoded u64 values inside that asset's slot bytes.
 *
 * FORK ONLY: refuses to run unless RPC_URL_FORK points at localhost.
 *
 * Usage: tsx spikes/s3-fork-crash.ts [authority] [subaccountIndex] [symbol] [--drop 12] [--steps 6]
 */
import { createPhoenixClient, decodePerpAssetMap, type HawkeyeMarginReturn } from "@ellipsis-labs/rise";

const FORK = process.env.RPC_URL_FORK || "http://127.0.0.1:8899";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(FORK)) throw new Error(`refusing: ${FORK} is not a local fork`);

const args = process.argv.slice(2);
const flag = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const pos = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const AUTHORITY = pos[0] ?? "92dpVUxNxu4qwhVMAji3nLuSKkerJ6cHRhr6BCADFpfQ";
const SUB = Number(pos[1] ?? 1);
const SYMBOL = pos[2] ?? "SOL";
const DROP_PCT = flag("drop", 12);
const STEPS = flag("steps", 6);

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

const score = (m: HawkeyeMarginReturn) =>
  m.effectiveCollateralQuoteLots <= 0n
    ? Infinity
    : Number((m.maintenanceMarginQuoteLots * 1_000_000n) / m.effectiveCollateralQuoteLots) / 1000;

async function view() {
  const r = await client.rpc.hawkeye.viewMargin({ authority: AUTHORITY as any, traderSubaccountIndex: SUB });
  if (r.err || !r.returnData) throw new Error(`view_margin failed: ${JSON.stringify(r.err)} ${r.logs.slice(-4).join(" | ")}`);
  return r.returnData.decoded;
}

const u64le = (v: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};
function findAll(hay: Buffer, needle: Buffer, from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = hay.indexOf(needle, from); i >= 0 && i < to; i = hay.indexOf(needle, i + 1)) out.push(i);
  return out;
}

async function main() {
  await client.exchange.ready();
  const ex = client.exchange.snapshot().exchange as any;
  const mapAddr: string = ex.perpAssetMap;
  console.log("fork:", FORK, "| PerpAssetMap:", mapAddr);

  const acct = await rpc<any>("getAccountInfo", [mapAddr, { encoding: "base64" }]);
  const data = Buffer.from(acct.value.data[0], "base64");
  const map = decodePerpAssetMap(data);
  const entry = map.metadata.entries.find((e: any) => String(e.key).replace(/\0+$/, "") === SYMBOL);
  if (!entry) throw new Error(`symbol ${SYMBOL} not in PerpAssetMap`);
  const md: any = entry.value;
  const markTicks: bigint = BigInt(md.oraclePrice.markPrice.price.ticks);
  const markSlot: bigint = BigInt(md.oraclePrice.markPrice.price.slot);
  const finalized: bigint = BigInt(md.finalizedMarkPrice);
  console.log(`${SYMBOL}: mark ticks=${markTicks} @slot ${markSlot}, finalizedMarkPrice=${finalized}, account ${data.length} bytes`);

  // Locate this asset's 1568-byte slot: the symbol key immediately precedes it.
  const keyBytes = Buffer.alloc(16);
  keyBytes.write(SYMBOL, "ascii");
  const keyHits = findAll(data, keyBytes, 0, data.length);
  if (keyHits.length !== 1) throw new Error(`symbol key found ${keyHits.length}×`);
  const slotStart = keyHits[0] + 16;
  const slotEnd = slotStart + 1568;
  // price = TicksAtSlot{slot,ticks}: find (markSlot, markTicks) adjacent pair.
  const pair = Buffer.concat([u64le(markSlot), u64le(markTicks)]);
  const pairHits = findAll(data, pair, slotStart, slotEnd);
  const finHits = finalized > 0n ? findAll(data, u64le(finalized), slotStart, slotEnd).filter((o) => o > slotStart + 1000) : [];
  console.log(`offsets (relative to asset slot): (slot,ticks) pairs ${JSON.stringify(pairHits.map((o) => o - slotStart))}, finalizedMarkPrice ${JSON.stringify(finHits.map((o) => o - slotStart))}`);
  // First hit (+16, right after priceSequenceNumber) is markPrice.price; later hits are price
  // components (book/perp) carrying the same (slot, ticks) — patch them all so nothing disagrees.
  if (!pairHits.length) throw new Error("could not locate markPrice.price");
  const finOff = finalized > 0n && finHits.length ? finHits[finHits.length - 1] : -1;

  const pre = await view();
  console.log(`step 0: price ${markTicks} ticks | tier ${pre.riskTier.label} | score ${score(pre).toFixed(1)} | liq ${pre.isLiquidatable}`);

  for (let step = 1; step <= STEPS; step++) {
    const slot = BigInt(await rpc<number>("getSlot", []));
    const newTicks = (markTicks * BigInt(Math.round((100 - (DROP_PCT * step) / STEPS) * 100))) / 10_000n;
    const patched = Buffer.from(data);
    for (const off of pairHits) {
      u64le(slot).copy(patched, off);
      u64le(newTicks).copy(patched, off + 8);
    }
    if (finOff >= 0) u64le(newTicks).copy(patched, finOff);
    await rpc("surfnet_setAccount", [
      mapAddr,
      { data: patched.toString("hex"), lamports: acct.value.lamports, owner: acct.value.owner, executable: false },
    ]);
    const m = await view();
    console.log(
      `step ${step}: price ${newTicks} ticks (−${((DROP_PCT * step) / STEPS).toFixed(1)}%) | tier ${m.riskTier.label} | score ${score(m).toFixed(1)} | liq ${m.isLiquidatable} | EC ${m.effectiveCollateralQuoteLots} MM ${m.maintenanceMarginQuoteLots}`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
