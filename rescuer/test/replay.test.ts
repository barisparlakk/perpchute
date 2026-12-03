import { test } from "node:test";
import assert from "node:assert/strict";
import { PRESETS, type ReplayEvent, type RescueEvent } from "@ripcord/shared";
import { GuardGates, bountyAtoms, race, rng, runReplay, scoreTier, ticksFromApi, ticksFromResults, type ReplayTick } from "../src/replay/index";
import { EventStore } from "../src/events/store";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const bal = PRESETS.balanced; // trigger 800, maxStep 2500, maxTotal 7500, minImprovement 50, cooldown 25 slots

function tick(p: Partial<ReplayTick>): ReplayTick {
  return { episode: 0, trader: { authority: A, pdaIndex: 0, subaccountIndex: 0 }, symbol: "SOL", t: 0, preScore: 850, postScore: 600, fracOfCurrent: 0.25, sizeLots: "100", notionalUsd: 1000, bountyUsd: null, approx: false, ...p };
}

test("results file: frac of current position, lots from decimals, sorted by time", () => {
  const ticks = ticksFromResults({ events: [{ symbol: "SOL", authority: A, pda_index: 0, subaccount_index: 0, steps: [
    { t: 2000, price: 100, frac_of_original: 0.25, size: 2.5, cost_usd: 0, bounty_usd: 0.3, score_before: 900, score_after: 700 },
    { t: 3000, price: 99, frac_of_original: 0.25, size: 2.5, cost_usd: 0, bounty_usd: 0.3, score_before: 820, score_after: 650 },
  ] }, { symbol: "BTC", steps: [{ t: 1000, price: 1, frac_of_original: 0.1, size: 1, cost_usd: 0, bounty_usd: 0, score_before: 801, score_after: 700 }] }] }, { SOL: 2 });
  assert.deepEqual(ticks.map((k) => k.t), [1000, 2000, 3000]);
  assert.equal(ticks[1].sizeLots, "250");
  assert.equal(ticks[2].fracOfCurrent, 0.25 / 0.75); // 2nd step is a third of what is left
  assert.equal(ticks[0].sizeLots, "1"); // no decimals for BTC: base units
  assert.equal(ticks[0].trader.authority, "11111111111111111111111111111111"); // unresolved trader
});

test("API events: approx ticks start at wouldTriggerAt with pre = trigger", () => {
  const ev: ReplayEvent = { trader: { authority: A, pdaIndex: 0, subaccountIndex: 0 }, symbol: "SOL", liquidatedAt: 9e5, liquidationLossUsd: 1, wouldTriggerAt: 6e5, prevented: true, usdSaved: 1,
    rescueSteps: [ { kind: "ReduceOnly", symbol: "SOL", sizeLots: "10", reduceFraction: 0.2, limitPrice: 1, expectedScoreAfter: 650, expectedSlippageBps: 10 },
                   { kind: "ReduceOnly", symbol: "SOL", sizeLots: "8", reduceFraction: 0.2, limitPrice: 1, expectedScoreAfter: 520, expectedSlippageBps: 10 } ] };
  const t = ticksFromApi([ev, { ...ev, wouldTriggerAt: null }], bal);
  assert.equal(t.length, 2);
  assert.deepEqual([t[0].preScore, t[1].preScore, t[1].t - t[0].t], [800, 650, 60_000]);
  assert.ok(t.every((k) => k.approx));
  assert.equal(t[0].notionalUsd, null);
  assert.equal(ticksFromApi([ev], bal, { SOL: 2 })[0].notionalUsd, 0.1); // 10 lots / 10^2 × $1
});

