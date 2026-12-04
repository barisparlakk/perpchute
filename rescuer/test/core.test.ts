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
  assert.equal(computeScore(19.65, 99.5).toFixed(1), "197.5"); // fork seed numbers (D-202)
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
  assert.equal(lines.length, 4);
  const s2 = new EventStore(path);
  assert.equal(await s2.load(), 4);
  // fork: the reduce + the cancel (D-212 fixture); shadow is never counted; replay bots only in replay stats.
  assert.deepEqual(s2.stats(), [{ rescuer: "Resc1111111111111111111111111111111111111111", rescues: 2, bountiesUsdcAtoms: "267750", lastRescueTs: 1765011602100 }]);
  assert.deepEqual(s2.stats("replay"), [{ rescuer: "replay:steady", rescues: 1, bountiesUsdcAtoms: "180249", lastRescueTs: 1763990060000 }]);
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

// ---------------------------------------------------------------- M2 shadow
import { ShadowRescuer, TopNRegistry, shadowEvent } from "../src/shadow";
import type { ShadowSimulation } from "../src/shadow/simulate";

const fakeSim = (ok = true): ShadowSimulation => ({
  ok,
  error: ok ? null : "simulation failed: MarginInsufficient",
  pre: { tier: "AtRisk", score: 864.7, effectiveCollateralUsd: 20.9, maintenanceMarginUsd: 18.08 },
  post: ok ? { tier: "Safe", score: Infinity, effectiveCollateralUsd: 20.9, maintenanceMarginUsd: 13.56 } : null,
  unitsConsumed: 61000,
  symbol: "SOL",
  sizeLots: "375",
  side: "sell",
});

test("shadow: event matches the RescueEvent contract (no rescuer, no signature, no bounty)", () => {
  const e = shadowEvent(health(864.7), fakeSim(), 123);
  assert.equal(e.mode, "shadow");
  assert.equal(e.protection, null);
  assert.equal(e.rescuer, null);
  assert.equal(e.signature, null);
  assert.equal(e.slot, null);
  assert.equal(e.bountyUsdcAtoms, "0");
  assert.equal(e.preTier, "AtRisk");
  assert.equal(e.postScore, SCORE_CAP); // Infinity never reaches the wire
  assert.deepEqual(Object.keys(e).sort(), Object.keys((eventsFixture as RescueEvent[])[1]).sort());
});

test("shadow: simulates the plan's reduce step, emits once per cooldown, skips failed sims", async () => {
  const emitted: RescueEvent[] = [];
  const calls: unknown[][] = [];
  const mk = (ok: boolean) =>
    new ShadowRescuer({
      client: {} as any,
      rpc: (async () => ({})) as any,
      source: { read: async () => null },
      policy: PRESETS.balanced,
      riskApiUrl: null,
      emit: async (e) => void emitted.push(e),
      simulate: (async (...args: unknown[]) => (calls.push(args), fakeSim(ok))) as any,
    });
  const r = { health: health(864.7), plan: { ...localPlan(health(864.7), PRESETS.balanced), source: "local" as const } };
  const s = mk(true);
  assert.ok((await s.onResult(r)).event);
  assert.equal((await s.onResult(r)).event, null); // cooldown
  assert.equal(calls.length, 1);
  assert.equal((calls[0][4] as bigint) > 0n, true); // position lots passed through (long → sell)
  assert.equal(calls[0][5], 375n);
  assert.equal((await s.onResult({ health: health(455), plan: null })).event, null); // nothing to do
  const bad = mk(false);
  const out = await bad.onResult(r);
  assert.equal(out.event, null);
  assert.match(out.sim!.error!, /MarginInsufficient/);
  assert.equal(emitted.length, 1);
});

