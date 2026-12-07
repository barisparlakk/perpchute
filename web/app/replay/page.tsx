import type { Metadata } from "next";
import Link from "next/link";
import type { PresetName, ReplayEvent } from "@ripcord/shared";
import { Card } from "@/components/ui/Card";
import { DataBadge } from "@/components/ui/DataBadge";
import { perpSymbol, usd } from "@/lib/format";
import { getReplay, type ReplayData } from "@/lib/replay";

export const metadata: Metadata = { title: "Replay lab" };
export const dynamic = "force-dynamic";

const PRESETS: PresetName[] = ["conservative", "balanced", "aggressive"];
const OUTCOMES = { all: "All", prevented: "Prevented", partial: "Rescued, still liquidated", none: "No rescue possible" } as const;
type Outcome = keyof typeof OUTCOMES;
const PAGE = 25;

/** Shown on "Prevented" rows whose Saved is negative (#35). */
const WORSE_MTM = "Liquidation prevented, but the 4 h mark-to-market was worse than the unrescued path";

function outcomeOf(e: ReplayEvent): Exclude<Outcome, "all"> {
  return e.prevented ? "prevented" : e.rescueSteps.length > 0 ? "partial" : "none";
}

function badgeProps(d: ReplayData) {
  if (d.source === "live")
    return {
      source: "live" as const,
      label: "Replay · real Phoenix data",
      title: d.origin === "risk-api" ? "Replay of real Phoenix liquidations, served by the risk engine" : "Replay of real Phoenix liquidations (committed results)",
    };
  return { source: d.source };
}

export default async function ReplayPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const preset: PresetName = PRESETS.includes(q.preset as PresetName) ? (q.preset as PresetName) : "conservative";
  const outcome: Outcome = q.outcome && q.outcome in OUTCOMES ? (q.outcome as Outcome) : "all";
  const page = Math.max(0, Number(q.page) || 0);

  const [summaries, sel] = await Promise.all([Promise.all(PRESETS.map((p) => getReplay(p))), getReplay(preset, true)]);
  const allFixture = summaries.every((s) => s.origin === "fixture");
  const s = sel.summary;
  const events = sel.events ?? [];
  const href = (o: Partial<{ preset: string; outcome: string; page: number }>) => {
    const p = new URLSearchParams({ preset: o.preset ?? preset, outcome: o.outcome ?? outcome, page: String(o.page ?? 0) });
    return `/replay?${p}#events`;
  };

  return (
    <main className="mx-auto max-w-6xl overflow-x-clip px-4 py-10 sm:py-12">
      <p className="text-chute text-sm font-medium">Replay lab</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">What if PerpChute had been on during past liquidations?</h1>
      <p className="text-mute mt-3 max-w-2xl">
        Every liquidation on Phoenix in a 30-day window, replayed against each preset with the Guard&apos;s own rules: trigger,
        whole-lot steps, step and window caps, cooldown, slippage band and bounty. A rescue counts as prevented only if the
        account was not liquidated afterwards.
      </p>

      {/* Presets */}
      <section className="mt-8 grid gap-3 sm:grid-cols-3">
        {(allFixture ? [summaries[0]] : summaries).map((r) => {
          const active = r.summary.preset === preset;
          return (
            <Link
              key={r.summary.preset}
              href={href({ preset: r.summary.preset, outcome: "all" })}
              className={`min-w-0 rounded-2xl border p-5 transition-colors ${active ? "border-chute bg-chute/5" : "border-line bg-panel hover:border-mute"}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium capitalize">{r.summary.preset}</span>
                <DataBadge {...badgeProps(r)} />
              </div>
              <p className="mt-3 text-3xl font-semibold tabular-nums">{r.summary.preventedPct.toFixed(1)}%</p>
              <p className="text-mute text-sm">
                {r.summary.liquidationsPrevented.toLocaleString("en-US")} of {r.summary.liquidationsInWindow.toLocaleString("en-US")} prevented
              </p>
              {r.extra?.medianKeptFractionPrevented != null && (
                <p className="text-mute mt-1 text-sm">
                  Median position kept: <span className="text-text tabular-nums">{(r.extra.medianKeptFractionPrevented * 100).toFixed(1)}%</span>
                </p>
              )}
            </Link>
          );
        })}
      </section>

      {/* Selected preset */}
      <Card className="mt-6 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">
            <span className="capitalize">{s.preset}</span>
            <span className="text-mute font-normal">
              {" "}· {fmtDate(s.window.from)} – {fmtDate(s.window.to)}
            </span>
          </h2>
          <DataBadge {...badgeProps(sel)} />
        </div>
        {/* Percent and episode counts first (#28); the dollar figures follow. */}
        <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
          <Fact k="Not liquidated within 4h" v={`${s.preventedPct.toFixed(1)}%`} />
          <Fact k="Prevented episodes" v={`${s.liquidationsPrevented.toLocaleString("en-US")} of ${s.liquidationsInWindow.toLocaleString("en-US")}`} />
          <Fact k="Median warning before liquidation" v={sel.extra?.medianLeadMin != null ? `${sel.extra.medianLeadMin.toFixed(0)} min` : "—"} />
          <Fact k="Trigger came too late" v={sel.extra?.tooLate != null ? `${sel.extra.tooLate.toLocaleString("en-US")} episodes` : "—"} />
          <Fact k="Saved for traders (net, 4h)" v={usd(s.usdSaved)} />
          <Fact k="Bounties + slippage" v={usd(s.bountiesPaidUsd + s.slippageCostUsd)} />
        </dl>
        {sel.origin === "fixture" && <p className="text-warn mt-4 text-xs">The replay results are not available, so these are demo numbers.</p>}
      </Card>

      {events.length > 0 && <DailyChart events={events} />}

      {s.byMarket.length > 0 && (
        <Card className="mt-6 p-5 sm:p-6">
          <h2 className="font-medium">By market</h2>
          <ul className="mt-4 space-y-3">
            {[...s.byMarket]
              .sort((a, b) => b.liquidations - a.liquidations)
              .map((m) => {
                const pct = m.liquidations ? (m.prevented / m.liquidations) * 100 : 0;
                return (
                  <li key={m.symbol} className="grid grid-cols-[5.5rem_1fr] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[6rem_1fr_14rem]">
                    <span className="font-medium">{perpSymbol(m.symbol)}</span>
                    <span className="bg-line relative h-2.5 rounded-full" title={`${m.prevented} of ${m.liquidations} prevented`}>
                      <span className="bg-safe absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%` }} />
                    </span>
                    <span className="text-mute col-start-2 tabular-nums sm:col-start-auto sm:text-right">
                      {m.prevented}/{m.liquidations} ({pct.toFixed(0)}%) · {usd(m.usdSaved)} saved
                    </span>
                  </li>
                );
              })}
          </ul>
        </Card>
      )}

      {events.length > 0 && <EventTable events={events} preset={preset} outcome={outcome} page={page} href={href} />}

      <p className="text-mute mt-8 text-xs leading-relaxed">
        Trader ids are pseudonyms. &quot;Saved&quot; compares what the trader kept 4 hours after the trigger with and without the rescue,
        after slippage and bounties. False positives can&apos;t be measured on a set of accounts that were all liquidated, so they are
        not shown. <Link href="/shadow" className="text-chute hover:underline">Try shadow mode on a live trader →</Link>
      </p>
    </main>
  );
}

