/**
 * Seed two IDENTICAL demo traders on the local fork (SPEC §11): "protected" (gets Ripcord) and "unprotected" twin.
 * Keys: .keys/fork-protected.json, .keys/fork-unprotected.json (created on first run, fork-only, gitignored);
 * with --tag T: .keys/fork-protected-T.json etc., so `pnpm demo` gets new twins on a reused fork (D-208).
 * Writes rescuer/data/fork-watchlist.json (protected trader, for `pnpm --filter @ripcord/rescuer fork`) and
 * rescuer/data/fork-twins.json (both, used by crash.ts to print the split screen).
 *
 * Usage (repo root):  pnpm --filter @ripcord/rescuer fork:seed -- [--usdc 100] [--lots 1500] [--symbol SOL] [--side long]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { HawkeyeHealthSource, Side, limitOrder, readMark, ticksToUsd, usd, readyForkClient, loadOrCreateWallet, localRpc, seedTrader } from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"), // pnpm forwards a literal "--"
  options: {
    usdc: { type: "string", default: "100" },
    lots: { type: "string", default: "1500" },
    symbol: { type: "string", default: "SOL" },
    side: { type: "string", default: "long" },
    tag: { type: "string", default: "" },
    // D-211: a resting same-side order per twin (long → bid below the mark), so the Guard has something to cancel.
    "order-lots": { type: "string", default: "0" },
    "order-offset": { type: "string", default: "3" }, // % away from the mark, on the passive side
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
if (values.side !== "long" && values.side !== "short") throw new Error("--side must be long|short");

const rpc = localRpc(values.rpc!);
const client = await readyForkClient(values.rpc!, { log: (m) => console.error(m) }); // D-208
const health = new HawkeyeHealthSource(client, [values.symbol!]);

const twins = [];
for (const label of ["protected", "unprotected"] as const) {
  const w = await loadOrCreateWallet(join(ROOT, ".keys", `fork-${label}${values.tag ? `-${values.tag}` : ""}.json`));
  console.log(`\n[${label}] ${w.address}`);
  await seedTrader(rpc, client, w, {
    usdc: BigInt(values.usdc!),
    lots: BigInt(values.lots!),
    symbol: values.symbol!,
    side: values.side as "long" | "short",
    log: (m) => console.log(`  ✓ ${m}`),
  });
  const ref = { authority: w.address, pdaIndex: 0, subaccountIndex: 0 };
  const orderLots = BigInt(values["order-lots"]!);
  if (orderLots > 0n) {
    const long = values.side === "long";
    const mark = await readMark(rpc, client, values.symbol!);
    const off = BigInt(Math.round(Number(values["order-offset"]) * 100)); // bps
    const price = long ? (mark * (10_000n - off)) / 10_000n : (mark * (10_000n + off)) / 10_000n;
    await limitOrder(rpc, client, w, values.symbol!, long ? Side.Bid : Side.Ask, orderLots, price);
    console.log(`  ✓ resting ${long ? "bid" : "ask"} ${orderLots} lots @ ${usd(ticksToUsd(client, values.symbol!, price))} (mark ${usd(ticksToUsd(client, values.symbol!, mark))}, ${values["order-offset"]}% away): adds margin, cancellable`);
  }
  const h = await health.read(ref);
  console.log(`  health: ${h?.tier} score ${h?.score.toFixed(1)} EC $${h?.effectiveCollateralUsd.toFixed(2)} positions ${h?.positions.map((p) => `${p.symbol}:${p.baseLots}`).join(",")}`);
  twins.push({ label, ...ref });
}

const dataDir = join(ROOT, "rescuer", "data");
await mkdir(dataDir, { recursive: true });
await writeFile(join(dataDir, "fork-watchlist.json"), JSON.stringify(twins.filter((t) => t.label === "protected"), null, 2));
await writeFile(join(dataDir, "fork-twins.json"), JSON.stringify(twins, null, 2));
console.log(`\nwrote rescuer/data/fork-watchlist.json + fork-twins.json`);
if (!process.env.DEMO_QUIET) console.log(`next: pnpm --filter @ripcord/rescuer fork:crash -- --market ${values.symbol} --drop 12 --steps 12`);
