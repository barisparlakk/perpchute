/**
 * Manual reduce-only order for one fork twin, printing health before/after. Fork only (refuses a non-local RPC).
 * Checks that a rescue fill on the moved book leaves effective collateral realistic (D-203), and is a stand-in
 * for the executor until the Guard path exists (M4).
 *
 * Usage (repo root):  pnpm --filter @ripcord/rescuer fork:reduce -- [--twin protected] [--lots 375] [--symbol SOL]
 */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { HawkeyeHealthSource, Side, readyForkClient, isLocal, loadOrCreateWallet, localRpc, marketOrder } from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    twin: { type: "string", default: "protected" },
    lots: { type: "string", default: "375" },
    symbol: { type: "string", default: "SOL" },
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
if (!isLocal(values.rpc!)) throw new Error("reduce.mts runs on a local fork only");

const rpc = localRpc(values.rpc!);
const client = await readyForkClient(values.rpc!, { log: (m) => console.error(m) }); // D-208
const health = new HawkeyeHealthSource(client, [values.symbol!]);
const w = await loadOrCreateWallet(join(ROOT, ".keys", `fork-${values.twin}.json`));
const ref = { authority: w.address, pdaIndex: 0, subaccountIndex: 0 };

const show = async (label: string) => {
  const h = await health.read(ref);
  if (!h) throw new Error("no health for trader");
  console.log(`${label.padEnd(7)} ${h.tier.padEnd(12)} score ${h.score.toFixed(1).padStart(7)}  EC $${h.effectiveCollateralUsd.toFixed(2)}  positions ${h.positions.map((p) => `${p.symbol}:${p.baseLots}`).join(",")}`);
  return h;
};

const before = await show("before");
const pos = before.positions.find((p) => p.symbol === values.symbol);
if (!pos || pos.baseLots === 0n) throw new Error(`no ${values.symbol} position`);
const side = pos.baseLots > 0n ? Side.Ask : Side.Bid; // close a long by selling
const r = await marketOrder(rpc, client, w, values.symbol!, side, BigInt(values.lots!), true);
console.log(`reduce-only ${values.lots} lots ${values.symbol}: ${r.signature.slice(0, 16)}… (${r.unitsConsumed} CU)`);
const after = await show("after");
console.log(`ΔEC $${(after.effectiveCollateralUsd - before.effectiveCollateralUsd).toFixed(2)}`);
