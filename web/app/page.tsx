import Link from "next/link";
import { PRESETS, type RiskSnapshot } from "@ripcord/shared";
import {
  AccountInstrument,
  distance,
  pctText,
  ReplayBadge,
  ReplayInstrument,
  riskiest,
  stillOpen12h,
  TRIGGER,
  windowText,
} from "@/components/landing/Instruments2D";
import { DataBadge, type DataSource } from "@/components/ui/DataBadge";
import { perpSymbol, shortAddr, usd } from "@/lib/format";
import { getReplay } from "@/lib/replay";
import { recordedEvents } from "@/lib/rescues";
import { getAtRisk } from "@/lib/riskApi";

export const revalidate = 30;

/** One watchlist row: the position closest to its liquidation price. */
function watchRow(s: RiskSnapshot) {
  const p = [...s.positions].sort((a, b) => distance(a) - distance(b))[0];
  return {
    authority: s.trader.authority,
    short: shortAddr(s.trader.authority),
    market: p ? `${perpSymbol(p.symbol)} ${p.side}` : "no position",
    notionalUsd: p?.notionalUsd ?? 0,
    score: s.score,
    pLiq1h: s.pLiq.h1h,
  };
}

export default async function Home() {
  const [atRisk, replay, recorded] = await Promise.all([getAtRisk(12), getReplay("conservative"), recordedEvents()]);
  const s = replay.summary;
  const open12h = stillOpen12h(replay);
  const lead = atRisk.source === "live" ? riskiest(atRisk.data) : null;

  // Real positions first (dust under $100 reads as noise), riskiest first.
  const watched = atRisk.data
    .filter((x) => x.positions.some((p) => p.notionalUsd >= 100))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(watchRow);

  const rescueTrader = recorded?.[0]?.trader?.authority ?? null;
  const rescues = (recorded ?? [])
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
  const totalBounty = rescues.reduce((a, r) => a + r.bountyUsdc, 0);

  return (
    <main className="overflow-x-clip">
      {/* Hero: centred on the dawn glow, the four numbers sit on the light (issue #28). */}
      <section aria-labelledby="hero-h" className="dawn relative overflow-hidden">
        <div className="mx-auto flex max-w-6xl flex-col items-center px-4 pt-20 pb-14 text-center sm:px-6 sm:pt-28">
          <p className="enter eyebrow">
            <span aria-hidden className="bg-safe h-1.5 w-1.5 rounded-full shadow-[0_0_8px_var(--color-safe)]" />
            Liquidation rescue for Phoenix perps on Solana
          </p>
          <h1
            id="hero-h"
            className="enter mt-7 text-[2.6rem] leading-[1.02] font-bold tracking-[-0.045em] text-balance sm:text-6xl lg:text-[4.6rem]"
            style={{ ["--i" as string]: 1 }}
          >
            Sleep through the crash. <span className="text-sky sm:block">Wake up with your position.</span>
          </h1>
          <p className="enter text-mute mt-6 max-w-[36rem] text-lg leading-relaxed" style={{ ["--i" as string]: 2 }}>
            Before Phoenix liquidates your position, PerpChute cancels the orders that add risk or trims just enough of it to get back
            under your trigger. You keep the trade, and your funds never leave Phoenix.
          </p>
          <div className="enter mt-9 flex flex-wrap justify-center gap-3" style={{ ["--i" as string]: 3 }}>
            <Link href="/protect" className="btn btn-primary">
              Protect an account
            </Link>
            <Link href="/replay" className="btn btn-light">
              See the replay
            </Link>
          </div>

          <dl className="enter mt-20 grid w-full grid-cols-2 gap-3 text-left sm:mt-28 lg:grid-cols-4" style={{ ["--i" as string]: 4 }}>
            {NUMBERS(s).map((x) => (
              <div key={x.k} className="glass flex flex-col-reverse justify-end px-4 py-4 sm:px-6 sm:py-5">
                <dt className="text-mute mt-1.5 text-[13px] leading-snug sm:text-sm">{x.k}</dt>
                <dd className="text-2xl font-bold tracking-[-0.03em] sm:text-3xl">{x.v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-mute mt-5 flex flex-wrap items-center justify-center gap-3 text-sm">
            <ReplayBadge replay={replay} />
            <span>
              Replay of <span className="readout text-text">{s.liquidationsInWindow.toLocaleString("en-US")}</span> Phoenix liquidations,{" "}
              {windowText(s.window)}.
            </span>
          </p>
        </div>
      </section>

      {/* At risk now: only when the watchlist has rows, so an empty feed never shows as a broken panel (#28). */}
      {watched.length > 0 && (
        <section aria-labelledby="risk-h" className="relative">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 py-24 sm:px-6 md:grid-cols-2 md:items-center">
            <div>
              <h2 id="risk-h" className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
                Closest to liquidation on Phoenix
              </h2>
              <p className="text-mute mt-4 leading-relaxed">
                The Phoenix accounts on the PerpChute watchlist with the highest margin score. Phoenix liquidates at 1000; the conservative
                preset steps in above {TRIGGER}.
              </p>
              {lead && <WatchList rows={watched} source={atRisk.source} className="mt-7" />}
              <Link href="/shadow" className="link-inst mt-5 inline-block text-sm">
                Check any trader in shadow mode
              </Link>
            </div>
            {lead ? <AccountInstrument snap={lead} /> : <WatchList rows={watched} source={atRisk.source} />}
          </div>
        </section>
      )}

      {/* A recorded rescue: copy left, the rescue card right. */}
      <section aria-labelledby="rescue-h" className="relative">
        <div className={`mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 pb-24 sm:px-6 md:grid-cols-2 md:items-center ${watched.length > 0 ? "" : "pt-24"}`}>
          <div>
            <h2 id="rescue-h" className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
              A rescue, recorded on a mainnet fork
            </h2>
            <p className="text-mute mt-4 leading-relaxed">
              The Guard holds your Phoenix position authority: it can cancel orders and place reduce-only orders, never withdraw. When the
              score crosses the trigger, a rescuer pulls the cord, the Guard checks you came out safer, then pays the bounty.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              <Link href="/dashboard" className="link-inst text-sm">
                Watch the rescue timeline
              </Link>
              <Link href="/rescuers" className="link-inst text-sm">
                See the rescuer leaderboard
              </Link>
              {watched.length === 0 && (
                <Link href="/shadow" className="link-inst text-sm">
                  Check any trader in shadow mode
                </Link>
              )}
            </div>
          </div>
          {rescues.length > 0 && (
            <ol className="glass overflow-hidden">
              <li className="label-inst flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                <span>Rescue</span>
                <DataBadge source="synthetic" label="Recorded · fork demo" title="Real rescues recorded on the local mainnet fork, replayed here" />
              </li>
              {rescues.map((r, i) => (
                <li key={i} className="flex items-baseline justify-between gap-4 border-b border-white/10 px-4 py-3.5 text-sm last:border-b-0">
                  <span>
                    <span className="readout text-chute mr-3">{i + 1}</span>
                    {r.kind === "CancelRiskIncreasing" ? "Risky orders cancelled" : `Trimmed ${r.sizeLots} lots`},{" "}
                    <span className="whitespace-nowrap">{r.market}</span>
                  </span>
                  <span className="readout whitespace-nowrap">
                    {r.preScore} → <span className="text-safe">{r.postScore}</span>
                  </span>
                </li>
              ))}
              <li className="text-mute flex justify-between px-4 py-3.5 text-sm">
                <span>Bounty paid from escrow</span>
                <span className="readout text-text">{totalBounty.toFixed(2)} USDC</span>
              </li>
            </ol>
          )}
        </div>
      </section>

      {/* Replay */}
      <section aria-labelledby="replay-h" className="relative">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 pb-24 sm:px-6 md:grid-cols-2 md:items-center">
          <div>
            <h2 id="replay-h" className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
              Replayed on {s.liquidationsInWindow.toLocaleString("en-US")} real liquidations
            </h2>
            <p className="text-mute mt-4 leading-relaxed">
              The Guard&apos;s rules over every Phoenix liquidation from {windowText(s.window)}, conservative preset: trigger at {TRIGGER},
              at most 75% of a position trimmed per day. <span className="text-text">{s.preventedPct.toFixed(1)}%</span> were not
              liquidated within 4 hours
              {open12h != null ? (
                <>
                  , and <span className="text-text">{open12h.toFixed(1)}%</span> were still open 12 hours after the trigger
                </>
              ) : null}
              .
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-4">
              <ReplayBadge replay={replay} />
              <Link href="/replay" className="link-inst text-sm">
                See every replayed liquidation
              </Link>
            </div>
          </div>
          <ReplayInstrument replay={replay} open12h={open12h} />
        </div>
      </section>

      {/* How it works */}
      <section aria-labelledby="how-h" className="border-line relative border-y">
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
      <section aria-labelledby="close-h" className="relative">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-4 py-20 sm:px-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-end">
          <h2 id="close-h" className="text-balance text-4xl leading-[1.05] font-semibold tracking-[-0.04em] sm:text-5xl">
            Liquidators get paid when you lose. <span className="text-sky">Rescuers get paid when you don&apos;t.</span>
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

type WatchRow = ReturnType<typeof watchRow>;

/** The watchlist panel. Only rendered with rows, under the feed's own badge (live, demo or offline). */
function WatchList({ rows, source, className = "" }: { rows: WatchRow[]; source: DataSource; className?: string }) {
  return (
    <div className={`glass overflow-hidden ${className}`}>
      <div className="label-inst flex items-center justify-between border-b border-white/10 px-4 py-2.5">
        <span>Watchlist</span>
        <DataBadge source={source} />
      </div>
      <ul>
        {rows.map((a) => (
          <li key={a.authority} className="border-b border-white/10 last:border-b-0">
            <Link
              href={`/shadow/${a.authority}`}
              className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-3 transition-colors hover:bg-white/[0.05]"
            >
              <span className="min-w-0">
                <span className="readout block text-sm">{a.short}</span>
                <span className="text-mute block truncate text-xs">
                  {a.market} · {usd(a.notionalUsd)}
                </span>
              </span>
              <span className={`readout text-sm ${a.score >= TRIGGER ? "text-chute" : ""}`}>{Math.round(a.score)}</span>
              <span className="readout text-mute w-20 text-right text-sm whitespace-nowrap">{pctText(a.pLiq1h)}% 1h</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The stats strip. Percent leads (no $ "saved" headline); the bounty comes from the shared policy, the checks from SPEC. */
function NUMBERS(s: { preventedPct: number; liquidationsInWindow: number }) {
  const bounty = Number(PRESETS.conservative.bountyBase) / 1e6;
  return [
    { v: `${s.preventedPct.toFixed(1)}%`, k: "not liquidated within 4h, conservative replay" },
    { v: s.liquidationsInWindow.toLocaleString("en-US"), k: "Phoenix liquidations replayed" },
    { v: `$${bounty.toFixed(2)}`, k: "base bounty, paid only for a verified rescue" },
    { v: "2 checks", k: "on-chain in every rescue: at risk before, safer after" },
  ];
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
