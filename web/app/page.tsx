import Link from "next/link";
import type { ReactNode } from "react";
import { PRESETS, type RiskSnapshot } from "@ripcord/shared";
import { DataBadge } from "@/components/ui/DataBadge";
import { Gauge } from "@/components/ui/Gauge";
import { Readout, ReadoutRows, Status } from "@/components/ui/Readout";
import { ScoreTape } from "@/components/ui/ScoreTape";
import { TierPill } from "@/components/ui/TierPill";
import { perpSymbol, shortAddr, usd } from "@/lib/format";
import { getReplay, type ReplayData } from "@/lib/replay";
import { getAtRisk } from "@/lib/riskApi";

export const revalidate = 30;

const TRIGGER = PRESETS.conservative.triggerScore; // 700: the preset the replay headline uses
const LIQUIDATION_SCORE = 1000;

/**
 * Share of all 2,771 conservative-preset episodes still open 12h after the trigger (D-013).
 * INTEGRATION: not in ReplaySummary or `extra` yet; ask Agent C to expose it (e.g. extra.stillOpenPct.h12h).
 * Shown only next to the exact result set it was computed from.
 */
const STILL_OPEN_12H_PCT = 33.2;
const STILL_OPEN_12H_EPISODES = 2771;

export default async function Home() {
  const [atRisk, replay] = await Promise.all([getAtRisk(8), getReplay("conservative")]);
  const s = replay.summary;
  const has12h = replay.origin !== "fixture" && s.preset === "conservative" && s.liquidationsInWindow === STILL_OPEN_12H_EPISODES;
  const lead = atRisk.source === "live" ? riskiest(atRisk.data) : null;

  return (
    <main>
      {/* Hero: the live instrument */}
      <section aria-labelledby="hero-h" className="border-line border-b">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 pt-14 pb-16 sm:px-6 md:pt-20 md:pb-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:items-center lg:gap-16">
          <div>
            <h1 id="hero-h" className="enter max-w-[13ch] text-[2.75rem] leading-[1.02] font-medium tracking-[-0.025em] sm:text-6xl">
              Liquidation rescue for Phoenix perps
            </h1>
            <p className="enter text-mute mt-6 max-w-[34rem] text-lg leading-relaxed" style={{ ["--i" as string]: 1 }}>
              Before Phoenix liquidates your position, PerpChute cancels the orders that add risk or trims just enough of it to get
              back under your trigger. You keep the trade, and your funds never leave Phoenix.
            </p>
            <div className="enter mt-9 flex flex-wrap gap-3" style={{ ["--i" as string]: 2 }}>
              <Link href="/protect" className="btn btn-primary">
                Protect an account
              </Link>
              <Link href="/shadow" className="btn btn-quiet">
                Check any trader
              </Link>
            </div>
          </div>

          {lead ? <AccountInstrument snap={lead} /> : <ReplayInstrument replay={replay} has12h={has12h} />}
        </div>
      </section>

      {/* Closest to liquidation */}
      <section aria-labelledby="risk-h" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="risk-h" className="text-3xl font-medium tracking-[-0.015em]">
              Closest to liquidation on Phoenix
            </h2>
            <p className="text-mute mt-2 max-w-xl">
              Phoenix traders on the PerpChute watchlist, ranked by the chance of liquidation in the next hour. Score 1000 is where
              Phoenix liquidates.
            </p>
          </div>
          <DataBadge source={atRisk.source} />
        </div>
        <AtRiskTable items={atRisk.data.slice(0, 6)} />
      </section>

      {/* How it works */}
      <section aria-labelledby="how-h" className="border-line border-y">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 id="how-h" className="text-3xl font-medium tracking-[-0.015em]">
            How a rescue works
          </h2>
          <ol className="border-line mt-10 grid border-t md:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step.title} className={`border-line pt-6 pb-2 md:pr-8 ${i > 0 ? "max-md:mt-8 max-md:border-t md:border-l md:pl-8" : ""}`}>
                <span className="readout text-chute text-sm">{i + 1}</span>
                <h3 className="mt-3 text-lg font-medium">{step.title}</h3>
                <p className="text-mute mt-2 leading-relaxed">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Replay proof */}
      <ReplayProof replay={replay} has12h={has12h} />

      {/* Close */}
      <section aria-labelledby="close-h" className="border-line border-t">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-20 sm:px-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-end">
          <h2 id="close-h" className="text-4xl leading-[1.08] font-medium tracking-[-0.02em] sm:text-5xl">
            Liquidators get paid when you lose. Rescuers get paid when you don&apos;t.
          </h2>
          <div>
            <p className="text-mute leading-relaxed">
              A rescuer earns its bounty from your prepaid escrow only when the Guard confirms your account came out safer.
            </p>
            <Link href="/protect" className="btn btn-primary mt-6">
              Protect an account
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

const STEPS = [
  {
    title: "Delegate the position, not the funds",
    body: "One signature makes a PerpChute Guard your Phoenix position authority. It can cancel orders and place reduce-only orders. It can't withdraw.",
  },
  {
    title: "Rescuers watch your margin",
    body: "Anyone can run a rescuer. When your margin score crosses your trigger, the first rescuer to act sends the rescue.",
  },
  {
    title: "The Guard checks before it pays",
    body: "In one transaction the Guard confirms the risk, acts, confirms you are safer and pays a small bounty. If any check fails, nothing happens.",
  },
];

// ---------- hero instruments ----------

function InstrumentFrame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <figure aria-label={label} className="border-line bg-panel enter relative rounded-lg border p-5 sm:p-7" style={{ ["--i" as string]: 1 }}>
      {children}
    </figure>
  );
}

