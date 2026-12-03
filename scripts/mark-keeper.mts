/**
 * Fork mark keeper: nothing cranks Phoenix's oracle on a fork, so marks go stale and Hawkeye / orders fail with
 * OracleMarkPriceUnavailable (~2000 slots). Every --interval seconds: refresh every market's price slots/timestamps
 * (price unchanged) and the maker quotes' update slots of --symbols. Started by scripts/fork.sh.
 *
 * Known race (D-203): this read-modify-writes whole accounts; a write landing between read and write is lost.
 * So it skips a tick while the executor's pause file exists (rescuer/data/fork/keeper.pause, written around
 * every rescue send; ignored once older than 60 s in case a rescuer crashed).
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readyForkClient, keepFresh, localRpc } from "../rescuer/src/fork/index";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"), // pnpm forwards a literal "--"
  options: {
    interval: { type: "string", default: "10" },
    symbols: { type: "string", default: "SOL" },
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
const rpc = localRpc(values.rpc!);
const client = await readyForkClient(values.rpc!, { log: (m) => console.error(m) }); // D-208
const symbols = values.symbols!.split(",").map((s) => s.trim()).filter(Boolean);
const ms = Number(values.interval) * 1000;
const PAUSE = process.env.KEEPER_PAUSE_FILE ?? join(resolve(import.meta.dirname, ".."), "rescuer", "data", "fork", "keeper.pause");
const paused = () => existsSync(PAUSE) && Date.now() - Number(readFileSync(PAUSE, "utf8") || 0) < 60_000;

let stop = false;
process.on("SIGINT", () => (stop = true));
process.on("SIGTERM", () => (stop = true));
console.log(`mark keeper: every ${ms / 1000}s, markets fresh + ${symbols.join(",")} quotes`);
while (!stop) {
  if (paused()) {
    console.log(`${new Date().toISOString()} paused (rescue in flight)`);
    await new Promise((r) => setTimeout(r, 1000));
    continue;
  }
  try {
    await keepFresh(rpc, client, symbols);
    console.log(`${new Date().toISOString()} refreshed (slot ${await rpc<number>("getSlot", [])})`);
  } catch (e) {
    console.error(`${new Date().toISOString()} keeper error: ${(e as Error).message}`);
  }
  await new Promise((r) => setTimeout(r, ms));
}
