/**
 * `pnpm demo` (M6, D-208): one command for the video's split screen, protected vs unprotected twin, on the local fork.
 *   1. fork: reuse the fork on :8899 if one is up (Guard redeployed from GUARD_SO, keeper restarted if idle), else start
 *      one (scripts/fork.sh, detached). --fresh always restarts it: a cold fork loads every Phoenix market from public
 *      mainnet, which is slow and rate-limited (D-208), so reuse is the default
 *   2. seed: two identical NEW traders per run (keys .keys/fork-{protected,unprotected}-<run tag>.json), so earlier
 *      runs' positions never stack (scripts/seed-position.mts --tag)
 *   3. protect: Guard onboarding for the "protected" twin only (scripts/protect.mts)
 *   4. rescuer: the real CLI in fork mode (src/cli.ts --mode fork), events server on :8787
 *   5. crash: SOL mark + maker book down ≤1% per step (movePrice, same as fork:crash), both twins printed side by side,
 *      rescues printed as the rescuer reports them
 *      until the unprotected twin is Liquidatable and a reduce-only rescue has landed (or --drop % is reached), then a short hold
 *   6. summary + rescuer/data/demo-last.json; the rescuer stops, the price goes back to where the run started (so the
 *      next run on the same fork starts from the same price; --keep-crash to skip), the fork stays up (--stop-fork)
 * Fork only: every RPC goes through localRpc() (refuses non-local URLs); keys are fork test keys in .keys/.
 *
 * Usage (repo root):  GUARD_SO=/path/to/ripcord_guard.so pnpm demo -- [--drop 20] [--keep-crash] [--step 1] [--fine 0.5] [--fine-from 400] [--interval 5]
 *                     [--preset conservative] [--lots 1500] [--usdc 100] [--fresh] [--stop-fork]
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { GUARD_PROGRAM_ID, HawkeyeHealthSource, PRESETS, type PresetName, readyForkClient, localRpc, movePrice, readMark, setMarks, ticksToUsd, usd } from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    drop: { type: "string", default: "20" }, // cap; the crash stops earlier once the unprotected twin is Liquidatable and a reduce landed
    "keep-crash": { type: "boolean", default: false }, // leave the price crashed (default: restore it for the next run)
    step: { type: "string", default: "1" }, // % per step while both twins are calm
    fine: { type: "string", default: "0.5" }, // % per step once a twin nears the trigger
    "fine-from": { type: "string", default: "400" }, // score at which steps become fine
    interval: { type: "string", default: "5" },
    preset: { type: "string", default: "conservative" },
    lots: { type: "string", default: "1500" },
    side: { type: "string", default: "long" }, // D-214: short twins + a rally instead of a crash (asks get cancelled)
    "order-lots": { type: "string", default: "500" }, // D-211: resting same-side order per twin (0 = none) → the Guard cancels it first
    usdc: { type: "string", default: "100" },
    symbol: { type: "string", default: "SOL" },
    settle: { type: "string", default: "15" }, // seconds to keep the rescuer running after the last step
    fresh: { type: "boolean", default: false },
    "stop-fork": { type: "boolean", default: false },
    port: { type: "string", default: "8899" },
  },
});
const RPC = `http://127.0.0.1:${values.port}`;
const symbol = values.symbol!;
const drop = Number(values.drop);
const short = values.side === "short";
if (values.side !== "long" && !short) throw new Error("--side must be long|short");
const dir = short ? 1 : -1; // price moves against the twins: down for longs, up for shorts
const step = Number(values.step);
const fine = Number(values.fine);
const fineFrom = Number(values["fine-from"]);
if (!(drop > 0) || !(step > 0 && step <= 1) || !(fine > 0 && fine <= step)) throw new Error("need --drop > 0 and 0 < --fine ≤ --step ≤ 1 (%): the score ladder is steep near liquidation (D-205)");
const intervalMs = Number(values.interval) * 1000;
const TSX_CLI = join(ROOT, "rescuer", "node_modules", "tsx", "dist", "cli.mjs"); // node + tsx cli: no shell, no .cmd shim
const FORK_DIR = join(ROOT, "rescuer", "data", "fork");
const PAUSE = join(FORK_DIR, "keeper.pause");
// GUARD_SO absolute: sub-scripts run from rescuer/ (or fork.sh from the root), so a relative path must not depend on their cwd
if (process.env.GUARD_SO) process.env.GUARD_SO = resolve(process.env.GUARD_SO);
const env = { ...process.env, RPC_URL_FORK: RPC, DEMO_QUIET: "1" }; // DEMO_QUIET: sub-scripts skip their standalone "next: …" hints

const c = { dim: "\x1b[2m", b: "\x1b[1m", r: "\x1b[0m", red: "\x1b[31m", grn: "\x1b[32m", yel: "\x1b[33m", mag: "\x1b[35m", cyn: "\x1b[36m" };
const TIER_COLOR: Record<string, string> = { Safe: c.grn, AtRisk: c.yel, Cancellable: c.mag, Liquidatable: c.red, BackstopLiquidatable: c.red, HighRisk: c.red };
const say = (m: string) => console.log(`${c.cyn}▶${c.r} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpcUp() {
  try {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }), signal: AbortSignal.timeout(2000) });
    return Boolean(((await r.json()) as any).result !== undefined);
  } catch {
    return false;
  }
}

/** Stop a previous fork (surfpool + mark keeper) and a previous fork-mode rescuer. Windows orphans them (D-203), so match by command line. */
function stopFork() {
  if (process.platform === "win32") {
    // Only the surfpool on OUR port (Agent A may run its own fork), our mark keeper and fork-mode rescuers.
    const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'surfpool(\\.exe)? start.*--port ${values.port}\\b|mark-keeper\\.mts|cli\\.ts --mode fork' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    spawnSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
  } else {
    spawnSync("pkill", ["-f", `surfpool start.*--port ${values.port}\\b|mark-keeper\\.mts|cli\\.ts --mode fork`], { stdio: "ignore" });
  }
}

