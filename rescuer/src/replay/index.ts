/**
 * Replay mode (SPEC §6, M7, D-210). Chain: none. Sends: never. No key of any kind is loaded.
 *
 * Feeds the rescue steps of Agent C's replay lab (real Phoenix liquidations, 30 days) through:
 *  1. the Guard's on-chain gates, applied off-chain the way the fork executor applies them (trigger, cooldown;
 *     steps clamped to max_step_bps of the CURRENT position and to the rolling window room; min_improvement), so we
 *     learn how many of C's simulated rescues the deployed Guard accepts as is, clamped, or not at all;
 *  2. a seeded race between N simulated rescuer bots (latency profiles): the fastest bot wins each step's bounty;
 *  3. the normal event pipeline: RescueEvent{mode:"replay"} → events.jsonl, SSE /events, leaderboard /stats.
 *
 * Sources, best first: C's results file `risk/data/replay/<preset>.json` (per-step scores, time, price, bounty), or
 * the Risk API GET /replay/events (fewer fields; while it serves fixtures, every number is fake and /health says so).
 */
import type { Policy, ReplayEvent, RescueEvent, RiskTier, TraderRef } from "@ripcord/shared";
import { toWireSymbol } from "../phoenix/symbols";

export type ReplaySource = "risk-results-file" | "risk-api-live" | "risk-api-fixture";

/** One rescue step of one replayed liquidation episode. */
export interface ReplayTick {
  episode: number;
  trader: TraderRef;
  symbol: string; // wire symbol
  t: number; // unix ms of the step (historical)
  preScore: number;
  postScore: number;
  /** Fraction of the position open at this step that the step closes (0..1]. */
  fracOfCurrent: number;
  sizeLots: string; // base lots if decimals are known, else base units (labelled in D-210)
  notionalUsd: number | null;
  bountyUsd: number | null;
  approx: boolean; // true when scores/time were inferred (API source), not read from C's per-step results
}

/** Score-only tier, the same approximation as risk/ripcord_risk/engine.py map_tier (score 1000 = MM boundary). */
export function scoreTier(score: number): RiskTier {
  return score >= 1000 ? "Liquidatable" : score >= 500 ? "AtRisk" : "Safe";
}

const ZERO_AUTHORITY = "11111111111111111111111111111111";

