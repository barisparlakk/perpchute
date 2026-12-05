import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { RescueEvent, RescuerStats } from "@ripcord/shared";
import rescueEventsFixture from "@ripcord/shared/fixtures/rescue-events.json";
import { USE_FIXTURES } from "./env";

const RECORDED_PATH = join(process.cwd(), "data", "recorded-rescues.jsonl");

/** Real rescues recorded on the fork (web/data/recorded-rescues.jsonl, fork mode only). null when there is no recording. */
export async function recordedEvents(): Promise<RescueEvent[] | null> {
  try {
    const evs = (await readFile(RECORDED_PATH, "utf8"))
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l) as RescueEvent;
        } catch {
          return null;
        }
      })
      .filter((e): e is RescueEvent => !!e && e.mode === "fork" && typeof e.preScore === "number" && typeof e.postScore === "number" && !!e.trader);
    return evs.length ? evs.sort((a, b) => a.ts - b.ts) : null;
  } catch {
    return null;
  }
}

export type LeaderboardOrigin = "rescuer-fork" | "rescuer-replay" | "recorded" | "fixture";

export interface Leaderboard {
  origin: LeaderboardOrigin;
  rows: RescuerStats[];
}

function aggregate(events: RescueEvent[]): RescuerStats[] {
  const m = new Map<string, RescuerStats>();
  for (const e of events) {
    if (!e.rescuer) continue;
    const r = m.get(e.rescuer) ?? { rescuer: e.rescuer, rescues: 0, bountiesUsdcAtoms: "0", lastRescueTs: null };
    r.rescues++;
    r.bountiesUsdcAtoms = (BigInt(r.bountiesUsdcAtoms) + BigInt(e.bountyUsdcAtoms || "0")).toString();
    r.lastRescueTs = Math.max(r.lastRescueTs ?? 0, e.ts);
    m.set(e.rescuer, r);
  }
  return [...m.values()];
}

async function rescuerJson<T>(path: string): Promise<T | null> {
  const base = process.env.RESCUER_EVENTS_URL?.replace(/\/+$/, "");
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Rescuer leaderboard: the rescuer's /stats (fork rescuers or replay bots, never mixed) → recorded fork rescues → fixture. */
export async function getLeaderboard(): Promise<Leaderboard> {
  const sort = (rows: RescuerStats[]) =>
    rows.sort((a, b) => Number(BigInt(b.bountiesUsdcAtoms) - BigInt(a.bountiesUsdcAtoms)) || b.rescues - a.rescues);
  if (!USE_FIXTURES) {
    const [stats, health] = await Promise.all([rescuerJson<RescuerStats[]>("/stats"), rescuerJson<{ mode?: string }>("/health")]);
    if (Array.isArray(stats) && stats.length > 0) return { origin: health?.mode === "replay" ? "rescuer-replay" : "rescuer-fork", rows: sort(stats) };
    const rec = await recordedEvents();
    if (rec) return { origin: "recorded", rows: sort(aggregate(rec)) };
  }
  return { origin: "fixture", rows: sort(aggregate((rescueEventsFixture as RescueEvent[]).filter((e) => e.mode === "fork"))) };
}
