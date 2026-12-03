import "server-only";
import type { TraderStateSubaccountSnapshot } from "@ellipsis-labs/rise";
import { PRESETS, type PresetName, type RescuePlan, type RiskSnapshot, type RiskTier } from "@ripcord/shared";
import riskSnapshotFixture from "@ripcord/shared/fixtures/risk-snapshot.json";
import rescuePlanFixture from "@ripcord/shared/fixtures/rescue-plan.json";
import { serverRpcUrl, USE_FIXTURES } from "./env";
import { readHawkeyeMargin } from "./hawkeye";
import { phoenix } from "./phoenix";
import { localPlan } from "./plan";
import type { PlanFallback, PlanView, PositionView, SubaccountRisk, TraderView } from "./types";

const FIXTURE_AUTHORITY = (riskSnapshotFixture as RiskSnapshot).trader.authority;
const RISK_API_URL = process.env.RISK_API_URL?.replace(/\/+$/, "");

const TIER: Record<string, RiskTier> = {
  safe: "Safe",
  at_risk: "AtRisk",
  cancellable: "Cancellable",
  liquidatable: "Liquidatable",
  backstop_liquidatable: "BackstopLiquidatable",
  high_risk: "HighRisk",
};
const TIER_RANK: Record<RiskTier, number> = { Safe: 0, AtRisk: 1, Cancellable: 2, Liquidatable: 3, BackstopLiquidatable: 4, HighRisk: 5 };

// ---------- small TTL cache ----------
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = load();
  value.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), value });
  return value;
}

const marketConfigs = () =>
  cached("markets", 10 * 60_000, async () => {
    const markets = await phoenix().api.markets().getMarkets();
    return new Map(markets.map((m) => [m.symbol, m]));
  });

const marketMarks = () =>
  cached("marks", 15_000, async () => {
    const stats = await phoenix().api.markets().getLatestMarketsStats();
    return new Map(stats.markets.map((s) => [s.symbol, s.mark_price]));
  });

// ---------- public ----------
export async function getTraderView(authority: string, pdaIndex: number, preset: PresetName): Promise<TraderView> {
  if (USE_FIXTURES || authority === FIXTURE_AUTHORITY) return fixtureView(preset);

  const notes: string[] = [];
  try {
    const [snap, configs, marks] = await Promise.all([
      phoenix().api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: pdaIndex }),
      marketConfigs(),
      marketMarks(),
    ]);
    const subs = snap.snapshot.subaccounts
      .filter((s) => s.subaccountIndex === 0 || s.positions.length > 0)
      .map((s) => fromRest(authority, pdaIndex, s, configs, marks));

    const { engine, issue } = await enrichWithRiskEngine(subs);
    if (engine === "offline" && issue)
      notes.push(`Risk engine ${riskIssueText(issue)}: probability of liquidation is not available.`);
    await Promise.all(subs.map(async (s) => (s.plan = await planFor(s, preset))));
    subs.sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || b.score - a.score);

    return {
      authority,
      pdaIndex,
      ts: Date.now(),
      slot: snap.slot,
      source: "phoenix-rest",
      dataSource: "live",
      riskEngine: engine,
      riskEngineIssue: issue,
      exists: subs.length > 0,
      subaccounts: subs,
      notes,
    };
  } catch (err) {
    notes.push(`Phoenix API unavailable (${short(err)}). Showing on-chain margin only.`);
  }

  // Fallback: Hawkeye over our RPC. No position rows.
  const rpcUrl = serverRpcUrl("mainnet");
  if (!rpcUrl) throw new Error("Phoenix API unavailable and RPC_URL_MAINNET is not configured");
  const m = await readHawkeyeMargin(rpcUrl, authority, pdaIndex, 0);
  const subs: SubaccountRisk[] = [];
  if (m.exists && m.lots && m.tier) {
    const toUsd = (lots: string) => Number(lots) / 10 ** m.quoteDecimals;
    const sub: SubaccountRisk = {
      trader: { authority, pdaIndex, subaccountIndex: 0 },
      ts: Date.now(),
      tier: m.tier,
      score: m.score ?? 0,
      effectiveCollateralUsd: toUsd(m.lots.effectiveCollateral),
      maintenanceMarginUsd: toUsd(m.lots.maintenanceMargin),
      positions: [],
      pLiq: null,
      sigmaDistance: null,
      model: null,
      openOrders: 0,
      isolated: false,
      plan: null,
    };
    subs.push(sub);
  }
  return {
    authority,
    pdaIndex,
    ts: Date.now(),
    slot: null,
    source: "hawkeye-rpc",
    dataSource: "live",
    riskEngine: "offline",
    exists: m.exists,
    subaccounts: subs,
    notes,
  };
}

// ---------- builders ----------
function usd(t: { ui: string } | undefined): number {
  return t ? Number(t.ui) : 0;
}