/** C's `data/replay/<preset>.json` → ticks. `lotDecimals`: symbol → baseLotsDecimals (Phoenix market config). */
export function ticksFromResults(results: { events: any[] }, lotDecimals: Record<string, number> = {}): ReplayTick[] {
  const out: ReplayTick[] = [];
  results.events.forEach((ev, episode) => {
    const steps: any[] = ev.steps ?? [];
    if (!steps.length) return;
    const trader: TraderRef = { authority: ev.authority ?? ZERO_AUTHORITY, pdaIndex: ev.pda_index ?? 0, subaccountIndex: ev.subaccount_index ?? 0 };
    const sym = String(ev.symbol).split("-")[0];
    const dec = lotDecimals[sym];
    let remaining = 1;
    for (const s of steps) {
      const frac = remaining > 0 ? s.frac_of_original / remaining : 1;
      remaining -= s.frac_of_original;
      out.push({
        episode, trader, symbol: toWireSymbol(sym), t: s.t, preScore: s.score_before, postScore: s.score_after, fracOfCurrent: frac,
        sizeLots: dec === undefined ? String(s.size) : String(Math.round(s.size * 10 ** dec)),
        notionalUsd: s.size * s.price, bountyUsd: s.bounty_usd, approx: false,
      });
    }
  });
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Risk API ReplayEvent[] → ticks. The API has no per-step score or time: step 1 is taken at wouldTriggerAt with
 * preScore = the trigger (C triggers on the upward crossing), later steps 1 min apart (C's replay uses 1-minute bars),
 * each pre = the previous expectedScoreAfter; notional = sizeLots / 10^baseLotsDecimals × limitPrice. Marked approx.
 */
export function ticksFromApi(events: ReplayEvent[], policy: Policy, lotDecimals: Record<string, number> = {}): ReplayTick[] {
  const out: ReplayTick[] = [];
  events.forEach((ev, episode) => {
    if (ev.wouldTriggerAt == null) return;
    let pre = policy.triggerScore;
    ev.rescueSteps.forEach((s, i) => {
      if (s.kind !== "ReduceOnly") return;
      const dec = lotDecimals[ev.symbol.split("-")[0]];
      out.push({
        episode, trader: ev.trader, symbol: ev.symbol, t: ev.wouldTriggerAt! + i * 60_000, preScore: pre, postScore: s.expectedScoreAfter,
        fracOfCurrent: s.reduceFraction, sizeLots: s.sizeLots, notionalUsd: dec === undefined ? null : (Number(s.sizeLots) / 10 ** dec) * s.limitPrice, bountyUsd: null, approx: true,
      });
      pre = s.expectedScoreAfter;
    });
  });
  return out.sort((a, b) => a.t - b.t);
}

// ---------- Guard gates (off-chain mirror) ----------

export const SLOT_MS = 400; // nominal Solana slot time, to turn cooldown_slots / WINDOW_SLOTS into wall time
const WINDOW_SLOTS = 216_000;

export interface GuardVerdict {
  ok: boolean;
  reason: "ok" | "below-trigger" | "min-improvement" | "window-cap" | "cooldown";
  stepBps: number;
  /** 1 = C's step as is; < 1 = clamped to max_step_bps / the window room, like ForkExecutor (min(step, cap) + fitWindow). */
  scale: number;
}

interface TraderState { lastT: number | null; windowStartT: number; windowBps: number }

/**
 * Per-trader Guard state across the replay, applied the way ForkExecutor + the Guard do it (D-104/D-208): a step
 * bigger than max_step_bps of the CURRENT position, or than the window room, is clamped (not dropped). C's steps are
 * fractions of the ORIGINAL position (replay.py rescue_step), so later steps often exceed the per-step cap.
 * A clamped step's post score is a linear approximation: pre − (pre − post) × scale (counted in the report).
 */
export class GuardGates {
  private s = new Map<string, TraderState>();
  constructor(private p: Policy) {}

  check(k: ReplayTick): GuardVerdict {
    // One Protection per trader account: the window spans that trader's episodes. Unresolved traders stay apart.
    const key = k.trader.authority === ZERO_AUTHORITY ? `episode-${k.episode}` : `${k.trader.authority}/${k.trader.pdaIndex}/${k.trader.subaccountIndex}`;
    const st = this.s.get(key) ?? { lastT: null, windowStartT: k.t, windowBps: 0 };
    const wanted = Math.ceil(k.fracOfCurrent * 10_000 - 1e-9); // rules::step_bps rounds up
    const verdict = (reason: GuardVerdict["reason"], stepBps = wanted, scale = 1): GuardVerdict => ({ ok: reason === "ok", reason, stepBps, scale });
    if (k.preScore < this.p.triggerScore) return verdict("below-trigger");
    if (st.lastT !== null && k.t - st.lastT < this.p.cooldownSlots * SLOT_MS) return verdict("cooldown");
    if (k.t - st.windowStartT >= WINDOW_SLOTS * SLOT_MS) { st.windowStartT = k.t; st.windowBps = 0; }
    const stepBps = Math.min(wanted, this.p.maxStepBps, this.p.maxTotalBps - st.windowBps);
    if (stepBps <= 0) return verdict("window-cap", 0, 0);
    const scale = stepBps / wanted;
    if ((k.preScore - k.postScore) * scale < this.p.minImprovement) return verdict("min-improvement", stepBps, scale);
    st.lastT = k.t;
    st.windowBps += stepBps;
    this.s.set(key, st);
    return verdict("ok", stepBps, scale);
  }
}

/** On-chain bounty formula (Guard rules): min(base + bps·notional, cap), in USDC atoms. */
export function bountyAtoms(p: Policy, notionalUsd: number | null, fallbackUsd: number | null): bigint {
  if (notionalUsd != null) {
    const b = BigInt(p.bountyBase) + BigInt(Math.floor((notionalUsd * 1e6 * p.bountyBps) / 10_000));
    return b < BigInt(p.bountyCap) ? b : BigInt(p.bountyCap);
  }
  return BigInt(Math.round((fallbackUsd ?? 0) * 1e6));
}

// ---------- competing rescuers ----------

export interface BotProfile { name: string; latencyMs: number; jitterMs: number; missRate: number }

export const DEFAULT_BOTS: BotProfile[] = [
  { name: "replay:sprinter", latencyMs: 120, jitterMs: 400, missRate: 0.1 },
  { name: "replay:steady", latencyMs: 250, jitterMs: 100, missRate: 0.02 },
  { name: "replay:lazy", latencyMs: 600, jitterMs: 900, missRate: 0.05 },
];

/** mulberry32: small seeded PRNG so a replay run is reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The bot whose (latency + jitter) is lowest among those that did not miss the step; null if all missed. */
export function race(bots: BotProfile[], rand: () => number): { winner: BotProfile; latencyMs: number } | null {
  let best: { winner: BotProfile; latencyMs: number } | null = null;
  for (const b of bots) {
    const miss = rand() < b.missRate;
    const lat = b.latencyMs + rand() * b.jitterMs;
    if (!miss && (!best || lat < best.latencyMs)) best = { winner: b, latencyMs: lat };
  }
  return best;
}

// ---------- run ----------

export interface ReplayReport {
  source: ReplaySource;
  ticks: number;
  episodes: number;
  accepted: number;
  /** Accepted after clamping to max_step_bps / window room (post score approximated). */
  clamped: number;
  rejected: Record<string, number>;
  unclaimed: number;
  approxTicks: number;
  leaderboard: { rescuer: string; rescues: number; bountiesUsdcAtoms: string; medianLatencyMs: number }[];
}

export interface RunOptions {
  ticks: ReplayTick[];
  policy: Policy;
  source: ReplaySource;
  bots?: BotProfile[];
  seed?: number;
  emit: (e: RescueEvent) => Promise<void>;
  /** Historical ms per real ms (0 = as fast as possible). Gaps are capped at maxGapMs. */
  speed?: number;
  maxGapMs?: number;
  onProgress?: (r: ReplayReport) => void;
}

export async function runReplay(o: RunOptions): Promise<ReplayReport> {
  const bots = o.bots ?? DEFAULT_BOTS;
  const rand = rng(o.seed ?? 42);
  const gates = new GuardGates(o.policy);
  const r: ReplayReport = { source: o.source, ticks: o.ticks.length, episodes: new Set(o.ticks.map((k) => k.episode)).size, accepted: 0, clamped: 0, rejected: {}, unclaimed: 0, approxTicks: 0, leaderboard: [] };
  const board = new Map<string, { rescues: number; bounty: bigint; lat: number[] }>(bots.map((b) => [b.name, { rescues: 0, bounty: 0n, lat: [] }]));
  let prevT: number | null = null;
  for (const k of o.ticks) {
    if (o.speed && prevT !== null) await new Promise((res) => setTimeout(res, Math.min(o.maxGapMs ?? 2000, (k.t - (prevT as number)) / o.speed!)));
    prevT = k.t;
    if (k.approx) r.approxTicks++;
    const v = gates.check(k);
    if (!v.ok) { r.rejected[v.reason] = (r.rejected[v.reason] ?? 0) + 1; continue; }
    r.accepted++;
    const c = v.scale < 1;
    if (c) r.clamped++;
    const post = c ? k.preScore - (k.preScore - k.postScore) * v.scale : k.postScore;
    const lots = !c ? k.sizeLots : /^\d+$/.test(k.sizeLots) ? String(Math.floor(Number(k.sizeLots) * v.scale)) : String(Math.floor(Number(k.sizeLots) * v.scale * 1e6) / 1e6); // lots stay integers
    const won = race(bots, rand);
    if (!won) { r.unclaimed++; continue; }
    const bounty = bountyAtoms(o.policy, k.notionalUsd == null ? null : k.notionalUsd * v.scale, k.bountyUsd == null ? null : k.bountyUsd * v.scale);
    const b = board.get(won.winner.name)!;
    b.rescues++; b.bounty += bounty; b.lat.push(won.latencyMs);
    await o.emit({
      id: `replay-${k.episode}-${k.t}`, mode: "replay", trader: k.trader, protection: null, rescuer: won.winner.name, kind: "ReduceOnly",
      symbol: k.symbol, sizeLots: lots, preScore: Math.round(k.preScore), postScore: Math.round(post),
      preTier: scoreTier(k.preScore), postTier: scoreTier(post), bountyUsdcAtoms: bounty.toString(), slot: null, signature: null, ts: k.t,
    });
  }
  r.leaderboard = [...board.entries()]
    .map(([rescuer, s]) => ({ rescuer, rescues: s.rescues, bountiesUsdcAtoms: s.bounty.toString(), medianLatencyMs: Math.round(median(s.lat)) }))
    .sort((a, b) => b.rescues - a.rescues);
  o.onProgress?.(r);
  return r;
}

function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}