test("shadow: explain() simulates a hypothetical max-step reduce when below trigger", async () => {
  const s = new ShadowRescuer({
    client: {} as any,
    rpc: (async () => ({})) as any,
    source: { read: async () => health(455) },
    policy: PRESETS.balanced,
    riskApiUrl: null,
    emit: async () => {},
    simulate: (async (_c: unknown, _r: unknown, _t: unknown, _sym: unknown, _pos: unknown, size: bigint) => ({ ...fakeSim(), sizeLots: size.toString() })) as any,
  });
  const out = await s.explain(trader);
  assert.equal(out.plan?.needed, false);
  assert.equal(out.simulation?.hypothetical, true);
  assert.equal(out.simulation?.sizeLots, "375"); // balanced maxStep 25% of 1500
});

test("shadow: top-N ranks by score and skips unreadable / flat traders", async () => {
  const ts = [0, 1, 2, 3, 4].map((i) => ({ ...trader, subaccountIndex: i }));
  const scores = [100, 900, 450, -1, 700];
  const reg = new TopNRegistry(
    new StaticRegistry(ts),
    {
      read: async (t) => {
        if (t.subaccountIndex === 3) throw new Error("rate limited");
        return { ...health(scores[t.subaccountIndex]), trader: t, positions: t.subaccountIndex === 0 ? [] : health(1).positions };
      },
    },
    2,
    60_000,
    0
  );
  assert.deepEqual((await reg.list()).map((t) => t.subaccountIndex), [1, 4]);
});

