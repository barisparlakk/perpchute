/** Replay inputs (D-210): C's results file, or the Risk API; plus Phoenix lot decimals. Read-only HTTP, no chain. */
import { readFile } from "node:fs/promises";
import type { Policy, PresetName, ReplayEvent } from "@ripcord/shared";
import { ticksFromApi, ticksFromResults, type ReplaySource, type ReplayTick } from "./index";

/** symbol → baseLotsDecimals from Phoenix GET /v1/view/exchange/markets (same source as risk/ engine.lot_decimals). */
export async function lotDecimals(phoenixApiUrl: string): Promise<Record<string, number>> {
  const res = await fetch(`${phoenixApiUrl.replace(/\/$/, "")}/v1/view/exchange/markets`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Phoenix markets HTTP ${res.status}`);
  const body: any = await res.json();
  const rows: any[] = Array.isArray(body) ? body : body.markets ?? [];
  return Object.fromEntries(rows.filter((m) => m.symbol && m.baseLotsDecimals != null).map((m) => [String(m.symbol), Number(m.baseLotsDecimals)]));
}

export interface LoadedTicks { ticks: ReplayTick[]; source: ReplaySource; note: string }

export async function loadTicks(o: { file?: string; riskApiUrl: string | null; phoenixApiUrl: string; preset: PresetName; policy: Policy; log: (m: string) => void }): Promise<LoadedTicks> {
  if (o.file) {
    const results = JSON.parse(await readFile(o.file, "utf8"));
    if (!Array.isArray(results?.events)) throw new Error(`${o.file}: not a replay results file (risk/ ripcord_risk.replay output has "events")`);
    const filePreset = results.summary?.preset;
    if (filePreset && filePreset !== o.preset) o.log(`results file is for preset ${filePreset}, gates use ${o.preset}`);
    const dec = await decimalsOrEmpty(o, "sizeLots are BASE UNITS in this run");
    return { ticks: ticksFromResults(results, dec), source: "risk-results-file", note: `${o.file} (${results.summary?.dataSource ?? "?"})` };
  }
  if (!o.riskApiUrl) throw new Error("replay needs --replay-file <risk/data/replay/<preset>.json> or RISK_API_URL");
  const url = `${o.riskApiUrl.replace(/\/$/, "")}/replay/events?preset=${o.preset}&limit=1000`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Risk API /replay/events HTTP ${res.status}`);
  const fixture = (res.headers.get("x-ripcord-source") ?? "").toLowerCase() === "fixture";
  if (fixture) o.log("Risk API serves FIXTURE replay events: every number in this run is fake");
  const events = (await res.json()) as ReplayEvent[];
  return { ticks: ticksFromApi(events, o.policy, await decimalsOrEmpty(o, "bounties are 0 in this run")), source: fixture ? "risk-api-fixture" : "risk-api-live", note: url };
}

async function decimalsOrEmpty(o: { phoenixApiUrl: string; log: (m: string) => void }, consequence: string): Promise<Record<string, number>> {
  try {
    return await lotDecimals(o.phoenixApiUrl);
  } catch (e) {
    o.log(`Phoenix lot decimals unavailable (${(e as Error).message}): ${consequence}`);
    return {};
  }
}
