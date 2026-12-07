import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PresetName, ReplayEvent, ReplaySummary, RescueStep } from "@ripcord/shared";
import replaySummaryFixture from "@ripcord/shared/fixtures/replay-summary.json";
import type { DataSource } from "@/components/ui/DataBadge";
import { USE_FIXTURES } from "./env";

/**
 * Replay lab data (Agent C). Order: Risk API (`/replay/summary`, `/replay/events`) → the committed results
 * `risk/data/sample/replay/<preset>.json` (the same files the Risk API serves) → the shared fixture (demo data).
 */
export type ReplayOrigin = "risk-api" | "committed" | "fixture";

export interface ReplayExtra {
  triggered?: number;
  steps?: number; // verified rescue steps (each paid a bounty) over the whole replay
  tooLate?: number;
  medianLeadMin?: number;
  medianKeptFractionPrevented?: number;
  usdSavedByHorizon?: Record<string, number>;
  assumptions?: Record<string, string | number>;
}

export interface ReplayData {
  summary: ReplaySummary;
  events: ReplayEvent[] | null;
  extra: ReplayExtra | null;
  source: DataSource;
  origin: ReplayOrigin;
}

const RISK_API_URL = process.env.RISK_API_URL?.replace(/\/+$/, "");
const SAMPLE_DIR = join(process.cwd(), "..", "risk", "data", "sample", "replay");
const TTL_MS = 10 * 60_000;

function sourceOf(dataSource: string | undefined, header: string | null): DataSource {
  if (header === "fixture") return "fixture";
  if (dataSource === "phoenix-rest" || dataSource === "onchain-logs") return "live";
  if (dataSource === "synthetic") return "synthetic";
  return "fixture";
}

async function api<T>(path: string): Promise<{ data: T; header: string | null } | null> {
  if (!RISK_API_URL) return null;
  try {
    // Event lists are MBs: too big for Next's fetch cache, so cache in memory below instead.
    const res = await fetch(`${RISK_API_URL}${path}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return { data: (await res.json()) as T, header: res.headers.get("x-ripcord-source") };
  } catch {
    return null;
  }
}

interface RawFile {
  summary: ReplaySummary;
  extra?: ReplayExtra & { assumptions?: { slippageBps?: number; mainHorizon?: string } };
  meta?: { lotDecimals?: Record<string, number> };
  events: {
    symbol: string;
    side: "long" | "short";
    authority: string | null;
    pda_index: number;
    subaccount_index: number;
    liquidated_at: number;
    trigger_at: number | null;
    prevented: boolean;
    loss_after_trigger_usd: number;
    saved: Record<string, number>;
    steps: { price: number; step_bps: number; size: number; score_after: number }[];
  }[];
}

const fileCache = new Map<PresetName, Promise<RawFile | null>>();
function readCommitted(preset: PresetName): Promise<RawFile | null> {
  let p = fileCache.get(preset);
  if (!p) {
    p = readFile(join(SAMPLE_DIR, `${preset}.json`), "utf8")
      .then((t) => JSON.parse(t) as RawFile)
      .catch(() => null);
    fileCache.set(preset, p);
  }
  return p;
}

/** Same mapping as risk/ripcord_risk/replay_store.py `_event`, so both paths give identical ReplayEvents. */
function mapEvents(f: RawFile): ReplayEvent[] {
  const dec = f.meta?.lotDecimals ?? {};
  const slip = Number(f.extra?.assumptions?.slippageBps ?? 0);
  const horizon = String(f.extra?.assumptions?.mainHorizon ?? "h4h");
  return f.events.map((e) => {
    const sign = e.side === "long" ? -1 : 1;
    const steps: RescueStep[] = e.steps.map((s) => ({
      kind: "ReduceOnly",
      symbol: e.symbol,
      sizeLots: String(Math.round(s.size * 10 ** (dec[e.symbol] ?? 0))),
      reduceFraction: s.step_bps / 10_000,
      limitPrice: Math.round(s.price * (1 + (sign * slip) / 10_000) * 1e6) / 1e6,
      expectedScoreAfter: Math.round(s.score_after * 10) / 10,
      expectedSlippageBps: slip,
    }));
    return {
      trader: { authority: e.authority ?? "unresolved", pdaIndex: e.pda_index, subaccountIndex: e.subaccount_index },
      symbol: e.symbol,
      liquidatedAt: e.liquidated_at,
      liquidationLossUsd: e.loss_after_trigger_usd,
      wouldTriggerAt: e.trigger_at,
      rescueSteps: steps,
      prevented: e.prevented,
      usdSaved: e.saved?.[horizon] ?? 0,
    };
  });
}

const memo = new Map<string, { at: number; v: Promise<ReplayData> }>();

/** Summary (+ events when `withEvents`) for one preset. Never throws; the fixture is the last resort, labelled. */
export function getReplay(preset: PresetName, withEvents = false): Promise<ReplayData> {
  const key = `${preset}:${withEvents}`;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.v;
  const v = load(preset, withEvents);
  memo.set(key, { at: Date.now(), v });
  return v;
}

async function load(preset: PresetName, withEvents: boolean): Promise<ReplayData> {
  const file = USE_FIXTURES ? null : await readCommitted(preset);
  if (!USE_FIXTURES) {
    const [s, e] = await Promise.all([
      api<ReplaySummary>(`/replay/summary?preset=${preset}`),
      withEvents ? api<ReplayEvent[]>(`/replay/events?preset=${preset}&limit=5000`) : Promise.resolve(null),
    ]);
    if (s && s.header !== "fixture" && (!withEvents || (e && e.header !== "fixture"))) {
      return { summary: s.data, events: e?.data ?? null, extra: file?.extra ?? null, source: sourceOf(s.data.dataSource, s.header), origin: "risk-api" };
    }
    if (file) {
      return { summary: file.summary, events: withEvents ? mapEvents(file) : null, extra: file.extra ?? null, source: sourceOf(file.summary.dataSource, null), origin: "committed" };
    }
  }
  return { summary: { ...(replaySummaryFixture as ReplaySummary), preset }, events: null, extra: null, source: "fixture", origin: "fixture" };
}