test("Guard gates: trigger, min improvement, cooldown; clamp to max step of the current position and window room", () => {
  const g = new GuardGates(bal);
  assert.equal(g.check(tick({ preScore: 799 })).reason, "below-trigger");
  assert.equal(g.check(tick({ postScore: 801 })).reason, "min-improvement");
  const big = new GuardGates(bal).check(tick({ fracOfCurrent: 1 / 3 })); // C's 2nd 25%-of-original step = 33.34% of current
  assert.deepEqual([big.ok, big.stepBps], [true, 2500]);
  assert.ok(Math.abs(big.scale - 2500 / 3334) < 1e-12);
  assert.equal(new GuardGates(bal).check(tick({ fracOfCurrent: 1 / 3, preScore: 900, postScore: 840 })).reason, "min-improvement"); // 60 × 0.75 < 50
  assert.equal(g.check(tick({ t: 0 })).reason, "ok");
  assert.equal(g.check(tick({ t: 5_000 })).reason, "cooldown"); // 25 slots ≈ 10 s
  assert.equal(g.check(tick({ t: 60_000 })).reason, "ok");
  const third = g.check(tick({ t: 120_000, fracOfCurrent: 0.3 })); // 5000 used: clamped to 2500
  assert.deepEqual([third.ok, third.stepBps], [true, 2500]);
  assert.equal(g.check(tick({ t: 180_000, fracOfCurrent: 0.01 })).reason, "window-cap"); // 7500 used
  assert.equal(g.check(tick({ t: 180_000 + 216_000 * 400, fracOfCurrent: 0.01 })).reason, "ok"); // window rolled
});

test("bounty: on-chain formula with cap; tiers match risk/ map_tier", () => {
  assert.equal(bountyAtoms(bal, 1000, null), 50_000n + 1_000_000n); // $0.05 + 0.1% of $1000
  assert.equal(bountyAtoms(bal, 1e9, null), 5_000_000n);
  assert.equal(bountyAtoms(bal, null, 0.21), 210_000n);
  assert.deepEqual([scoreTier(1000), scoreTier(999), scoreTier(499)], ["Liquidatable", "AtRisk", "Safe"]);
});

test("race is seeded and reproducible; the fastest non-missing bot wins", () => {
  const bots = [{ name: "a", latencyMs: 100, jitterMs: 0, missRate: 0 }, { name: "b", latencyMs: 50, jitterMs: 0, missRate: 1 }];
  assert.equal(race(bots, rng(1))!.winner.name, "a");
  assert.equal(race([{ ...bots[1] }], rng(1)), null);
  const seq = (s: number) => { const r = rng(s); return [r(), r(), r()]; };
  assert.deepEqual(seq(7), seq(7));
});

test("runReplay: replay events only, leaderboard in /stats(replay), no signature/slot, deterministic", async () => {
  const ticks = [tick({ t: 0 }), tick({ t: 60_000, fracOfCurrent: 1 / 3 }), tick({ t: 120_000 }), tick({ t: 180_000 }), tick({ episode: 1, trader: { authority: "11111111111111111111111111111111", pdaIndex: 0, subaccountIndex: 0 }, t: 1, preScore: 700 })];
  const run = async () => {
    const store = new EventStore(null);
    const r = await runReplay({ ticks, policy: bal, source: "risk-results-file", seed: 3, emit: (e) => store.append(e) });
    return { r, store };
  };
  const { r, store } = await run();
  assert.equal(r.accepted, 3);
  assert.equal(r.clamped, 1);
  assert.deepEqual(r.rejected, { "window-cap": 1, "below-trigger": 1 });
  const evs: RescueEvent[] = store.list();
  const cl = evs.find((e) => e.ts === 60_000);
  if (cl) assert.deepEqual([cl.sizeLots, cl.postScore], ["74", Math.round(850 - 250 * (2500 / 3334))]); // clamped: lots floor, post linear
  assert.equal(evs.length, r.accepted - r.unclaimed);
  assert.ok(evs.every((e) => e.mode === "replay" && e.signature === null && e.slot === null && e.rescuer?.startsWith("replay:")));
  assert.equal(store.stats("fork").length, 0);
  assert.equal(store.stats("replay").reduce((n, s) => n + s.rescues, 0), evs.length);
  assert.deepEqual((await run()).r, r);
});