function AccountInstrument({ snap }: { snap: RiskSnapshot }) {
  const p = [...snap.positions].sort((a, b) => distance(a) - distance(b))[0];
  const dist = p ? distance(p) : Infinity;
  const above = snap.score >= TRIGGER;
  const p4h = snap.pLiq.h4h;
  return (
    <InstrumentFrame label="Live margin reading of the riskiest watched Phoenix account">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label-inst">Highest score on the watchlist</p>
          <p className="readout mt-1.5 text-sm">
            {shortAddr(snap.trader.authority)}
            {p && (
              <span className="text-mute">
                {" "}
                · {perpSymbol(p.symbol)} {p.side} {p.leverage.toFixed(1)}×
              </span>
            )}
          </p>
        </div>
        <DataBadge source="live" />
      </div>

      <Gauge
        className="mx-auto mt-2 max-w-[480px]"
        min={0}
        max={LIQUIDATION_SCORE}
        value={Math.min(snap.score, LIQUIDATION_SCORE)}
        majorStep={250}
        minorStep={50}
        labelStep={250}
        bands={[{ from: 900, to: 1000, tone: "danger" }]}
        marks={[{ value: TRIGGER, label: `Trigger ${TRIGGER}` }]}
        title={`Margin score ${Math.round(snap.score)} of ${LIQUIDATION_SCORE}; the conservative trigger is ${TRIGGER}`}
      />

      <div className="mt-2 grid grid-cols-2 items-end gap-6">
        <Readout size="xl" value={Math.round(snap.score)} label={`Margin score · liq at ${LIQUIDATION_SCORE}`} tone={above ? "chute" : "text"} />
        <Readout size="lg" value={pctText(p4h)} unit="%" label="P(liq) · next 4h" className="text-right" />
      </div>

      <ReadoutRows
        className="mt-6"
        rows={[
          { label: "Liq distance", value: Number.isFinite(dist) ? `−${(dist * 100).toFixed(2)}%` : "—", tone: dist < 0.05 ? "danger" : "text" },
          { label: "Trigger", value: `score > ${TRIGGER}` },
          { label: "Position", value: p ? usd(p.notionalUsd) : "—" },
        ]}
      />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <Status tone={above ? "chute" : "mute"}>{above ? "Above trigger" : "Watching"}</Status>
        <Link href={`/shadow/${snap.trader.authority}`} className="btn btn-signal">
          Simulate the rescue
        </Link>
      </div>
      <p className="label-inst text-faint mt-4 normal-case tracking-normal">
        Read {timeUtc(snap.ts)} UTC · positions over $100 · shadow mode, nothing is sent
      </p>
    </InstrumentFrame>
  );
}