test("events server: /shadow/{authority} validates input, serializes bigint, 404 outside shadow", async () => {
  const store = new EventStore(null);
  let n = 0;
  const srv = createEventServer(store, {
    mode: "shadow",
    startedAt: 1,
    lastTickAt: () => null,
    watched: () => 0,
    shadow: async (t) => (n++, { health: { ...health(864.7), trader: t }, plan: null, simulation: null }),
  });
  const off = createEventServer(store, { mode: "fork", startedAt: 1, lastTickAt: () => null, watched: () => 0 });
  await Promise.all([new Promise<void>((r) => srv.listen(0, r)), new Promise<void>((r) => off.listen(0, r))]);
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const res = await fetch(`${base}/shadow/${trader.authority}?sub=1`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.health.positions[0].baseLots, "1500");
    assert.equal(body.health.trader.subaccountIndex, 1);
    await fetch(`${base}/shadow/${trader.authority}?sub=1`);
    assert.equal(n, 1); // cached
    assert.equal((await fetch(`${base}/shadow/not-a-key`)).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${(off.address() as AddressInfo).port}/shadow/${trader.authority}`)).status, 404);
  } finally {
    srv.close();
    off.close();
  }
});

test("planner (D-213): cancel first only for same-side, non-reduce-only resting orders (REST source)", () => {
  const h = health(864.7); // long 1500 SOL
  const o = (side: "bid" | "ask", reduceOnly = false, symbol = "SOL") => ({ symbol, side, lots: 100n, reduceOnly });
  assert.equal(localPlan({ ...h, restingOrders: undefined }, PRESETS.balanced).steps.length, 1, "orders unknown (Hawkeye): reduce only");
  assert.equal(localPlan({ ...h, restingOrders: [o("ask"), o("bid", true), o("bid", false, "BTC")] }, PRESETS.balanced).steps.length, 1, "opposite side / reduce-only / other market: nothing to cancel");
  const p = localPlan({ ...h, restingOrders: [o("bid"), o("bid")] }, PRESETS.balanced);
  assert.deepEqual(p.steps.map((s) => s.kind), ["CancelRiskIncreasing", "ReduceOnly"]);
  assert.equal(p.steps[0].sizeLots, "0");
  assert.match(p.reason, /^cancel 2 risk-increasing order\(s\) on SOL, then if still at risk: /);
  const short = { ...h, positions: [{ symbol: "SOL", baseLots: -1500n }], restingOrders: [o("ask")] };
  assert.equal(localPlan(short, PRESETS.balanced).steps[0].kind, "CancelRiskIncreasing", "short → asks are risk-increasing");
  assert.equal(localPlan({ ...h, score: 100, restingOrders: [o("bid")] }, PRESETS.balanced).needed, false);
});

test("planner (D-213): no plan when max_step rounds the position to 0 lots (the Guard could not execute it)", () => {
  const tiny = { ...health(864.7), positions: [{ symbol: "SHAZ", baseLots: -1n }] };
  const p = localPlan(tiny, PRESETS.balanced); // 25% of 1 lot = 0
  assert.equal(p.needed, false);
  assert.match(p.reason, /too small for one max-step rescue/);
  assert.equal(localPlan({ ...tiny, positions: [{ symbol: "SHAZ", baseLots: -4n }] }, PRESETS.balanced).steps[0].sizeLots, "1");
});

test("REST health (D-213): resting orders parsed from Rise TraderStateSubaccountSnapshot.orders", async () => {
  const { RestHealthSource } = await import("../src/phoenix/health");
  const row = (side: string, lots: string, extra: Record<string, unknown> = {}) => ({ orderSequenceNumber: "1", side, orderType: "limit", priceTicks: "1", priceUsd: "1", sizeRemainingLots: lots, initialSizeLots: lots, reduceOnly: false, status: "open", ...extra });
  const snap = { snapshot: { subaccounts: [{ subaccountIndex: 0, sequence: 1, collateral: "0", positions: [{ symbol: "SOL", basePositionLots: "1500" }], splines: [], triggers: [],
    margin: { effectiveCollateral: { ui: "100" }, maintenanceMargin: { ui: "80" }, riskTier: "cancellable" },
    orders: [{ symbol: "SOL", orders: [row("bid", "500"), row("ask", "200"), row("bid", "50", { reduceOnly: true }), row("bid", "70", { isStopLoss: true })] }] }] } };
  const client: any = { api: { traders: () => ({ getTraderStateSnapshot: async () => snap }) } };
  const h = (await new RestHealthSource(client).read({ authority: "x", pdaIndex: 0, subaccountIndex: 0 }))!;
  assert.deepEqual(h.restingOrders, [
    { symbol: "SOL", side: "bid", lots: 500n, reduceOnly: false },
    { symbol: "SOL", side: "ask", lots: 200n, reduceOnly: false },
    { symbol: "SOL", side: "bid", lots: 50n, reduceOnly: true },
  ]);
  const p = localPlan(h, PRESETS.balanced);
  assert.deepEqual(p.steps.map((s) => s.kind), ["CancelRiskIncreasing", "ReduceOnly"]);
  assert.match(p.reason, /^cancel 1 risk-increasing order/);
});

test("planText: the plan line follows the steps actually tried (cancel first → says so; none → planner reason)", async () => {
  const { planText } = await import("../src/planner");
  const { stepsToTry } = await import("../src/executor/index");
  const h = health(755); // long 1500 SOL, conservative: close 20%
  const plain = localPlan(h, PRESETS.conservative);
  assert.equal(planText(plain), plain.reason, "no cancel anywhere: unchanged text");
  assert.match(plain.reason, /^SOL long: close 20%/);
  // fork: the executor probes a cancel first (the planner can't see orders) → "(if any)"
  assert.equal(planText(plain, stepsToTry(plain, true, () => false)), "cancel risk-increasing SOL orders first (if any), then close up to 20% SOL if still at risk (score 755 → 604)");
  // fork after a NothingToCancel (memo): reduce only → planner text again
  assert.equal(planText(plain, stepsToTry(plain, true, () => true)), plain.reason);
  // shadow / Risk API: the planner saw same-side orders → the cancel is certain
  const known = localPlan({ ...h, restingOrders: [{ symbol: "SOL", side: "bid", lots: 500n, reduceOnly: false }] }, PRESETS.conservative);
  assert.equal(planText(known), "cancel risk-increasing SOL orders first, then close up to 20% SOL if still at risk (score 755 → 604)");
});