// ---------- daily chart (server-rendered SVG) ----------

function DailyChart({ events }: { events: ReplayEvent[] }) {
  const days = new Map<number, { prevented: number; partial: number; none: number }>();
  for (const e of events) {
    const d = Math.floor(e.liquidatedAt / 86_400_000);
    const b = days.get(d) ?? { prevented: 0, partial: 0, none: 0 };
    b[outcomeOf(e)]++;
    days.set(d, b);
  }
  const keys = [...days.keys()].sort((a, b) => a - b);
  if (keys.length === 0) return null;
  const first = keys[0];
  const n = keys[keys.length - 1] - first + 1;
  const max = Math.max(...[...days.values()].map((b) => b.prevented + b.partial + b.none));
  const W = 720, H = 180, gap = 2, bw = W / n - gap;
  const y = (v: number) => (v / max) * (H - 4);
  return (
    <Card className="mt-6 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Liquidations per day</h2>
        <div className="text-mute flex flex-wrap gap-3 text-xs">
          <Legend cls="bg-safe" label="Prevented" />
          <Legend cls="bg-warn" label="Rescued, still liquidated" />
          <Legend cls="bg-line" label="No rescue possible" />
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="mt-4 w-full" role="img" aria-label="Liquidations per day by outcome">
        {Array.from({ length: n }, (_, i) => {
          const b = days.get(first + i) ?? { prevented: 0, partial: 0, none: 0 };
          const x = i * (bw + gap);
          const h1 = y(b.prevented), h2 = y(b.partial), h3 = y(b.none);
          return (
            <g key={i}>
              <title>{`${fmtDate((first + i) * 86_400_000)}: ${b.prevented} prevented, ${b.partial} rescued but liquidated, ${b.none} no rescue`}</title>
              <rect x={x} y={H - h1} width={bw} height={h1} fill="var(--color-safe)" />
              <rect x={x} y={H - h1 - h2} width={bw} height={h2} fill="var(--color-warn)" />
              <rect x={x} y={H - h1 - h2 - h3} width={bw} height={h3} fill="var(--color-line)" />
            </g>
          );
        })}
        <text x={0} y={H + 14} fontSize="11" fill="var(--color-mute)">{fmtDate(first * 86_400_000)}</text>
        <text x={W} y={H + 14} fontSize="11" fill="var(--color-mute)" textAnchor="end">{fmtDate(keys[keys.length - 1] * 86_400_000)}</text>
        <text x={W} y={12} fontSize="11" fill="var(--color-mute)" textAnchor="end">max {max}/day</text>
      </svg>
    </Card>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-sm ${cls}`} />
      {label}
    </span>
  );
}

// ---------- events table (server-side filter + paging) ----------

function EventTable({
  events,
  outcome,
  page,
  href,
}: {
  events: ReplayEvent[];
  preset: PresetName;
  outcome: Outcome;
  page: number;
  href: (o: Partial<{ preset: string; outcome: string; page: number }>) => string;
}) {
  const counts = { all: events.length, prevented: 0, partial: 0, none: 0 } as Record<Outcome, number>;
  for (const e of events) counts[outcomeOf(e)]++;
  const list = (outcome === "all" ? events : events.filter((e) => outcomeOf(e) === outcome)).slice().sort((a, b) => b.liquidationLossUsd - a.liquidationLossUsd);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const p = Math.min(page, pages - 1);
  const rows = list.slice(p * PAGE, p * PAGE + PAGE);

  return (
    <section id="events" className="scroll-mt-20">
    <Card className="mt-6 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">Every replayed liquidation</h2>
        <span className="text-mute text-xs">largest loss at stake first</span>
      </div>
      <nav className="mt-4 flex flex-wrap gap-2 text-xs" aria-label="Filter by outcome">
        {(Object.keys(OUTCOMES) as Outcome[]).map((o) => (
          <Link
            key={o}
            href={href({ outcome: o })}
            className={`rounded-full border px-3 py-1 ${o === outcome ? "border-chute text-chute" : "border-line text-mute hover:border-mute"}`}
          >
            {OUTCOMES[o]} · {counts[o].toLocaleString("en-US")}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <p className="text-mute mt-6 text-sm">No liquidations with this outcome.</p>
      ) : (
        <div className="mt-4 -mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-mute text-xs">
              <tr className="border-line border-b">
                <th className="py-2 pr-3 font-normal">Liquidated</th>
                <th className="py-2 pr-3 font-normal">Market</th>
                <th className="py-2 pr-3 font-normal">Trader</th>
                <th className="py-2 pr-3 font-normal">Warning</th>
                <th className="py-2 pr-3 font-normal">Rescue</th>
                <th className="py-2 pr-3 font-normal">Outcome</th>
                <th className="py-2 pr-3 text-right font-normal">At stake</th>
                <th className="py-2 text-right font-normal">Saved</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((e, i) => {
                const o = outcomeOf(e);
                const lead = e.wouldTriggerAt != null ? Math.round((e.liquidatedAt - e.wouldTriggerAt) / 60_000) : null;
                const reduced = 1 - e.rescueSteps.reduce((k, s) => k * (1 - s.reduceFraction), 1);
                return (
                  <tr key={`${e.trader.authority}-${e.liquidatedAt}-${i}`} className="border-line/60 border-b last:border-0">
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDateTime(e.liquidatedAt)}</td>
                    <td className="py-2 pr-3">{perpSymbol(e.symbol)}</td>
                    <td className="text-mute py-2 pr-3 font-mono text-xs">
                      {e.trader.authority.slice(0, 10)}
                      {e.trader.subaccountIndex > 0 ? ` #${e.trader.subaccountIndex}` : ""}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{lead == null ? "—" : lead >= 120 ? `${(lead / 60).toFixed(1)} h` : `${lead} min`}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {e.rescueSteps.length ? `${e.rescueSteps.length} step${e.rescueSteps.length > 1 ? "s" : ""} · ${(reduced * 100).toFixed(0)}%` : "—"}
                    </td>
                    <td className="py-2 pr-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs whitespace-nowrap ${o === "prevented" ? "bg-safe/15 text-safe" : o === "partial" ? "bg-warn/15 text-warn" : "bg-line text-mute"}`}>
                        {o === "prevented" ? "Prevented" : o === "partial" ? "Still liquidated" : "No rescue"}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-right">{usd(e.liquidationLossUsd, 2)}</td>
                    {o === "prevented" && e.usdSaved < 0 ? (
                      <td className="text-label py-2 text-right whitespace-nowrap" title={WORSE_MTM}>
                        {usd(e.usdSaved, 2)}
                        <sup aria-hidden className="ml-0.5">†</sup>
                        <span className="sr-only"> ({WORSE_MTM})</span>
                      </td>
                    ) : (
                      <td className={`py-2 text-right ${e.usdSaved > 0 ? "text-safe" : "text-mute"}`}>{usd(e.usdSaved, 2)}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.some((e) => outcomeOf(e) === "prevented" && e.usdSaved < 0) && (
            <p className="text-label mt-3 text-xs">† {WORSE_MTM}.</p>
          )}
        </div>
      )}

      {pages > 1 && (
        <div className="text-mute mt-4 flex items-center justify-between text-sm">
          {p > 0 ? <Link href={href({ page: p - 1 })} className="hover:text-text">← Previous</Link> : <span />}
          <span className="text-xs">
            Page {p + 1} of {pages}
          </span>
          {p < pages - 1 ? <Link href={href({ page: p + 1 })} className="hover:text-text">Next →</Link> : <span />}
        </div>
      )}
    </Card>
    </section>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-mute text-xs">{k}</dt>
      <dd className="mt-1 text-lg tabular-nums">{v}</dd>
    </div>
  );
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtDateTime = (ms: number) =>
  new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";
