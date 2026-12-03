import { randomUUID } from "node:crypto";
import type { PhoenixClient } from "@ellipsis-labs/rise";
import type { Policy, RescueEvent, RescuePlan, TraderRef } from "@ripcord/shared";
import type { HealthSource, TraderHealth } from "../phoenix/health";
import { traderKey, type Registry } from "../registry";
import { planRescue, SCORE_CAP } from "../planner";
import type { WatchResult } from "../watcher";
import { fromWireSymbol, toWireSymbol } from "../phoenix/symbols";
import { simulateReduce, type JsonRpc, type ShadowSimulation } from "./simulate";

const wireScore = (s: number) => (Number.isFinite(s) ? Math.round(s * 10) / 10 : SCORE_CAP);

/** Discovery → read health → keep the N highest scores (most leveraged / closest to liquidation). Cached. */
export class TopNRegistry implements Registry {
  private cache: { at: number; traders: TraderRef[] } | null = null;
  constructor(
    private readonly inner: Registry,
    private readonly source: HealthSource,
    private readonly n: number,
    private readonly ttlMs = 5 * 60_000,
    private readonly gapMs = 250
  ) {}

  async list(): Promise<TraderRef[]> {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.traders;
    const scored: { t: TraderRef; score: number }[] = [];
    for (const t of await this.inner.list()) {
      try {
        const h = await this.source.read(t);
        if (h && h.positions.length) scored.push({ t, score: h.score });
      } catch {
        /* skip unreadable trader */
      }
      if (this.gapMs) await new Promise((r) => setTimeout(r, this.gapMs));
    }
    scored.sort((a, b) => b.score - a.score);
    this.cache = { at: Date.now(), traders: scored.slice(0, this.n).map((x) => x.t) };
    return this.cache.traders;
  }
}

export function shadowEvent(health: TraderHealth, sim: ShadowSimulation, now = Date.now()): RescueEvent {
  return {
    id: `shadow_${randomUUID()}`,
    mode: "shadow",
    trader: health.trader,
    protection: null,
    rescuer: null,
    kind: "ReduceOnly",
    symbol: toWireSymbol(sim.symbol),
    sizeLots: sim.sizeLots,
    preScore: wireScore(sim.pre!.score),
    postScore: wireScore(sim.post!.score),
    preTier: sim.pre!.tier,
    postTier: sim.post!.tier,
    bountyUsdcAtoms: "0",
    slot: null,
    signature: null,
    ts: now,
  };
}

export interface ShadowDeps {
  client: PhoenixClient;
  rpc: JsonRpc;
  source: HealthSource;
  policy: Policy;
  riskApiUrl: string | null;
  emit: (e: RescueEvent) => Promise<void>;
  /** Don't re-emit for the same trader within this window. */
  cooldownMs?: number;
  simulate?: typeof simulateReduce;
}

/** Watcher hook: for every plan that crosses the trigger, simulate the first reduce step and emit a shadow event. */
export class ShadowRescuer {
  private readonly lastEmit = new Map<string, number>();
  constructor(private readonly d: ShadowDeps) {}

  async onResult(r: WatchResult): Promise<{ event: RescueEvent | null; sim: ShadowSimulation | null }> {
    const step = r.plan?.needed ? r.plan.steps.find((s) => s.kind === "ReduceOnly") : undefined;
    if (!step) return { event: null, sim: null };
    const key = traderKey(r.health.trader);
    if (Date.now() - (this.lastEmit.get(key) ?? 0) < (this.d.cooldownMs ?? 5 * 60_000)) return { event: null, sim: null };
    const pos = r.health.positions.find((p) => p.symbol === fromWireSymbol(step.symbol));
    if (!pos) return { event: null, sim: null };
    const sim = await (this.d.simulate ?? simulateReduce)(this.d.client, this.d.rpc, r.health.trader, pos.symbol, pos.baseLots, BigInt(step.sizeLots));
    if (!sim.ok) return { event: null, sim };
    const event = shadowEvent(r.health, sim);
    this.lastEmit.set(key, Date.now());
    await this.d.emit(event);
    return { event, sim };
  }

  /**
   * GET /shadow/{authority}: current health, the plan, and a simulated before/after. If the account is below the
   * trigger, simulates a hypothetical max-step reduce so the page can still show "what a rescue would do".
   */
  async explain(trader: TraderRef): Promise<{
    health: TraderHealth | null;
    plan: RescuePlan | null;
    simulation: (ShadowSimulation & { hypothetical: boolean }) | null;
  }> {
    const health = await this.d.source.read(trader);
    if (!health) return { health: null, plan: null, simulation: null };
    const plan = await planRescue(health, this.d.policy, { riskApiUrl: this.d.riskApiUrl });
    const largest = [...health.positions].sort((a, b) => (abs(b.baseLots) > abs(a.baseLots) ? 1 : -1))[0];
    let symbol: string | undefined, size: bigint | undefined, hypothetical = false;
    const step = plan.steps.find((s) => s.kind === "ReduceOnly");
    if (step) {
      symbol = fromWireSymbol(step.symbol);
      size = BigInt(step.sizeLots);
    } else if (largest) {
      symbol = largest.symbol;
      size = (abs(largest.baseLots) * BigInt(this.d.policy.maxStepBps)) / 10_000n || 1n;
      hypothetical = true;
    }
    const pos = health.positions.find((p) => p.symbol === symbol);
    const sim = symbol && size && pos ? await (this.d.simulate ?? simulateReduce)(this.d.client, this.d.rpc, trader, symbol, pos.baseLots, size) : null;
    return { health, plan, simulation: sim ? { ...sim, hypothetical } : null };
  }
}

const abs = (x: bigint) => (x < 0n ? -x : x);
