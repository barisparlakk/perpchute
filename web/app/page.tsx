import Link from "next/link";
import type { ReactNode } from "react";
import type { RiskSnapshot } from "@ripcord/shared";
import { CockpitTour, PullButton } from "@/components/cockpit/CockpitTour";
import type { CockpitAccount, CockpitData, CockpitRescue } from "@/components/cockpit/types";
import {
  AccountInstrument,
  distance,
  pctText,
  ReplayBadge,
  ReplayInstrument,
  riskiest,
  STILL_OPEN_12H_EPISODES,
  STILL_OPEN_12H_PCT,
  TRIGGER,
  windowText,
} from "@/components/landing/Instruments2D";
import { DataBadge } from "@/components/ui/DataBadge";
import { perpSymbol, shortAddr, usd } from "@/lib/format";
import { phoenix } from "@/lib/phoenix";
import { getReplay } from "@/lib/replay";
import { recordedEvents } from "@/lib/rescues";
import { getAtRisk } from "@/lib/riskApi";

export const revalidate = 30;

let horizonCache: { at: number; v: Promise<number[]> } | undefined;
/** Last 7 days of hourly SOL closes from Phoenix, for the skyline outside the cockpit. Cached 10 min. */
function solHorizon(): Promise<number[]> {
  if (horizonCache && Date.now() - horizonCache.at < 10 * 60_000) return horizonCache.v;
  const v = Promise.race([
    phoenix()
      .api.candles()
      .getCandles("SOL", { timeframe: "1h", limit: 168 })
      .then((cs) => cs.sort((a, b) => a.time - b.time).map((c) => c.close)),
    new Promise<number[]>((r) => setTimeout(() => r([]), 3000)),
  ]).catch(() => [] as number[]);
  horizonCache = { at: Date.now(), v };
  return v;
}

function toAccount(s: RiskSnapshot): CockpitAccount {
  const p = [...s.positions].sort((a, b) => distance(a) - distance(b))[0];
  const d = p ? distance(p) : Infinity;
  return {
    authority: s.trader.authority,
    short: shortAddr(s.trader.authority),
    market: p ? `${perpSymbol(p.symbol)} ${p.side}` : "no position",
    score: s.score,
    pLiq4h: s.pLiq.h4h,
    pLiq1h: s.pLiq.h1h,
    liqDistPct: Number.isFinite(d) ? d * 100 : null,
    leverage: p?.leverage ?? 0,
    notionalUsd: p?.notionalUsd ?? 0,
    tier: s.tier,
  };
}

