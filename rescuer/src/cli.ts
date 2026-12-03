#!/usr/bin/env node
/**
 * ripcord-rescuer --mode fork|shadow|replay [--once] [--watchlist path] [--port 8787]
 *
 * M1: watcher → planner → log, plus the events server (SSE /events, /stats, /health).
 * Executor (fork, M4) and shadow simulate/events (M2) plug into `onResult`.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import pino from "pino";
import { createPhoenixClient } from "@ellipsis-labs/rise";
import { PRESETS } from "@ripcord/shared";
import { loadConfig, redactUrl, type Config } from "./config";
import { assertNoSigner, installSendGuard } from "./shadow/guard";
import { HawkeyeHealthSource, RestHealthSource, type HealthSource } from "./phoenix/health";
import { GuardRegistry, WatchlistRegistry, type Registry } from "./registry";
import { FillsDiscoveryRegistry } from "./registry/fills";
import { EventStore } from "./events/store";
import { createEventServer } from "./events/server";
import { runLoop, tick, type WatcherDeps } from "./watcher";
import { ShadowRescuer, TopNRegistry } from "./shadow";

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
    "no-server": { type: "boolean", default: false },
  },
});

const overrides: Record<string, string> = {};
if (values.mode) overrides.MODE = values.mode;
if (values.watchlist) overrides.RESCUER_WATCHLIST = values.watchlist;
if (values.port) overrides.RESCUER_PORT = values.port;
if (values.top) overrides.RESCUER_SHADOW_TOP_N = values.top;
if (values.trigger) overrides.RESCUER_SHADOW_TRIGGER = values.trigger;
const cfg = loadConfig(process.env, overrides);
const log = pino({ level: cfg.logLevel, base: { mode: cfg.mode } });

// Shadow safety first, before any client exists.
if (cfg.mode === "shadow") {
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
  if (cfg.mode === "replay") {
    // INTEGRATION: replay mode feeds Risk API /replay/events through planner + executor (M7).
    log.warn("replay mode is not implemented yet (M7)");
    return;
  }
  log.info({ rpc: redactUrl(cfg.rpcUrl), riskApi: cfg.riskApiUrl ?? "local fallback", preset: cfg.preset }, "starting rescuer");

  const client = createPhoenixClient({ rpcUrl: cfg.rpcUrl, ws: false });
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
      const h = { trader: `${health.trader.authority.slice(0, 8)}…/${health.trader.subaccountIndex}`, tier: health.tier, score: Number.isFinite(health.score) ? Math.round(health.score) : "underwater", ecUsd: health.effectiveCollateralUsd.toFixed(2), positions: health.positions.map((p) => `${p.symbol}:${p.baseLots}`) };
      if (plan?.needed) log.warn({ ...h, plan: { source: plan.source, steps: plan.steps, expectedScoreAfter: plan.expectedScoreAfter, reason: plan.reason } }, "would rescue");
      else log.debug(h, "healthy");
      if (shadow) {
        const { event, sim } = await shadow.onResult({ health, plan });
        if (event) log.warn({ trader: h.trader, symbol: event.symbol, sizeLots: event.sizeLots, score: `${event.preScore} → ${event.postScore}`, tier: `${event.preTier} → ${event.postTier}`, cu: sim?.unitsConsumed }, "shadow: simulated rescue");
        else if (sim && !sim.ok) log.warn({ trader: h.trader, err: sim.error }, "shadow: simulation failed");
      }
      // INTEGRATION: fork → executor.rescue(plan) (M4).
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

main().catch((e) => {
  log.error({ err: (e as Error).message }, "fatal");
  process.exit(1);
});
