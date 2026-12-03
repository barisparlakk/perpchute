import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRESETS, type RescueEvent } from "@ripcord/shared";
import planFixture from "@ripcord/shared/fixtures/rescue-plan.json";
import eventsFixture from "@ripcord/shared/fixtures/rescue-events.json";
import { loadConfig, redactUrl } from "../src/config";
import { computeScore, toRiskTier, type TraderHealth } from "../src/phoenix/health";
import { localPlan, planRescue, SCORE_CAP } from "../src/planner";
import { EventStore } from "../src/events/store";
import { createEventServer } from "../src/events/server";
import { FORBIDDEN_RPC_METHODS, ShadowSendBlocked, assertNoSigner, installSendGuard } from "../src/shadow/guard";
import { tick } from "../src/watcher";
import { StaticRegistry } from "../src/registry";

const trader = { authority: "92dpVUxNxu4qwhVMAji3nLuSKkerJ6cHRhr6BCADFpfQ", pdaIndex: 0, subaccountIndex: 1 };
const health = (score: number, lots = 1500n): TraderHealth => ({
  trader,
  ts: 0,
  tier: score >= 1000 ? "Liquidatable" : score >= 500 ? "AtRisk" : "Safe",
  score,
  effectiveCollateralUsd: 100,
  maintenanceMarginUsd: score / 10,
  positions: [{ symbol: "SOL", baseLots: lots }],
  source: "rest",
});

test("config: shadow defaults to public mainnet, fork refuses a remote RPC", () => {
  const shadow = loadConfig({} as NodeJS.ProcessEnv);
  assert.equal(shadow.mode, "shadow");
  assert.equal(shadow.port, 8787);
  assert.match(shadow.rpcUrl, /mainnet-beta/);
  assert.equal(loadConfig({ MODE: "fork" } as any).rpcUrl, "http://127.0.0.1:8899");
  assert.throws(() => loadConfig({ MODE: "fork", RPC_URL_FORK: "https://mainnet.helius-rpc.com/?api-key=x" } as any), /local RPC/);
  assert.throws(() => loadConfig({ MODE: "nope" } as any), /invalid rescuer config/);
});

test("config: redactUrl hides keys in remote URLs", () => {
  assert.equal(redactUrl("https://mainnet.helius-rpc.com/?api-key=SECRET"), "https://mainnet.helius-rpc.com/…");
  assert.ok(!redactUrl("https://x.io/v1/SECRET").includes("SECRET"));
});

test("health: tier labels from Hawkeye, REST and shared all map to RiskTier", () => {
  assert.equal(toRiskTier("at_risk"), "AtRisk");
  assert.equal(toRiskTier("atRisk"), "AtRisk");
  assert.equal(toRiskTier("backstop_liquidatable"), "BackstopLiquidatable");
  assert.equal(toRiskTier("highRisk"), "HighRisk");
  assert.throws(() => toRiskTier("weird"));
  assert.equal(computeScore(19.65, 99.5).toFixed(1), "197.5"); // fork seed numbers (D-004)
  assert.equal(computeScore(10, 0), Infinity);
});

test("planner: healthy account → not needed", () => {
  const p = localPlan(health(455), PRESETS.balanced);
  assert.equal(p.needed, false);
  assert.equal(p.steps.length, 0);
});

test("planner: minimal 5%-grid reduce that reaches target, within max step", () => {
  const p = localPlan(health(864.7), PRESETS.balanced); // target 600 → need ≥ 30.6% → capped at 25%
  assert.equal(p.needed, true);
  assert.equal(p.steps[0].kind, "ReduceOnly");
  assert.equal(p.steps[0].sizeLots, "375"); // 25% of 1500
  assert.equal(p.steps[0].reduceFraction, 0.25);
  assert.match(p.reason, /capped/);
  const small = localPlan(health(820), PRESETS.balanced); // need 26.8%… balanced max 25 → capped
  assert.ok(Number(small.steps[0].sizeLots) <= 375);
  const cons = localPlan(health(720), PRESETS.conservative); // target 500 → 30.6% → capped at 20%
  assert.equal(cons.steps[0].reduceFraction, 0.2);
  const agg = localPlan(health(910), PRESETS.aggressive); // target 750 → 17.6% → 20%
  assert.equal(agg.steps[0].reduceFraction, 0.2);
  assert.equal(agg.expectedScoreAfter, 728);
});

test("planner: short positions and underwater accounts serialize cleanly", () => {
  const p = localPlan(health(Infinity, -40n), PRESETS.balanced);
  assert.equal(p.needed, true);
  assert.equal(p.preScore, SCORE_CAP);
  assert.equal(p.steps[0].sizeLots, "10");
  assert.match(p.reason, /short/);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(p)));
});

