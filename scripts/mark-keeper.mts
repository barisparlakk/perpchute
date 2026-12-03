/**
 * Fork mark keeper: nothing cranks Phoenix's oracle on a fork, so marks go stale and Hawkeye / orders fail with
 * OracleMarkPriceUnavailable (~2000 slots). Every --interval seconds: refresh every market's price slots/timestamps
 * (price unchanged) and the maker quotes' update slots of --symbols. Started by scripts/fork.sh.
 *
 * Known race (D-008): this read-modify-writes whole accounts; a write landing between read and write is lost.
 * Interval ≫ write time (ms), and crash.ts re-reads before each step, so it is acceptable for the demo.
 */
import { parseArgs } from "node:util";
import { forkClient, keepFresh, localRpc } from "../rescuer/src/fork/index";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"), // pnpm forwards a literal "--"
  options: {
    interval: { type: "string", default: "10" },
    symbols: { type: "string", default: "SOL" },
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
const rpc = localRpc(values.rpc!);
const client = forkClient(values.rpc!);
const symbols = values.symbols!.split(",").map((s) => s.trim()).filter(Boolean);
const ms = Number(values.interval) * 1000;

let stop = false;
process.on("SIGINT", () => (stop = true));
process.on("SIGTERM", () => (stop = true));
console.log(`mark keeper: every ${ms / 1000}s, markets fresh + ${symbols.join(",")} quotes`);
while (!stop) {
  try {
    await keepFresh(rpc, client, symbols);
    console.log(`${new Date().toISOString()} refreshed (slot ${await rpc<number>("getSlot", [])})`);
  } catch (e) {
    console.error(`${new Date().toISOString()} keeper error: ${(e as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, ms));
}
