/**
 * Crash a market on the local fork, step by step (SPEC §6): moves the mark AND the maker book (splines) by the same
 * ratio, so fills after the crash happen near the new price (D-202 caveat, fixed in D-203). Prints the twins'
 * health at every step (split-screen narration for the video).
 *
 * Usage: pnpm --filter @ripcord/rescuer fork:crash -- --market SOL --drop 12 --steps 12 [--interval 5] [--no-book] [--up]
 * Keep steps ≤1% (default 12% in 12 steps): near liquidation 2% moved a twin from 574 to 1335 (D-205).
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { HawkeyeHealthSource, readyForkClient, localRpc, movePrice, readMark, setMarks } from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"), // pnpm forwards a literal "--"
  options: {
    market: { type: "string", default: "SOL" },
    drop: { type: "string", default: "12" },
    steps: { type: "string", default: "12" }, // ≤1% per step: the score ladder is steep near liquidation (D-205)
    interval: { type: "string", default: "5" },
    "no-book": { type: "boolean", default: false },
    up: { type: "boolean", default: false },
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
const market = values.market!;
const drop = Number(values.drop) * (values.up ? -1 : 1);
const steps = Math.max(1, Number(values.steps));
const intervalMs = Number(values.interval) * 1000;

const rpc = localRpc(values.rpc!);
const client = await readyForkClient(values.rpc!, { log: (m) => console.error(m) }); // D-208
const health = new HawkeyeHealthSource(client, [market]);
const twinsPath = join(ROOT, "rescuer", "data", "fork-twins.json");
const twins: { label: string; authority: string; pdaIndex: number; subaccountIndex: number }[] = existsSync(twinsPath) ? JSON.parse(await readFile(twinsPath, "utf8")) : [];

async function report(prefix: string) {
  const parts = [];
  for (const t of twins) {
    try {
      const h = await health.read(t);
      const lots = h?.positions.find((p) => p.symbol === market)?.baseLots ?? 0n;
      parts.push(`${t.label}: ${h?.tier.padEnd(12)} ${(Number.isFinite(h!.score) ? h!.score.toFixed(0) : "∞").padStart(6)} pos ${lots}`);
    } catch (e) {
      parts.push(`${t.label}: ${(e as Error).message.slice(0, 60)}`);
    }
  }
  console.log(`${prefix} | ${parts.join(" | ")}`);
}

await setMarks(rpc, client); // make sure everything is fresh before step 0
const start = await readMark(rpc, client, market);
console.log(`crash ${market}: ${drop}% in ${steps} steps every ${intervalMs / 1000}s, book ${values["no-book"] ? "frozen" : "moves with mark"} (start ${start} ticks)`);
await report(`step 0          ${String(start).padStart(6)}`);
for (let i = 1; i <= steps; i++) {
  if (intervalMs) await new Promise((r) => setTimeout(r, intervalMs));
  const pct = (drop * i) / steps;
  const target = (start * BigInt(Math.round((100 - pct) * 100))) / 10_000n;
  const current = await readMark(rpc, client, market);
  if (values["no-book"]) await setMarks(rpc, client, { [market]: target });
  else await movePrice(rpc, client, market, target, current);
  await report(`step ${String(i).padEnd(2)} ${(-pct).toFixed(1).padStart(6)}% ${String(target).padStart(6)}`);
}