test("planner: uses Risk API when it answers, falls back when it does not", async () => {
  const srv = createServer((req, res) => {
    if (req.url === "/plan" && req.method === "POST") res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(planFixture));
    else res.writeHead(500).end();
  });
  await new Promise<void>((r) => srv.listen(0, r));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const remote = await planRescue(health(862), PRESETS.balanced, { riskApiUrl: url });
    assert.equal(remote.source, "risk-api");
    assert.equal(remote.steps.length, 2);
    const reasons: string[] = [];
    const down = await planRescue(health(862), PRESETS.balanced, { riskApiUrl: "http://127.0.0.1:9", timeoutMs: 500, onFallback: (r) => reasons.push(r) });
    assert.equal(down.source, "local");
    assert.equal(reasons.length, 1);
    const bad = await planRescue(health(862), PRESETS.balanced, { riskApiUrl: url, fetchImpl: async () => new Response(JSON.stringify({ nope: 1 })) });
    assert.equal(bad.source, "local");
  } finally {
    srv.close();
  }
});

test("watcher: plans only when the trigger is crossed; errors don't stop the pass", async () => {
  const other = { ...trader, subaccountIndex: 2 };
  const broken = { ...trader, subaccountIndex: 3 };
  const scores: Record<number, number> = { 1: 455, 2: 864 };
  const errors: string[] = [];
  const out = await tick({
    registry: new StaticRegistry([trader, other, broken, trader]),
    source: {
      read: async (t) => {
        if (t.subaccountIndex === 3) throw new Error("boom");
        return { ...health(scores[t.subaccountIndex]), trader: t };
      },
    },
    policy: PRESETS.balanced,
    riskApiUrl: null,
    onResult: () => {},
    onError: (_t, e) => errors.push(e.message),
  });
  assert.equal(out.length, 2); // duplicate trader de-duplicated, broken one skipped
  assert.equal(out[0].plan, null);
  assert.equal(out[1].plan?.needed, true);
  assert.deepEqual(errors, ["boom"]);
});

test("events: store persists jsonl, reloads, computes fork-only stats", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ripcord-ev-"));
  const path = join(dir, "events.jsonl");
  const s = new EventStore(path);
  for (const e of eventsFixture as RescueEvent[]) await s.append(e);
  const lines = (await readFile(path, "utf8")).trim().split("\n");
  assert.equal(lines.length, 2);
  const s2 = new EventStore(path);
  assert.equal(await s2.load(), 2);
  assert.deepEqual(s2.stats(), [{ rescuer: "Resc1111111111111111111111111111111111111111", rescues: 1, bountiesUsdcAtoms: "217750", lastRescueTs: 1765011602100 }]);
});

test("events server: /events SSE replays + streams, JSON mode, /stats, /health, 404", async () => {
  const store = new EventStore(null);
  await store.append((eventsFixture as RescueEvent[])[0]);
  const srv = createEventServer(store, { mode: "fork", startedAt: 1, lastTickAt: () => 2, watched: () => 3 });
  await new Promise<void>((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true, mode: "fork", startedAt: 1, lastTickAt: 2, watched: 3 });
    assert.equal(((await (await fetch(`${base}/events?format=json`)).json()) as unknown[]).length, 1);
    assert.equal(((await (await fetch(`${base}/stats`)).json()) as unknown[]).length, 1);
    assert.equal((await fetch(`${base}/nope`)).status, 404);

    const ac = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ac.signal });
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    const reader = res.body!.getReader();
    let text = "";
    const live = { ...(eventsFixture as RescueEvent[])[1], id: "evt_live" };
    setTimeout(() => void store.append(live), 50);
    while (!text.includes("evt_live")) text += new TextDecoder().decode((await reader.read()).value);
    assert.match(text, /id: evt_01\ndata: \{/);
    assert.match(text, /id: evt_live/);
    ac.abort();
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test("shadow guard: refuses signers; fetch can never carry sendTransaction (incl. batches)", async () => {
  assert.throws(() => assertNoSigner({ RESCUER_KEYPAIR_PATH: "x" } as any), /refuses/);
  assert.doesNotThrow(() => assertNoSigner({} as any));
  installSendGuard();
  for (const method of FORBIDDEN_RPC_METHODS) {
    await assert.rejects(
      fetch("http://127.0.0.1:9", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }) }),
      ShadowSendBlocked
    );
  }
  await assert.rejects(
    fetch("http://127.0.0.1:9", { method: "POST", body: JSON.stringify([{ method: "getSlot" }, { method: "sendTransaction" }]) }),
    ShadowSendBlocked
  );
  await assert.rejects(fetch(new Request("http://127.0.0.1:9", { method: "POST", body: '{"method":"sendTransaction"}' })), ShadowSendBlocked);
  // allowed methods pass the guard (and then fail only because nothing listens on :9)
  await assert.rejects(fetch("http://127.0.0.1:9", { method: "POST", body: JSON.stringify({ method: "simulateTransaction" }) }), (e: Error) => !(e instanceof ShadowSendBlocked));
});