export default async function Home() {
  const [atRisk, replay, recorded, horizon] = await Promise.all([getAtRisk(12), getReplay("conservative"), recordedEvents(), solHorizon()]);
  const s = replay.summary;
  const has12h = replay.origin !== "fixture" && s.preset === "conservative" && s.liquidationsInWindow === STILL_OPEN_12H_EPISODES;
  const lead = atRisk.source === "live" ? riskiest(atRisk.data) : null;

  // Accounts for the panel: real positions first (dust under $100 reads as noise), riskiest first.
  const watched = atRisk.data
    .filter((x) => x.positions.some((p) => p.notionalUsd >= 100))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  const rescueTrader = recorded?.[0]?.trader?.authority ?? null;
  const rescues: CockpitRescue[] = (recorded ?? [])
    .filter((e) => e.trader?.authority === rescueTrader)
    .slice(0, 2)
    .map((e) => ({
      kind: e.kind,
      market: perpSymbol(e.symbol),
      preScore: e.preScore!,
      postScore: e.postScore!,
      bountyUsdc: Number(e.bountyUsdcAtoms) / 1e6,
      sizeLots: e.sizeLots,
    }));

  const data: CockpitData = {
    trigger: TRIGGER,
    accountsSource: atRisk.source,
    accounts: watched.map(toAccount),
    rescues,
    rescueTrader,
    replay: {
      episodes: s.liquidationsInWindow,
      notLiq4hPct: s.preventedPct,
      stillOpen12hPct: has12h ? STILL_OPEN_12H_PCT : null,
      tooLate: replay.extra?.tooLate ?? null,
      medianWarningMin: replay.extra?.medianLeadMin ?? null,
      windowText: windowText(s.window),
      real: replay.source === "live",
    },
    horizon,
  };

  const poster = (
    <div className="mx-auto flex h-full max-w-6xl items-center justify-end px-4 max-md:items-start max-md:justify-center max-md:pt-6 sm:px-6">
      {/* Phones: a dim, small backdrop above the hero copy, never behind the heading. */}
      <div className="w-full max-w-[560px] max-md:origin-top max-md:scale-[0.46] max-md:opacity-60">
        {lead ? <AccountInstrument snap={lead} /> : <ReplayInstrument replay={replay} has12h={has12h} />}
      </div>
    </div>
  );

  const totalBounty = rescues.reduce((a, r) => a + r.bountyUsdc, 0);

  return (
    <main>
      <CockpitTour data={data} poster={poster}>
        {/* 0 · hero */}
        <Station index={0} labelledBy="hero-h">
          <h1 id="hero-h" className="text-balance enter max-w-[13ch] text-[2.4rem] leading-[1.0] font-semibold tracking-[-0.045em] sm:text-6xl">
            Liquidation rescue for Phoenix perps
          </h1>
          <p className="enter text-mute mt-6 max-w-[30rem] text-lg leading-relaxed" style={{ ["--i" as string]: 1 }}>
            Before Phoenix liquidates your position, PerpChute cancels the orders that add risk or trims just enough of it to get back
            under your trigger. You keep the trade, and your funds never leave Phoenix.
          </p>
          <div className="enter mt-9 flex flex-wrap gap-3" style={{ ["--i" as string]: 2 }}>
            <Link href="/protect" className="btn btn-primary">
              Protect an account
            </Link>
            <Link href="/shadow" className="btn btn-quiet bg-ink/60">
              Check any trader
            </Link>
          </div>
          <p className="enter text-mute mt-10 flex flex-wrap items-center gap-3 text-sm" style={{ ["--i" as string]: 3 }}>
            {atRisk.source === "live" && data.accounts[0] ? <DataBadge source={atRisk.source} /> : <ReplayBadge replay={replay} />}
            {atRisk.source !== "live" && atRisk.source !== replay.source && <DataBadge source={atRisk.source} />}
            {atRisk.source === "live" && data.accounts[0] ? (
              <span>
                Panel reading: <span className="readout text-text">{data.accounts[0].short}</span>, {data.accounts[0].market}, margin
                score <span className="readout text-text">{Math.round(data.accounts[0].score)}</span> of 1000
              </span>
            ) : (
              <span>
                {data.accounts.length === 0 ? "No account on the watchlist right now." : "The watchlist is on demo data."} The panel reads the
                replay of <span className="readout text-text">{data.replay.episodes.toLocaleString("en-US")}</span> liquidations.
              </span>
            )}
          </p>
        </Station>

        {/* 1 · at risk */}
        <Station index={1} labelledBy="risk-h">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="risk-h" className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
              Closest to liquidation on Phoenix
            </h2>
          </div>
          <p className="text-mute mt-4 max-w-[30rem] leading-relaxed">
            {data.accounts.length > 0
              ? "The panel cycles through the Phoenix accounts on the PerpChute watchlist with the highest margin score."
              : "When the watchlist has readings, the panel cycles through the accounts with the highest margin score. Until then it shows the replay."}{" "}
            Phoenix liquidates at 1000; the conservative preset steps in above {TRIGGER}.
          </p>
          <div className="border-line bg-ink/80 mt-7 max-w-[30rem] rounded-lg border">
            <div className="label-inst border-line flex items-center justify-between border-b px-4 py-2.5">
              <span>Watchlist</span>
              <DataBadge source={atRisk.source} />
            </div>
            {data.accounts.length === 0 ? (
              <p className="text-mute px-4 py-5 text-sm">No account on the watchlist has a reading right now.</p>
            ) : (
              <ul>
                {data.accounts.slice(0, 4).map((a) => (
                  <li key={a.authority} className="border-line border-b last:border-b-0">
                    <Link href={`/shadow/${a.authority}`} className="hover:bg-panel grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-3 transition-colors">
                      <span className="min-w-0">
                        <span className="readout block text-sm">{a.short}</span>
                        <span className="text-mute block truncate text-xs">
                          {a.market} · {usd(a.notionalUsd)}
                        </span>
                      </span>
                      <span className={`readout text-sm ${a.score >= TRIGGER ? "text-chute" : ""}`}>{Math.round(a.score)}</span>
                      <span className="readout text-mute w-16 text-right text-sm">{pctText(a.pLiq1h)}% 1h</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Station>

        {/* 2 · rescue */}
        <Station index={2} labelledBy="rescue-h">
          <h2 id="rescue-h" className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
            A rescue, recorded on a mainnet fork
          </h2>
          <p className="text-mute mt-4 max-w-[30rem] leading-relaxed">
            The Guard holds your Phoenix position authority: it can cancel orders and place reduce-only orders, never withdraw. When the
            score crosses the trigger, a rescuer pulls the cord, the Guard checks you came out safer, then pays the bounty.
          </p>
          {rescues.length > 0 && (
            <ol className="border-line bg-ink/80 mt-7 max-w-[30rem] rounded-lg border">
              {rescues.map((r, i) => (
                <li key={i} className="border-line flex items-baseline justify-between gap-4 border-b px-4 py-3 text-sm last:border-b-0">
                  <span>
                    <span className="readout text-chute mr-3">{i + 1}</span>
                    {r.kind === "CancelRiskIncreasing" ? "Risky orders cancelled" : `Trimmed ${r.sizeLots} lots`}, {r.market}
                  </span>
                  <span className="readout whitespace-nowrap">
                    {r.preScore} → <span className="text-safe">{r.postScore}</span>
                  </span>
                </li>
              ))}
              <li className="text-mute flex justify-between px-4 py-3 text-sm">
                <span>Bounty paid from escrow</span>
                <span className="readout text-text">{totalBounty.toFixed(2)} USDC</span>
              </li>
            </ol>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-4">
            <PullButton />
            <Link href="/rescuers" className="link-inst text-sm">
              See the rescuer leaderboard
            </Link>
          </div>
        </Station>

        {/* 3 · replay */}
        <Station index={3} labelledBy="replay-h">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="replay-h" className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
              Replayed on {s.liquidationsInWindow.toLocaleString("en-US")} real liquidations
            </h2>
          </div>
          <p className="text-mute mt-4 max-w-[30rem] leading-relaxed">
            The Guard&apos;s rules over every Phoenix liquidation from {windowText(s.window)}, conservative preset: trigger at {TRIGGER},
            at most 75% of a position trimmed per day.
          </p>
          <dl className="mt-7 grid max-w-[30rem] grid-cols-2 gap-6">
            <div>
              <dd className="readout text-chute text-5xl">
                {s.preventedPct.toFixed(1)}
                <span className="text-mute ml-1 text-lg">%</span>
              </dd>
              <dt className="text-mute mt-2 text-sm">not liquidated within 4 hours</dt>
            </div>
            {has12h && (
              <div>
                <dd className="readout text-5xl">
                  {STILL_OPEN_12H_PCT.toFixed(1)}
                  <span className="text-mute ml-1 text-lg">%</span>
                </dd>
                <dt className="text-mute mt-2 text-sm">still open 12 hours after the trigger</dt>
              </div>
            )}
          </dl>
          <div className="mt-7 flex flex-wrap items-center gap-4">
            <ReplayBadge replay={replay} />
            <Link href="/replay" className="link-inst text-sm">
              See every replayed liquidation
            </Link>
          </div>
        </Station>
      </CockpitTour>

      {/* How it works */}
      <section aria-labelledby="how-h" className="border-line bg-ink relative border-y">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 id="how-h" className="text-balance text-3xl font-semibold tracking-[-0.035em]">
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

      {/* Close */}
      <section aria-labelledby="close-h" className="bg-ink relative">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-20 sm:px-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-end">
          <h2 id="close-h" className="text-balance text-4xl leading-[1.05] font-semibold tracking-[-0.04em] sm:text-5xl">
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

function Station({ index, labelledBy, children }: { index: number; labelledBy: string; children: ReactNode }) {
  return (
    <section
      data-station={index}
      aria-labelledby={labelledBy}
      className={`flex items-end md:items-center ${index === 0 ? "min-h-[100svh]" : "min-h-[115svh]"}`}
    >
      <div className="mx-auto w-full max-w-6xl px-4 pt-24 pb-14 sm:px-6 md:py-24">
        <div className="max-w-[32rem]">{children}</div>
      </div>
    </section>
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