function ReplayInstrument({ replay, has12h }: { replay: ReplayData; has12h: boolean }) {
  const s = replay.summary;
  const x = replay.extra;
  return (
    <InstrumentFrame label="Replay of real Phoenix liquidations with the conservative preset">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label-inst">Replay · conservative preset</p>
          <p className="readout mt-1.5 text-sm">
            {s.liquidationsInWindow.toLocaleString("en-US")} liquidations <span className="text-mute">· {windowText(s.window)}</span>
          </p>
        </div>
        <ReplayBadge replay={replay} />
      </div>

      <Gauge
        className="mx-auto mt-2 max-w-[480px]"
        min={0}
        max={100}
        value={s.preventedPct}
        majorStep={25}
        minorStep={5}
        labelStep={25}
        format={(v) => `${v}`}
        marks={has12h ? [{ value: STILL_OPEN_12H_PCT, label: "12h", tone: "mute" }] : []}
        title={`${s.preventedPct.toFixed(1)} percent of replayed liquidations were not liquidated within 4 hours of the trigger`}
      />

      <div className="mt-2 grid grid-cols-2 items-end gap-6">
        <Readout size="xl" value={s.preventedPct.toFixed(1)} unit="%" label="Not liquidated within 4h" tone="chute" />
        {has12h ? (
          <Readout size="lg" value={STILL_OPEN_12H_PCT.toFixed(1)} unit="%" label="Still open after 12h" className="text-right" />
        ) : (
          <Readout size="lg" value={s.liquidationsPrevented.toLocaleString("en-US")} label="Episodes" className="text-right" />
        )}
      </div>

      <ReadoutRows
        className="mt-6"
        rows={[
          { label: "Trigger", value: `score > ${TRIGGER}` },
          ...(x?.medianLeadMin != null ? [{ label: "Median warning", value: `${x.medianLeadMin.toFixed(1)} min` }] : []),
          ...(x?.tooLate != null ? [{ label: "Triggered too late", value: x.tooLate.toLocaleString("en-US") }] : []),
        ]}
      />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <Status tone="mute">No watched account near liquidation now</Status>
        <Link href="/replay" className="btn btn-signal">
          Open the replay lab
        </Link>
      </div>
    </InstrumentFrame>
  );
}

function ReplayBadge({ replay }: { replay: ReplayData }) {
  if (replay.source !== "live") return <DataBadge source={replay.source} />;
  return <DataBadge source="live" label="Real liquidations" title="Replayed on real Phoenix liquidation records (backtest, not a live feed)" />;
}

// ---------- at-risk table ----------

