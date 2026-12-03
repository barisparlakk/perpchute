import "server-only";
import type { ReplaySummary, RiskSnapshot } from "@ripcord/shared";
import riskSnapshotFixture from "@ripcord/shared/fixtures/risk-snapshot.json";
import replaySummaryFixture from "@ripcord/shared/fixtures/replay-summary.json";
import type { DataSource } from "@/components/ui/DataBadge";
import { USE_FIXTURES } from "./env";

export interface Sourced<T> {
  data: T;
  source: DataSource;
}

const RISK_API_URL = process.env.RISK_API_URL;

/** Reads the Risk API (SPEC §7.3). Maps `X-Ripcord-Source` so fixture data is always labelled. */
async function getJson<T>(path: string): Promise<{ data: T; header: string | null } | null> {
  if (!RISK_API_URL) return null;
  try {
    const res = await fetch(`${RISK_API_URL.replace(/\/+$/, "")}${path}`, {
      next: { revalidate: 30 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return { data: (await res.json()) as T, header: res.headers.get("x-ripcord-source") };
  } catch {
    return null;
  }
}

function sourceFromHeader(header: string | null): DataSource {
  if (header === "live") return "live";
  if (header?.includes("synthetic")) return "synthetic";
  if (header?.startsWith("replay-")) return header.endsWith("phoenix-rest") || header.endsWith("onchain-logs") ? "live" : "synthetic";
  return "fixture"; // unknown or "fixture": never claim it is real
}

export async function getAtRisk(limit = 8): Promise<Sourced<RiskSnapshot[]>> {
  if (!USE_FIXTURES) {
    const r = await getJson<RiskSnapshot[]>(`/markets/at-risk?limit=${limit}`);
    if (r) return { data: r.data, source: sourceFromHeader(r.header) };
  }
  // INTEGRATION: Risk API /markets/at-risk (Agent C). Fixture fallback is labelled "Demo data".
  return { data: [riskSnapshotFixture as RiskSnapshot], source: "fixture" };
}

export async function getReplaySummary(preset = "balanced"): Promise<Sourced<ReplaySummary>> {
  if (!USE_FIXTURES) {
    const r = await getJson<ReplaySummary>(`/replay/summary?preset=${preset}`);
    if (r) {
      const src = sourceFromHeader(r.header);
      return { data: r.data, source: r.data.dataSource === "synthetic" && src === "live" ? "synthetic" : src };
    }
  }
  return { data: replaySummaryFixture as ReplaySummary, source: "fixture" };
}