function stopStaleRescuers() {
  if (process.platform === "win32") {
    const ps = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'cli\\.ts --mode fork' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
    spawnSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
  } else spawnSync("pkill", ["-f", "cli\\.ts --mode fork"], { stdio: "ignore" });
}

/** Run one of the fork scripts to completion, streaming its output indented. */
function run(script: string, args: string[] = []) {
  return new Promise<void>((ok, fail) => {
    const p = spawn(process.execPath, [TSX_CLI, join(ROOT, "scripts", script), ...args], { cwd: join(ROOT, "rescuer"), env, stdio: ["ignore", "pipe", "pipe"] });
    const pipe = (s: NodeJS.ReadableStream) => createInterface({ input: s }).on("line", (l) => l.trim() && console.log(`  ${c.dim}${l}${c.r}`));
    pipe(p.stdout!);
    pipe(p.stderr!);
    p.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`${script} exited with ${code}`))));
  });
}

// ------------------------------------------------------------------------------------------------ 1. fork
await mkdir(FORK_DIR, { recursive: true });
const keeperFresh = () => existsSync(join(FORK_DIR, "keeper.log")) && Date.now() - statSync(join(FORK_DIR, "keeper.log")).mtimeMs < 30_000;
if (!values.fresh && (await rpcUp())) {
  say(`reusing the fork on ${RPC} (--fresh to restart it)`);
  if (process.env.GUARD_SO) await run("deploy-guard.mts");
  if (!keeperFresh()) {
    say("mark keeper idle: starting one (logs: rescuer/data/fork/keeper.log)");
    const log = openSync(join(FORK_DIR, "keeper.log"), "w");
    spawn(process.execPath, [TSX_CLI, join(ROOT, "scripts", "mark-keeper.mts"), "--interval", "10", "--symbols", symbol], { cwd: join(ROOT, "rescuer"), env, detached: true, windowsHide: true, stdio: ["ignore", log, log] }).unref();
    for (let i = 0; i < 150 && !readFileSync(join(FORK_DIR, "keeper.log"), "utf8").includes("refreshed"); i++) await sleep(1000);
  }
} else {
  if (await rpcUp()) say(`stopping the fork already on :${values.port} for a fresh start`);
  stopFork();
  for (let i = 0; i < 20 && (await rpcUp()); i++) await sleep(500);
  if (!process.env.GUARD_SO) throw new Error("set GUARD_SO to A's ripcord_guard.so (the demo protects a trader with the Guard)");
  say("starting a fresh Surfpool mainnet fork + mark keeper + Guard (logs: rescuer/data/fork/demo-fork.log)");
  const log = openSync(join(FORK_DIR, "demo-fork.log"), "w");
  const fork = spawn("bash", [join(ROOT, "scripts", "fork.sh")], { cwd: ROOT, env: { ...env, FORK_PORT: values.port }, detached: true, windowsHide: true, stdio: ["ignore", log, log] });
  fork.unref();
  let ready = false;
  for (let i = 0; i < 300 && !ready; i++) {
    await sleep(1000);
    const out = existsSync(join(FORK_DIR, "demo-fork.log")) ? readFileSync(join(FORK_DIR, "demo-fork.log"), "utf8") : "";
    if (/guard deploy failed|surfpool exited|keeper died|did not refresh|not found/.test(out)) throw new Error(`fork failed:\n${out}`);
    ready = out.includes("guard deployed");
  }
  if (!ready) throw new Error("fork not ready within 300 s, see rescuer/data/fork/demo-fork.log");
  console.log(`  ${c.dim}${readFileSync(join(FORK_DIR, "demo-fork.log"), "utf8").split("\n").filter((l) => /✓|guard deployed/.test(l)).join("\n  ")}${c.r}`);
}
const rpc = localRpc(RPC);
const client = await readyForkClient(RPC, { log: (m) => console.log(`  ${c.dim}${m}${c.r}`) }); // D-208
const prog = await rpc<any>("getAccountInfo", [GUARD_PROGRAM_ID, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
if (!prog?.value?.executable) throw new Error(`Guard ${GUARD_PROGRAM_ID} not deployed on the fork: set GUARD_SO`);

// ------------------------------------------------------------------------------------------------ 2–3. seed + protect
const tag = `demo${Date.now().toString(36)}`; // new twins per run: earlier runs' positions never stack
say(`seeding two identical traders (run ${tag}): ${values.usdc} USDC, ${values.side} ${values.lots} lots ${symbol}`);
await run("seed-position.mts", ["--usdc", values.usdc!, "--lots", values.lots!, "--symbol", symbol, "--tag", tag, "--order-lots", values["order-lots"]!, "--side", values.side!]);
say(`protecting the left twin with the Guard (preset ${values.preset})`);
await run("protect.mts", ["--preset", values.preset!, "--tag", tag]);

const twins: { label: string; authority: string; pdaIndex: number; subaccountIndex: number }[] = JSON.parse(await readFile(join(ROOT, "rescuer", "data", "fork-twins.json"), "utf8"));
const health = new HawkeyeHealthSource(client, [symbol]);

// ------------------------------------------------------------------------------------------------ 4. rescuer
say("starting the rescuer (fork mode, events on http://127.0.0.1:8787/events)");
stopStaleRescuers(); // a rescuer left over from an interrupted run would hold :8787 and act on old twins
const rescues: any[] = [];
const rescuer: ChildProcess = spawn(process.execPath, [TSX_CLI, "src/cli.ts", "--mode", "fork", "--watchlist", join(ROOT, "rescuer", "data", "fork-watchlist.json"), "--preset", values.preset!], {
  cwd: join(ROOT, "rescuer"),
  env: { ...env, RESCUER_POLL_MS: "2000", LOG_LEVEL: "info" },
  stdio: ["ignore", "pipe", "pipe"],
});
const rescuerLog: string[] = [];
const failuresSeen = new Set<string>();
const rescuerFile = openSync(join(FORK_DIR, "demo-rescuer.log"), "w");
const keep = (l: string) => (rescuerLog.push(l), writeSync(rescuerFile, l + "\n"));
createInterface({ input: rescuer.stdout! }).on("line", (l) => {
  keep(l);
  let j: any;
  try {
    j = JSON.parse(l);
  } catch {
    return;
  }
  if (j.msg === "RESCUED") {
    rescues.push(j);
    console.log(`  ${c.grn}${c.b}🪂 PERPCHUTE DEPLOYED${c.r}${c.grn} protected: ${j.kind === "CancelRiskIncreasing" ? `cancelled risk-increasing ${j.symbol} orders (position untouched)` : `closed ${j.sizeLots} lots ${j.symbol}`}, score ${j.score}, ${j.tier}, bounty $${(Number(j.bountyAtoms) / 1e6).toFixed(2)}  tx ${String(j.sig).slice(0, 8)}…${c.r}`);
  } else if (j.msg === "rescue failed") {
    const k = j.guardError ?? String(j.err).slice(0, 60);
    if (!failuresSeen.has(k)) console.log(`  ${c.red}rescue failed: ${j.guardError ?? ""} ${String(j.err).slice(0, 160)}${c.r}`); // once per kind
    failuresSeen.add(k);
  } else if (j.msg === "rescue skipped" && /window cap/.test(j.reason) && !failuresSeen.has("window")) {
    failuresSeen.add("window");
    console.log(`  ${c.yel}rescuer: ${j.reason} (Guard policy max_total_bps: no more rescues in this window)${c.r}`);
  }
  else if (j.msg === "fatal") console.log(`  ${c.red}rescuer fatal: ${j.err}${c.r}`);
});
createInterface({ input: rescuer.stderr! }).on("line", keep);
let rescuerExited = false;
rescuer.on("exit", () => (rescuerExited = true));
function stopRescuer() {
  if (rescuerExited) return;
  if (process.platform === "win32" && rescuer.pid) spawnSync("taskkill", ["/F", "/T", "/PID", String(rescuer.pid)], { stdio: "ignore" });
  else rescuer.kill("SIGINT");
}
process.on("SIGINT", () => {
  stopRescuer();
  process.exit(130);
});
process.on("exit", stopRescuer); // also on a throw in steps 5–6 (spawnSync works inside exit handlers)
// A cold fork can take minutes to serve the rescuer's exchange snapshot (readyForkClient: ≤60 s per try, retries).
for (let i = 0; i < 600 && !rescuerExited && !rescuerLog.some((l) => l.includes("events server")); i++) {
  if (i === 20) console.log(`  ${c.dim}rescuer loading the exchange snapshot from the fork (a cold fork can take a minute or two)…${c.r}`);
  await sleep(500);
}
if (rescuerExited || !rescuerLog.some((l) => l.includes("events server"))) throw new Error(`rescuer did not start (rescuer/data/fork/demo-rescuer.log):\n${rescuerLog.slice(-10).join("\n")}`);
console.log(`  ${c.dim}rescuer up (pid ${rescuer.pid}, logs: rescuer/data/fork/demo-rescuer.log)${c.r}`);

// ------------------------------------------------------------------------------------------------ 5. crash, split screen
type Row = { tier: string; score: number; lots: bigint };
const fmt = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : Number.isNaN(x) ? "?" : "∞ (underwater)");
async function read(t: (typeof twins)[number]): Promise<Row> {
  const h = await health.read(t).catch((e) => (console.log(`  ${c.dim}read failed: ${(e as Error).message.slice(0, 100)}${c.r}`), null));
  return { tier: h?.tier ?? "?", score: h?.score ?? NaN, lots: h?.positions.find((p) => p.symbol === symbol)?.baseLots ?? 0n };
}
const cell = (label: string, r: Row) =>
  `${label} ${TIER_COLOR[r.tier] ?? ""}${r.tier.padEnd(12)}${c.r} ${fmt(r.score).replace(" (underwater)", "").padStart(5)}  ${String(r.lots).padStart(5)} lots`;
const timeline: { step: number; pct: number; ticks: string; protected: Row; unprotected: Row }[] = [];
async function row(n: number, pct: number, ticks: bigint) {
  const [p, u] = await Promise.all(twins.map(read));
  timeline.push({ step: n, pct, ticks: String(ticks), protected: p, unprotected: u });
  console.log(`${c.b}${String(n).padStart(2)}${c.r} ${(dir * pct).toFixed(1).padStart(5)}%  │ ${cell("🛡 PROTECTED  ", p)} │ ${cell("UNPROTECTED", u)}`);
  return { worst: Math.max(...[p, u].map((r) => (Number.isFinite(r.score) ? r.score : 99_999))) };
}
/** Don't move the book under a rescue in flight: the executor holds the keeper pause file while it sends (D-205). */
async function waitForRescue() {
  for (let i = 0; i < 40 && existsSync(PAUSE) && Date.now() - Number(readFileSync(PAUSE, "utf8") || 0) < 60_000; i++) await sleep(500);
}

await setMarks(rpc, client);
const start = await readMark(rpc, client, symbol);
console.log(`\n${c.b}${short ? "RALLY" : "CRASH"} ${symbol} until the unprotected twin is Liquidatable and the protected one de-risked (max ${short ? "+" : "−"}${drop}%): ${step}% steps, ${fine}% once a twin's score passes ${fineFrom}, every ${values.interval}s${c.r}  (mark ${usd(ticksToUsd(client, symbol, start))}; rescuer preset ${values.preset}: trigger at score ${PRESETS[values.preset as PresetName].triggerScore})`);
console.log(`${c.dim}score = maintenance margin / effective collateral × 1000; 1000 ≈ liquidatable${c.r}`);
let worst = (await row(0, 0, start)).worst;
let pct = 0;
const RANK: Record<string, number> = { Safe: 0, AtRisk: 1, Cancellable: 2, Liquidatable: 3, BackstopLiquidatable: 4, HighRisk: 5 };
const unprotectedDown = () => (RANK[timeline[timeline.length - 1]?.unprotected.tier] ?? 0) >= RANK.Liquidatable;
// A cancel can drop the protected score so far that the unprotected twin is liquidated before the protected one is back
// at the trigger: keep moving (≤ --drop) until a reduce-only has landed too, so every run shows cancel → reduce.
const reduced = () => rescues.some((r) => r.kind === "ReduceOnly");
for (let i = 1; pct < drop - 1e-9 && !(unprotectedDown() && reduced()); i++) {
  await sleep(intervalMs);
  await waitForRescue();
  if (unprotectedDown() && reduced()) break; // the reduce landed during this wait: don't move the price again
  pct = Math.min(drop, Math.round((pct + (worst >= fineFrom ? fine : step)) * 100) / 100); // the score ladder is steep near liquidation (D-205)
  const target = (start * BigInt(Math.round((100 + dir * pct) * 100))) / 10_000n;
  await movePrice(rpc, client, symbol, target, await readMark(rpc, client, symbol));
  worst = (await row(i, pct, target)).worst;
}
say(`${unprotectedDown() ? `unprotected twin is Liquidatable${reduced() ? ", protected twin de-risked" : ""}: ` : ""}holding the moved price (${short ? "+" : "−"}${pct}%) for ${values.settle}s so the rescuer can finish`);
for (let t = 0; t < Number(values.settle); t += 3) {
  await sleep(3000);
  await waitForRescue();
}
stopRescuer();
await setMarks(rpc, client); // the keeper may have been paused by a rescue: fresh marks for the final read
await row(timeline.length, pct, await readMark(rpc, client, symbol));

// ------------------------------------------------------------------------------------------------ 6. summary
const last = timeline[timeline.length - 1];
const bounty = rescues.reduce((s, r) => s + Number(r.bountyAtoms), 0);
console.log(`\n${c.b}RESULT after ${short ? "+" : "−"}${pct}%${c.r}`);
console.log(`  🛡 protected:   ${last.protected.tier}, score ${fmt(last.protected.score)}, ${last.protected.lots} lots left (${rescues.length} rescue(s), $${(bounty / 1e6).toFixed(2)} bounty from its escrow)`);
console.log(`  unprotected:   ${last.unprotected.tier}, score ${fmt(last.unprotected.score)}, ${last.unprotected.lots} lots (no liquidator bots run on the fork: on mainnet this account is liquidated)`);
const out = { at: Date.now(), tag, symbol, side: values.side, drop: pct, maxDrop: drop, step, fine, fineFrom, preset: values.preset, startTicks: String(start), rescues: rescues.map((r) => ({ sig: r.sig, sizeLots: r.sizeLots, score: r.score, tier: r.tier, bountyAtoms: r.bountyAtoms })), timeline };
await writeFile(join(ROOT, "rescuer", "data", "demo-last.json"), JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
console.log(`  ${c.dim}timeline + tx signatures: rescuer/data/demo-last.json; rescue events: rescuer/data/events.jsonl${c.r}`);
if (!values["keep-crash"] && !values["stop-fork"]) {
  await movePrice(rpc, client, symbol, start, await readMark(rpc, client, symbol));
  console.log(`  ${c.dim}price restored to ${usd(ticksToUsd(client, symbol, start))} for the next run (--keep-crash to leave it crashed)${c.r}`);
}
if (values["stop-fork"]) {
  stopFork();
  say("fork stopped");
} else say(`fork still up on ${RPC} (the next pnpm demo reuses it; --fresh restarts it, --stop-fork stops it)`);
process.exit(0);