function fromRest(
  authority: string,
  pdaIndex: number,
  s: TraderStateSubaccountSnapshot,
  configs: Map<string, { baseLotsDecimals: number }>,
  marks: Map<string, number>,
): SubaccountRisk {
  const m = s.margin;
  const ec = usd(m?.effectiveCollateral);
  const mm = usd(m?.maintenanceMargin);
  const positions: PositionView[] = s.positions.map((p) => {
    const pm = m?.positions[p.symbol];
    const lots = Number(p.basePositionLots);
    const decimals = configs.get(p.symbol)?.baseLotsDecimals ?? 0;
    const size = Math.abs(lots) / 10 ** decimals;
    const entry = Number(p.entryPriceUsd);
    const notional = Math.abs(usd(pm?.positionValue));
    const mark = marks.get(p.symbol) ?? (size > 0 ? notional / size : entry);
    const liqRaw = pm ? Number(pm.liquidationPrice.ui) : -1;
    const liq = liqRaw > 0 ? liqRaw : null;
    const side = lots >= 0 ? "long" : "short";
    return {
      symbol: p.symbol,
      side,
      sizeLots: String(Math.abs(lots)),
      notionalUsd: notional,
      entryPrice: entry,
      markPrice: mark,
      liqPrice: liq,
      leverage: ec > 0 ? notional / ec : 0,
      unrealizedPnlUsd: (mark - entry) * size * (side === "long" ? 1 : -1),
      maintenanceMarginUsd: pm ? usd(pm.maintenanceMargin) : null,
      distanceToLiq: liq && mark > 0 ? Math.abs(mark - liq) / mark : null,
    };
  });
  positions.sort((a, b) => (a.distanceToLiq ?? Infinity) - (b.distanceToLiq ?? Infinity) || b.notionalUsd - a.notionalUsd);

  return {
    trader: { authority, pdaIndex, subaccountIndex: s.subaccountIndex },
    ts: Date.now(),
    tier: (m && TIER[m.riskTier]) || "Safe",
    score: ec > 0 ? Math.round((mm / ec) * 10_000) / 10 : mm > 0 ? 1000 : 0,
    effectiveCollateralUsd: ec,
    maintenanceMarginUsd: mm,
    positions,
    pLiq: null,
    sigmaDistance: null,
    model: null,
    openOrders: s.orders?.length ?? 0,
    isolated: s.subaccountIndex > 0,
    plan: null,
  };
}

/** Classifies a failed Risk API call. Only a failed connection (or no URL) counts as "offline". */
function failure(err: unknown): PlanFallback {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError") ? { why: "timeout" } : { why: "offline" };
}
const fromStatus = (status: number): PlanFallback => (status === 503 ? { why: "upstream" } : { why: "error", status });

function riskIssueText(f: PlanFallback): string {
  if (f.why === "offline") return "offline";
  if (f.why === "timeout") return "too slow to answer";
  if (f.why === "upstream") return "can't reach Phoenix right now";
  return `error ${f.status}`;
}

/** Pulls P(liq) / σ-distance from the Risk API (Agent C) when it serves live data. */
async function enrichWithRiskEngine(subs: SubaccountRisk[]): Promise<{ engine: TraderView["riskEngine"]; issue?: PlanFallback }> {
  if (!RISK_API_URL) return { engine: "offline", issue: { why: "offline" } };
  if (subs.length === 0) return { engine: "offline" };
  let online = false;
  let issue: PlanFallback | undefined;
  await Promise.all(
    subs.map(async (s) => {
      try {
        const { authority, pdaIndex, subaccountIndex } = s.trader;
        const res = await fetch(`${RISK_API_URL}/risk/${authority}?pda_index=${pdaIndex}&sub=${subaccountIndex}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          issue = fromStatus(res.status);
          return;
        }
        if (res.headers.get("x-ripcord-source") !== "live") return;
        const r = (await res.json()) as RiskSnapshot;
        s.pLiq = r.pLiq;
        s.sigmaDistance = r.sigmaDistance;
        s.model = r.model;
        online = true;
      } catch (err) {
        issue = failure(err);
      }
    }),
  );
  return online ? { engine: "online" } : { engine: "offline", issue };
}

async function planFor(sub: SubaccountRisk, preset: PresetName): Promise<PlanView> {
  const policy = PRESETS[preset];
  let fallback: PlanFallback = { why: "offline" };
  if (RISK_API_URL) {
    try {
      const { authority, pdaIndex, subaccountIndex } = sub.trader;
      const res = await fetch(`${RISK_API_URL}/plan`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ authority, pda_index: pdaIndex, sub: subaccountIndex, policy }),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const plan = (await res.json()) as RescuePlan;
        return { source: res.headers.get("x-ripcord-source") === "live" ? "risk-api" : "fixture", plan };
      }
      fallback = fromStatus(res.status);
    } catch (err) {
      fallback = failure(err);
    }
  }
  // Risk API POST /plan unavailable for this request: labelled local estimate, with the reason.
  return { ...localPlan(sub, policy), fallback };
}

function fixtureView(preset: PresetName): TraderView {
  const f = riskSnapshotFixture as RiskSnapshot;
  const sub: SubaccountRisk = {
    ...f,
    positions: f.positions.map((p) => ({
      ...p,
      maintenanceMarginUsd: f.maintenanceMarginUsd,
      distanceToLiq: p.liqPrice ? Math.abs(p.markPrice - p.liqPrice) / p.markPrice : null,
    })),
    openOrders: 1,
    isolated: false,
    plan: { source: "fixture", plan: rescuePlanFixture as RescuePlan },
  };
  void preset;
  return {
    authority: f.trader.authority,
    pdaIndex: 0,
    ts: f.ts,
    slot: null,
    source: "fixture",
    dataSource: "fixture",
    riskEngine: "fixture",
    exists: true,
    subaccounts: [sub],
    notes: ["Demo data: fixture account, numbers are not real."],
  };
}

function short(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/https?:\/\/\S+/g, "").slice(0, 120).trim();
}
