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
import { ScrollMotion } from "@/components/landing/ScrollMotion";
import { Chute, Scene } from "@/components/landing/Sky";
import { ParachuteMark } from "@/components/ParachuteMark";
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

  const kept = replay.extra?.medianKeptFractionPrevented;
  const bounty = Number(PRESETS.conservative.bountyBase) / 1e6;
  const proof = [
    { v: `${s.preventedPct.toFixed(1)}%`, k: "were not liquidated within 4 hours of the trigger." },
    ...(open12h != null ? [{ v: `${open12h.toFixed(1)}%`, k: "were still open 12 hours after the trigger." }] : []),
    ...(kept != null ? [{ v: `${(kept * 100).toFixed(1)}%`, k: "of the position kept, median, when the liquidation was prevented." }] : []),
  ];

  return (
    <main className="overflow-x-clip">
      <ScrollMotion />
      {/* Hero: a window onto the morning sky, one orange canopy coming down. */}
      <section aria-labelledby="hero-h" className="px-3 pt-3 sm:px-4">
        <div className="relative isolate mx-auto flex min-h-[640px] max-w-[1400px] flex-col overflow-hidden rounded-[28px] sm:min-h-[min(860px,calc(100svh-150px))]">
          <Scene src="/landing/hero.jpg" position="center 60%" parallax={0.16} />
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-[62%] bg-gradient-to-b from-transparent to-[rgb(8_10_8/0.82)] md:h-[55%] md:to-[rgb(8_10_8/0.7)]" />

          <div className="relative flex flex-1 flex-col items-center px-5 pt-12 text-center sm:pt-24">
            <p className="enter text-cream flex items-center gap-3 text-[clamp(3rem,10vw,8.5rem)] leading-none font-bold tracking-[-0.055em]">
              <ParachuteMark className="text-cream h-[0.9em] w-[0.65em]" />
              PerpChute
            </p>
            <p className="enter text-cream mt-4 text-lg font-medium tracking-[-0.01em] sm:text-xl" style={{ ["--i" as string]: 1 }}>
              A reserve parachute for your Phoenix perp.
            </p>
            <span data-fall="0.32" className="mt-[clamp(1.5rem,6vh,4.5rem)] block will-change-transform">
              <Chute className="h-auto w-[clamp(52px,6vw,84px)] drop-shadow-[0_6px_14px_rgb(0_0_0/0.25)]" />
            </span>
          </div>

          <div className="relative mx-5 mt-10 grid gap-8 border-t border-[rgb(243_239_228/0.25)] pt-7 pb-8 sm:mx-8 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-end md:pb-10">
            <h1 id="hero-h" className="enter text-cream text-[2rem] leading-[1.05] font-semibold tracking-[-0.04em] text-balance sm:text-[2.6rem]" style={{ ["--i" as string]: 2 }}>
              Sleep through the crash. Wake up with your position.
            </h1>
            <div className="enter" style={{ ["--i" as string]: 3 }}>
              <p className="text-cream-mute leading-relaxed">
                Before Phoenix liquidates you, PerpChute cancels the orders that add risk or trims just enough to get back under your trigger.
                Your funds never leave Phoenix.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/protect" className="btn btn-primary">
                  Protect an account
                </Link>
                <Link href="/replay" className="btn land-btn-ghost">
                  See the replay
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How it works: three scenes, one per step. */}
      <section aria-labelledby="how-h" className="mx-auto max-w-6xl px-4 pt-28 sm:px-6">
        <p data-reveal className="land-label">How it works</p>
        <h2 id="how-h" data-reveal style={{ ["--d" as string]: 1 }} className="mt-4 max-w-3xl text-[2.2rem] leading-[1.05] font-bold tracking-[-0.045em] text-balance sm:text-6xl">
          Liquidation doesn&apos;t have to end the trade.
        </h2>
        <p data-reveal style={{ ["--d" as string]: 2 }} className="text-mute mt-5 max-w-xl text-lg leading-relaxed">
          Phoenix closes an underwater position at a loss. PerpChute steps in first, with the smallest move that keeps it open.
        </p>
        <ol className="mt-12 grid gap-4 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.label} data-reveal style={{ ["--d" as string]: i }} className="relative isolate flex aspect-[4/5] flex-col justify-between overflow-hidden rounded-[22px] p-6 md:aspect-[3/4]">
              <Scene src={step.img} scrim />
              {step.chute && <Chute className="absolute top-[22%] left-1/2 h-auto w-16 -translate-x-1/2" />}
              <p className="land-label relative text-cream">
                <span className="text-chute">0{i + 1}</span> · {step.label}
              </p>
              <div className="relative">
                <h3 className="text-cream text-2xl leading-tight font-bold tracking-[-0.035em] sm:text-[1.75rem]">{step.title}</h3>
                <p className="text-cream-mute mt-3 leading-relaxed">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <div data-reveal className="border-line mt-14 flex flex-wrap items-center gap-x-10 gap-y-3 border-y py-6">
          <span className="land-label">Built on</span>
          {["Solana", "Phoenix", "Anchor", "USDC"].map((n) => (
            <span key={n} className="text-mute text-lg font-semibold tracking-[-0.02em]">
              {n}
            </span>
          ))}
        </div>
      </section>

      {/* The proof: replay numbers, each with its source. */}
      <section aria-labelledby="proof-h" className="mx-auto max-w-6xl px-4 pt-28 sm:px-6">
        <p data-reveal className="land-label">The proof</p>
        <h2 id="proof-h" data-reveal style={{ ["--d" as string]: 1 }} className="mt-4 max-w-3xl text-[2.2rem] leading-[1.05] font-bold tracking-[-0.045em] text-balance sm:text-6xl">
          Replayed on {s.liquidationsInWindow.toLocaleString("en-US")} real Phoenix liquidations.
        </h2>
        <dl className={`mt-14 grid gap-10 sm:grid-cols-2 ${proof.length > 2 ? "lg:grid-cols-3" : ""}`}>
          {proof.map((x, i) => (
            <div key={x.k} data-reveal style={{ ["--d" as string]: i }} className="border-line border-t pt-6">
              <dd className="text-[clamp(3rem,6vw,4.75rem)] leading-none font-semibold tracking-[-0.05em] tabular-nums">{x.v}</dd>
              <dt className="text-mute mt-4 max-w-[19rem] leading-relaxed">{x.k}</dt>
            </div>
          ))}
        </dl>
        <p data-reveal style={{ ["--d" as string]: 3 }} className="text-label mt-8 flex flex-wrap items-center gap-3 text-sm">
          <ReplayBadge replay={replay} />
          <span>
            Source: PerpChute replay lab, conservative preset (trigger above {TRIGGER}), {windowText(s.window)}.
          </span>
          <Link href="/replay" className="link-inst">
            See every replayed liquidation
          </Link>
        </p>
      </section>

      {/* At risk now: only when the watchlist has rows (#28). */}
      {watched.length > 0 && (
        <section aria-labelledby="risk-h" className="mx-auto max-w-6xl px-4 pt-28 sm:px-6">
          <div className="grid grid-cols-1 gap-10 md:grid-cols-2 md:items-center">
            <div>
              <p data-reveal className="land-label">Right now</p>
              <h2 id="risk-h" className="mt-4 text-3xl font-bold tracking-[-0.04em] text-balance sm:text-4xl">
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

      {/* The product: what the Guard may do, a recorded rescue, the replay instrument. */}
      <section aria-labelledby="product-h" className="mx-auto max-w-6xl px-4 pt-28 sm:px-6">
        <p data-reveal className="land-label">The product</p>
        <h2 id="product-h" data-reveal style={{ ["--d" as string]: 1 }} className="mt-4 max-w-3xl text-[2.2rem] leading-[1.05] font-bold tracking-[-0.045em] text-balance sm:text-6xl">
          Delegate the position. <span className="text-label">Keep the funds.</span>
        </h2>
        <div className="mt-12 grid gap-4 md:grid-cols-2">
          <div data-reveal className="border-line bg-panel flex flex-col justify-between rounded-[22px] border p-7">
            <div>
              <p className="land-label">The Guard</p>
              <h3 className="mt-4 text-2xl leading-tight font-bold tracking-[-0.035em]">It can cancel and trim. It can&apos;t withdraw.</h3>
              <p className="text-mute mt-3 leading-relaxed">
                One signature makes a PerpChute Guard your Phoenix position authority. It can cancel orders and place reduce-only orders,
                nothing else.
              </p>
            </div>
            <dl className="border-line mt-8 grid grid-cols-2 gap-4 border-t pt-5">
              <div>
                <dd className="readout text-2xl">2 checks</dd>
                <dt className="text-mute mt-1 text-sm">on-chain in every rescue: at risk before, safer after</dt>
              </div>
              <div>
                <dd className="readout text-2xl">${bounty.toFixed(2)}</dd>
                <dt className="text-mute mt-1 text-sm">base bounty, paid only for a verified rescue</dt>
              </div>
            </dl>
          </div>

          <div data-reveal style={{ ["--d" as string]: 1 }} className="border-line bg-panel flex flex-col rounded-[22px] border p-7">
            <p className="land-label">A rescue, recorded on a mainnet fork</p>
            <h3 className="mt-4 text-2xl leading-tight font-bold tracking-[-0.035em]">The Guard checks before it pays.</h3>
            <p className="text-mute mt-3 leading-relaxed">
              When the score crosses the trigger, a rescuer pulls the cord. If the account didn&apos;t come out safer, nothing happens.
            </p>
            {rescues.length > 0 && (
              <ol className="border-line mt-6 overflow-hidden rounded-[14px] border">
                <li className="label-inst flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                  <span>Rescue</span>
                  <DataBadge source="synthetic" label="Recorded · fork demo" title="Real rescues recorded on the local mainnet fork, replayed here" />
                </li>
                {rescues.map((r, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-4 border-b border-white/10 px-4 py-3 text-sm last:border-b-0">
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
                <li className="text-mute flex justify-between px-4 py-3 text-sm">
                  <span>Bounty paid from escrow</span>
                  <span className="readout text-text">{totalBounty.toFixed(2)} USDC</span>
                </li>
              </ol>
            )}
            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2">
              <Link href="/dashboard" className="link-inst text-sm">
                Watch the rescue timeline
              </Link>
              <Link href="/rescuers" className="link-inst text-sm">
                See the rescuer leaderboard
              </Link>
            </div>
          </div>

          <div data-reveal className="md:col-span-2">
            <ReplayInstrument replay={replay} open12h={open12h} />
          </div>
        </div>
      </section>

      {/* Close */}
      <section aria-labelledby="close-h" className="mx-auto max-w-6xl px-4 pt-28 sm:px-6">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:items-end">
          <h2 id="close-h" data-reveal className="text-4xl leading-[1.05] font-bold tracking-[-0.045em] text-balance sm:text-5xl">
            Liquidators get paid when you lose. <span className="text-label">Rescuers get paid when you don&apos;t.</span>
          </h2>
          <div data-reveal style={{ ["--d" as string]: 1 }}>
            <p className="text-mute leading-relaxed">
              A rescuer earns its bounty from your prepaid escrow only when the Guard confirms your account came out safer.
            </p>
            <Link href="/protect" className="btn btn-primary mt-6">
              Protect an account
            </Link>
          </div>
        </div>
      </section>

      {/* The name, painted with the morning sky. */}
      <p aria-hidden data-reveal className="land-word mt-24 -mb-[0.12em] text-center text-[clamp(4.5rem,21vw,19rem)] leading-[0.9] font-bold tracking-[-0.06em] select-none">
        PerpChute
      </p>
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

const STEPS: { label: string; title: string; body: string; img: string; chute?: boolean }[] = [
  {
    label: "Watch",
    title: "Rescuers watch your margin.",
    body: "Anyone can run a rescuer. They read your Phoenix account and wait for your margin score to cross the trigger you set.",
    img: "/landing/watch.jpg",
  },
  {
    label: "Step in",
    title: "Cancel or trim, just enough.",
    body: "The first rescuer to act cancels the orders that add risk, or trims only what it takes to get back under your trigger.",
    img: "/landing/deploy.jpg",
    chute: true,
  },
  {
    label: "Land",
    title: "You keep the trade.",
    body: "The Guard confirms you came out safer before it pays a small bounty. If any check fails, nothing happens.",
    img: "/landing/landed.jpg",
  },
];
