#!/usr/bin/env node
/**
 * ripcord-rescuer --mode fork|shadow|replay [--once] [--watchlist path] [--port 8787] [--preset balanced]
 *   replay: [--replay-file risk/data/replay/<preset>.json] [--speed 600] [--seed 42]   (D-210; no chain, no keys)
 *
 * M1: watcher → planner → log, plus the events server (SSE /events, /stats, /health).
 * Fork mode sends Guard `rescue` txs through the executor (M4); shadow mode only simulates (M2).
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import pino from "pino";
import { createPhoenixClient } from "@ellipsis-labs/rise";
import { PRESETS } from "@ripcord/shared";
import { loadConfig, redactUrl, type Config } from "./config";
import { assertNoSigner, installSendGuard } from "./shadow/guard";
import { HawkeyeHealthSource, RestHealthSource, riskIncreasing, type HealthSource } from "./phoenix/health";
import { GuardRegistry, WatchlistRegistry, type Registry } from "./registry";
import { FillsDiscoveryRegistry } from "./registry/fills";
import { EventStore } from "./events/store";
import { createEventServer } from "./events/server";
import { runLoop, tick, type WatcherDeps } from "./watcher";
import { ShadowRescuer, TopNRegistry } from "./shadow";
import { ForkExecutor } from "./executor";
import { TelegramNotifier } from "./notifier/telegram";
import { USDC_MINT, loadOrCreateWallet, localRpc, readyForkClient } from "./fork/index";
import { runReplay, type ReplayReport } from "./replay/index";
import { planText } from "./planner";
import { loadTicks } from "./replay/load";

// Load the repo-root .env if present (values never logged).
for (const p of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../.env")]) {
  if (existsSync(p)) {
    process.loadEnvFile(p);
    break;
  }
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"), // pnpm forwards a literal "--"
  options: {
    mode: { type: "string" },
    once: { type: "boolean", default: false },
    watchlist: { type: "string" },
    port: { type: "string" },
    top: { type: "string" },
    trigger: { type: "string" },
    preset: { type: "string" },
    "no-server": { type: "boolean", default: false },
    "replay-file": { type: "string" },
    speed: { type: "string" }, // replay: historical ms per real ms (0 = no waits)
    seed: { type: "string" },
  },
});

const overrides: Record<string, string> = {};
if (values.mode) overrides.MODE = values.mode;
if (values.watchlist) overrides.RESCUER_WATCHLIST = values.watchlist;
if (values.port) overrides.RESCUER_PORT = values.port;
if (values.top) overrides.RESCUER_SHADOW_TOP_N = values.top;
if (values.trigger) overrides.RESCUER_SHADOW_TRIGGER = values.trigger;
if (values.preset) overrides.RESCUER_PRESET = values.preset;
const cfg = loadConfig(process.env, overrides);
const log = pino({ level: cfg.logLevel, base: { mode: cfg.mode } });

// Shadow safety first, before any client exists. Replay never signs either: same guards.
if (cfg.mode === "shadow" || cfg.mode === "replay") {
  assertNoSigner();
  installSendGuard();
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(cfg.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message ?? "rpc error"}`);
  return body.result as T;
}

function buildRegistry(c: Config, source: HealthSource): Registry {
  const watchlist = c.watchlistPath ? new WatchlistRegistry(c.watchlistPath) : null;
  if (c.mode === "fork") {
    if (!watchlist) throw new Error("fork mode needs --watchlist until the Guard registry is wired (INTEGRATION)");
    return new GuardRegistry(watchlist);
  }
  if (watchlist) return watchlist;
  const discovery = new FillsDiscoveryRegistry({ phoenixApiUrl: c.phoenixApiUrl, rpc: rpcCall, ignore: ["H9xURRqqPLc7QNaRZPC4onpKbUdpXexEPcxkCQxFsYr7"] });
  return new TopNRegistry(discovery, source, c.shadowTopN);
}

async function main() {
  if (cfg.mode === "replay") return replay();
  log.info({ rpc: redactUrl(cfg.rpcUrl), riskApi: cfg.riskApiUrl ?? "local fallback", preset: cfg.preset }, "starting rescuer");

  // Fork: Surfpool can fail the first snapshot load, which would leave the client rejected for good (D-208).
  const client = cfg.mode === "fork" ? await readyForkClient(cfg.rpcUrl, { log: (m) => log.warn(m) }) : createPhoenixClient({ rpcUrl: cfg.rpcUrl, ws: false });
  const source: HealthSource = cfg.mode === "fork" ? new HawkeyeHealthSource(client, cfg.forkSymbols) : new RestHealthSource(client);
  const registry = buildRegistry(cfg, source);
  const preset = PRESETS[cfg.preset];
  const policy = cfg.mode === "shadow" && cfg.shadowTrigger ? { ...preset, triggerScore: cfg.shadowTrigger, targetScore: Math.min(preset.targetScore, Math.floor(cfg.shadowTrigger * 0.75)) } : preset;
  if (policy !== preset) log.warn({ trigger: policy.triggerScore, target: policy.targetScore }, "shadow DEMO trigger override (not the preset)");
  const store = new EventStore(resolve(cfg.eventsPath));
  log.info({ loaded: await store.load() }, "events loaded");

  const shadow =
    cfg.mode === "shadow"
      ? new ShadowRescuer({ client, rpc: rpcCall, source, policy, riskApiUrl: cfg.riskApiUrl, emit: (e) => store.append(e) })
      : null;

  // Fork only: a fork test key from .keys/ signs rescues; localRpc() refuses any non-local RPC.
  const executor =
    cfg.mode === "fork"
      ? new ForkExecutor({
          rpc: localRpc(cfg.rpcUrl),
          client,
          rescuer: await loadOrCreateWallet(resolve(import.meta.dirname, "..", "..", ".keys", "fork-rescuer.json")),
          usdcMint: USDC_MINT as any,
          keeperPauseFile: resolve(import.meta.dirname, "..", "data", "fork", "keeper.pause"),
          log: (msg, extra) => log.info(extra ?? {}, msg),
        })
      : null;

  const tg = cfg.telegram
    ? new TelegramNotifier({ ...cfg.telegram, subsPath: resolve(cfg.telegram.subsPath), log: (msg, extra) => log.warn(extra ?? {}, msg) })
    : null;
  if (cfg.telegramTokenIgnored) log.warn("TELEGRAM_BOT_TOKEN is set but is not a bot token: telegram notifier off");
  if (tg) log.info({ subscriptions: await tg.load(), broadcast: Boolean(cfg.telegram?.broadcastChatId) }, "telegram notifier on");

  let lastTickAt: number | null = null;
  let watched = 0;
  const server = values["no-server"] ? null : createEventServer(store, { mode: cfg.mode, startedAt: Date.now(), lastTickAt: () => lastTickAt, watched: () => watched, shadow: shadow ? (t) => shadow.explain(t) : undefined });
  server?.listen(cfg.port, () => log.info({ port: cfg.port }, "events server: GET /events (SSE), /stats, /health"));

  let fallbackLogged = false;
  const deps: WatcherDeps = {
    registry,
    source,
    policy,
    riskApiUrl: cfg.riskApiUrl,
    minGapMs: cfg.mode === "shadow" ? 250 : 0,
    onResult: async ({ health, plan }) => {
      const h = { trader: `${health.trader.authority.slice(0, 8)}…/${health.trader.subaccountIndex}`, tier: health.tier, score: Number.isFinite(health.score) ? Math.round(health.score) : "underwater", ecUsd: health.effectiveCollateralUsd.toFixed(2), positions: health.positions.map((p) => `${p.symbol}:${p.baseLots}`), ...(health.restingOrders ? { orders: health.restingOrders.length, riskIncreasingOrders: health.positions.reduce((n, p) => n + riskIncreasing(health.restingOrders, p).length, 0) } : {}) };
      if (plan?.needed) log.warn({ ...h, plan: { source: plan.source, steps: plan.steps, expectedScoreAfter: plan.expectedScoreAfter, reason: plan.reason } }, "would rescue");
      else log.debug(h, "healthy");
      // Shadow watches strangers' mainnet accounts: warn only their own subscribers, never the broadcast chat.
      // The plan line follows what will actually be tried first (fork: the executor's cancel probe).
      const planLine = plan?.needed ? planText(plan, executor ? await executor.preview(health, plan) : plan.steps) : null;
      await tg?.atRisk({ authority: health.trader.authority, subaccountIndex: health.trader.subaccountIndex, tier: health.tier, score: health.score, positions: h.positions, planReason: planLine, shadow: cfg.mode === "shadow" }, { broadcast: cfg.mode !== "shadow" });
      if (shadow) {
        const { event, sim } = await shadow.onResult({ health, plan });
        if (event) await tg?.rescued(event);
        if (event) log.warn({ trader: h.trader, symbol: event.symbol, sizeLots: event.sizeLots, score: `${event.preScore} → ${event.postScore}`, tier: `${event.preTier} → ${event.postTier}`, cu: sim?.unitsConsumed }, "shadow: simulated rescue");
        else if (sim && !sim.ok) log.warn({ trader: h.trader, err: sim.error }, "shadow: simulation failed");
      }
      if (executor && plan?.needed) {
        const out = await executor.rescue(health, plan);
        if (out.status === "rescued") {
          await store.append(out.event);
          await tg?.rescued(out.event);
          log.warn({ trader: h.trader, kind: out.event.kind, symbol: out.event.symbol, sizeLots: out.event.sizeLots, score: `${out.event.preScore} → ${out.event.postScore}`, tier: `${out.event.preTier} → ${out.event.postTier}`, bountyAtoms: out.event.bountyUsdcAtoms, sig: out.signature }, "RESCUED");
        } else if (out.status === "failed") log.error({ trader: h.trader, guardError: out.guardError, err: out.reason.slice(0, 400) }, "rescue failed");
        else log.info({ trader: h.trader, reason: out.reason }, "rescue skipped");
      }
    },
    onError: (t, e) => log.warn({ trader: t?.authority, err: e.message }, "watch error"),
    onFallback: (reason) => {
      if (!fallbackLogged) log.info({ reason }, "planner: using local fallback");
      fallbackLogged = true;
    },
  };

  if (values.once) {
    const r = await tick(deps);
    log.info({ watched: r.length, atRisk: r.filter((x) => x.plan?.needed).length }, "single pass done");
    server?.close();
    return;
  }
  const ac = new AbortController();
  process.on("SIGINT", () => ac.abort());
  process.on("SIGTERM", () => ac.abort());
  void tg?.runPolling(ac.signal); // /start <authority> subscriptions
  await runLoop({
    ...deps,
    intervalMs: cfg.pollMs,
    signal: ac.signal,
    onTick: (n) => {
      lastTickAt = Date.now();
      watched = n;
    },
  });
  server?.close();
}

/** Replay (M7, D-210): C's replayed liquidations → Guard gates → competing bots → events/SSE/leaderboard. */
async function replay() {
  const policy = PRESETS[cfg.preset];
  const speed = values.speed !== undefined ? Number(values.speed) : values.once ? 0 : 600;
  const { ticks, source, note } = await loadTicks({ file: values["replay-file"], riskApiUrl: cfg.riskApiUrl, phoenixApiUrl: cfg.phoenixApiUrl, preset: cfg.preset, policy, log: (m) => log.warn(m) });
  log.info({ source, input: note, ticks: ticks.length, preset: cfg.preset, speed }, "replay: starting");
  // Own log file, truncated per run: replay events never mix with fork events.
  // Fixed replay-only path (never RESCUER_EVENTS_PATH): the rm below must not be able to touch fork/shadow history.
  const eventsPath = resolve("data/replay-events.jsonl");
  if (eventsPath === resolve(cfg.eventsPath)) throw new Error("replay events path equals the fork/shadow events path; refusing to truncate it");
  await import("node:fs/promises").then((f) => f.rm(eventsPath, { force: true }));
  const store = new EventStore(eventsPath, 200_000); // all of C's ~2.8k episodes × steps stay in memory, so /stats is complete
  let report: ReplayReport | null = null;
  let lastTickAt: number | null = null;
  let emitted = 0;
  const server = values["no-server"] ? null : createEventServer(store, { mode: "replay", startedAt: Date.now(), lastTickAt: () => lastTickAt, watched: () => ticks.length, replay: () => ({ source, input: note, preset: cfg.preset, emitted, report }) });
  server?.listen(cfg.port, () => log.info({ port: cfg.port }, "events server: GET /events (SSE), /stats (bot leaderboard), /health"));
  report = await runReplay({
    ticks, policy, source, speed, seed: values.seed ? Number(values.seed) : 42,
    emit: async (e) => { lastTickAt = Date.now(); emitted++; await store.append(e); },
  });
  log.info({ ...report, leaderboard: undefined }, "replay: done");
  for (const b of report.leaderboard) log.info(b, "replay: leaderboard");
  if (values.once) server?.close();
  else log.info("replay finished; events server stays up (Ctrl-C to stop)");
}

main().catch((e) => {
  log.error({ err: (e as Error).message }, "fatal");
  process.exit(1);
});
