import type { Policy, RescuePlan, TraderRef } from "@ripcord/shared";
import type { HealthSource, TraderHealth } from "../phoenix/health";
import type { Registry } from "../registry";
import { traderKey } from "../registry";
import { planRescue } from "../planner";

export interface WatchResult {
  health: TraderHealth;
  plan: (RescuePlan & { source: "risk-api" | "local" }) | null;
}

export interface WatcherDeps {
  registry: Registry;
  source: HealthSource;
  policy: Policy;
  riskApiUrl: string | null;
  /** Minimum gap between per-trader reads, to respect free RPC / REST rate limits. */
  minGapMs?: number;
  onResult: (r: WatchResult) => Promise<void> | void;
  onError?: (trader: TraderRef | null, err: Error) => void;
  onFallback?: (reason: string) => void;
}

/** One pass: registry → health → plan (only when the trigger is crossed). */
export async function tick(d: WatcherDeps): Promise<WatchResult[]> {
  let traders: TraderRef[];
  try {
    traders = await d.registry.list();
  } catch (e) {
    d.onError?.(null, e as Error);
    return [];
  }
  const results: WatchResult[] = [];
  const seen = new Set<string>();
  for (const t of traders) {
    const k = traderKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const started = Date.now();
    try {
      const health = await d.source.read(t);
      if (health) {
        const plan = health.score >= d.policy.triggerScore ? await planRescue(health, d.policy, { riskApiUrl: d.riskApiUrl, onFallback: d.onFallback }) : null;
        const r = { health, plan };
        results.push(r);
        await d.onResult(r);
      }
    } catch (e) {
      d.onError?.(t, e as Error);
    }
    const wait = (d.minGapMs ?? 0) - (Date.now() - started);
    if (wait > 0) await sleep(wait);
  }
  return results;
}

/** Runs `tick` every `intervalMs` until the signal aborts. Never overlaps ticks. */
export async function runLoop(d: WatcherDeps & { intervalMs: number; signal: AbortSignal; onTick?: (n: number) => void }) {
  while (!d.signal.aborted) {
    const started = Date.now();
    const results = await tick(d);
    d.onTick?.(results.length);
    const wait = d.intervalMs - (Date.now() - started);
    if (wait > 0) await sleep(wait, d.signal);
  }
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });
}