function AtRiskTable({ items }: { items: RiskSnapshot[] }) {
  if (items.length === 0) {
    return (
      <div className="border-line mt-8 flex flex-col gap-4 rounded-lg border border-dashed p-8 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-mute">No account on the watchlist has a reading right now. The scanner refreshes every minute.</p>
        <Link href="/shadow" className="btn btn-quiet">
          Check any trader
        </Link>
      </div>
    );
  }
  return (
    <div className="mt-8">
      <div className="label-inst border-line hidden grid-cols-[9rem_minmax(0,1fr)_6.5rem_6.5rem_7rem_2rem] gap-6 border-b pb-3 md:grid">
        <span>Account</span>
        <span>Margin score</span>
        <span className="text-right">P(liq) · 1h</span>
        <span className="text-right">Liq dist</span>
        <span>Tier</span>
        <span />
      </div>
      <ul>
        {items.map((s) => {
          const p = [...s.positions].sort((a, b) => distance(a) - distance(b))[0];
          const d = p ? distance(p) : Infinity;
          return (
            <li key={`${s.trader.authority}-${s.trader.pdaIndex}-${s.trader.subaccountIndex}`} className="border-line border-b">
              <Link
                href={`/shadow/${s.trader.authority}`}
                className="group hover:bg-panel grid grid-cols-2 items-center gap-x-6 gap-y-3 py-4 transition-colors duration-150 md:grid-cols-[9rem_minmax(0,1fr)_6.5rem_6.5rem_7rem_2rem] md:px-0"
              >
                <span className="min-w-0">
                  <span className="readout block text-sm">{shortAddr(s.trader.authority)}</span>
                  {p && (
                    <span className="text-mute mt-0.5 block truncate text-xs">
                      {perpSymbol(p.symbol)} {p.side} · {usd(p.notionalUsd)}
                    </span>
                  )}
                </span>
                <span className="justify-self-end md:hidden">
                  <TierPill tier={s.tier} />
                </span>
                <ScoreTape className="col-span-2 md:col-span-1" score={s.score} trigger={TRIGGER} max={LIQUIDATION_SCORE} />
                <span className="readout text-sm md:text-right">
                  <span className="label-inst mr-2 md:hidden">P(liq) 1h</span>
                  {pctText(s.pLiq.h1h)}%
                </span>
                <span className={`readout text-right text-sm ${d < 0.05 ? "text-danger" : ""}`}>
                  <span className="label-inst mr-2 md:hidden">Liq dist</span>
                  {Number.isFinite(d) ? `−${(d * 100).toFixed(1)}%` : "—"}
                </span>
                <span className="hidden md:block">
                  <TierPill tier={s.tier} />
                </span>
                <span aria-hidden className="text-mute group-hover:text-chute hidden text-right transition-colors md:block">
                  ›
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- replay proof ----------

function ReplayProof({ replay, has12h }: { replay: ReplayData; has12h: boolean }) {
  const s = replay.summary;
  const total = s.liquidationsInWindow;
  const kept4h = s.preventedPct;
  return (
    <section aria-labelledby="replay-h" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="replay-h" className="text-3xl font-medium tracking-[-0.015em]">
            Replayed on {total.toLocaleString("en-US")} real liquidations
          </h2>
          <p className="text-mute mt-2 max-w-2xl">
            We ran the Guard&apos;s rules over every Phoenix liquidation from {windowText(s.window)}, with the conservative preset
            (trigger at score {TRIGGER}, at most 75% of a position trimmed per day).
          </p>
        </div>
        <ReplayBadge replay={replay} />
      </div>

      {/* Outcome tape: the whole set as one scale */}
      <div className="mt-10" role="img" aria-label={`${kept4h.toFixed(1)}% not liquidated within 4 hours${has12h ? `, ${STILL_OPEN_12H_PCT}% still open after 12 hours` : ""}`}>
        <div className="bg-line relative h-3 overflow-hidden rounded-sm">
          <div className="bg-chute/35 absolute inset-y-0 left-0" style={{ width: `${kept4h}%` }} />
          {has12h && <div className="bg-chute absolute inset-y-0 left-0" style={{ width: `${STILL_OPEN_12H_PCT}%` }} />}
        </div>
        <div className="readout text-faint mt-2 flex justify-between text-[11px]">
          <span>0</span>
          <span>{total.toLocaleString("en-US")} episodes</span>
        </div>
      </div>

      <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
        {has12h && (
          <div>
            <dd className="readout text-chute text-4xl">
              {STILL_OPEN_12H_PCT.toFixed(1)}
              <span className="text-mute ml-1 text-base">%</span>
            </dd>
            <dt className="text-mute mt-2 text-sm">still open 12 hours after the trigger</dt>
          </div>
        )}
        <div>
          <dd className="readout text-4xl">
            {kept4h.toFixed(1)}
            <span className="text-mute ml-1 text-base">%</span>
          </dd>
          <dt className="text-mute mt-2 text-sm">
            not liquidated within 4 hours ({s.liquidationsPrevented.toLocaleString("en-US")} of {total.toLocaleString("en-US")})
          </dt>
        </div>
        {replay.extra?.medianKeptFractionPrevented != null && (
          <div>
            <dd className="readout text-4xl">
              {(replay.extra.medianKeptFractionPrevented * 100).toFixed(0)}
              <span className="text-mute ml-1 text-base">%</span>
            </dd>
            <dt className="text-mute mt-2 text-sm">of the position kept, median, where it held</dt>
          </div>
        )}
        <div>
          <dd className="readout text-4xl">{usd(s.bountiesPaidUsd)}</dd>
          <dt className="text-mute mt-2 text-sm">paid to rescuers in bounties</dt>
        </div>
      </dl>

      <Link href="/replay" className="link-inst mt-10 inline-flex h-11 items-center text-sm">
        See every replayed liquidation
      </Link>
    </section>
  );
}

// ---------- helpers ----------

function distance(p: RiskSnapshot["positions"][number]): number {
  if (p.liqPrice == null || p.markPrice <= 0) return Infinity;
  return Math.abs(p.markPrice - p.liqPrice) / p.markPrice;
}

/** Probability as a percent with one decimal; "<0.1" instead of a flat 0.0 the model never means. */
const pctText = (p: number) => (p < 0.001 ? "<0.1" : (p * 100).toFixed(1));

/** Hero account: highest margin score among positions worth at least $100 (dust accounts read as noise). */
function riskiest(items: RiskSnapshot[]): RiskSnapshot | null {
  const real = items.filter((s) => s.positions.some((p) => p.notionalUsd >= 100));
  return real.sort((a, b) => b.score - a.score)[0] ?? null;
}

function timeUtc(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19);
}

function windowText(w: { from: number; to: number }): string {
  const f = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${f(w.from)} to ${f(w.to)}`;
}
