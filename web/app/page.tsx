import Link from "next/link";
import type { RiskSnapshot } from "@ripcord/shared";
import { RescueCurve } from "@/components/RescueCurve";
import { Card } from "@/components/ui/Card";
import { DataBadge } from "@/components/ui/DataBadge";
import { TierPill } from "@/components/ui/TierPill";
import { pct, shortAddr, usd } from "@/lib/format";
import { getAtRisk, getReplaySummary } from "@/lib/riskApi";

export const revalidate = 30;

const STEPS = [
  {
    n: "01",
    title: "Delegate, don't deposit",
    body: "One signature hands your Phoenix position authority to a PerpChute Guard. It can place reduce-only orders. It cannot withdraw, deposit or re-delegate. Your funds never leave Phoenix.",
  },
  {
    n: "02",
    title: "Rescuers keep watch",
    body: "A permissionless network watches every protected account. When your risk score crosses your trigger, the first rescuer to act cancels risky orders and trims just enough of the position.",
  },
  {
    n: "03",
    title: "Verified on-chain, paid per save",
    body: "In one transaction the Guard checks you were really at risk, executes, re-checks that you are safer, then pays the rescuer a small bounty from your prepaid escrow. If anything fails, nothing happens.",
  },
];

export default async function Home() {
  const [atRisk, replay] = await Promise.all([getAtRisk(8), getReplaySummary("conservative")]);

  return (
    <main className="mx-auto max-w-6xl px-4">
      {/* Hero */}
      <section className="grid items-center gap-12 py-16 md:grid-cols-[1.1fr_1fr] md:py-24">
        <div>
          <p className="text-chute text-sm font-medium tracking-wide">Liquidation rescue for Phoenix perps</p>
          <h1 className="mt-4 text-4xl leading-[1.1] font-semibold tracking-tight sm:text-5xl">
            Liquidators get paid when you lose.
            <span className="text-chute block">Rescuers get paid when you don&apos;t.</span>
          </h1>
          <p className="text-mute mt-6 max-w-xl text-lg">
            A parachute for your perp. Before liquidation, PerpChute cancels the orders that add risk or trims the position
            just enough to get back to safety, while you sleep. You keep the trade.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/protect" className="bg-chute rounded-full px-5 py-2.5 text-sm font-medium text-black hover:brightness-110">
              Protect an account
            </Link>
            <Link href="/shadow" className="border-line hover:border-mute rounded-full border px-5 py-2.5 text-sm">
              Check any trader
            </Link>
          </div>
        </div>
        <Card className="p-5">
          <RescueCurve />
          <p className="text-mute mt-2 text-xs">Illustration of one rescue. Not live data.</p>
        </Card>
      </section>

      {/* At risk right now */}
      <section className="py-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">At risk on Phoenix right now</h2>
            <p className="text-mute mt-1 text-sm">Accounts closest to liquidation, scored by the PerpChute risk engine.</p>
          </div>
          <DataBadge source={atRisk.source} />
        </div>
        <AtRiskList items={atRisk.data} />
      </section>

      {/* How it works */}
      <section className="py-14">
        <h2 className="text-2xl font-semibold tracking-tight">How it works</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {STEPS.map((s) => (
            <li key={s.n}>
              <Card className="h-full p-6">
                <span className="text-chute font-mono text-sm">{s.n}</span>
                <h3 className="mt-3 text-lg font-medium">{s.title}</h3>
                <p className="text-mute mt-2 text-sm leading-relaxed">{s.body}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      {/* Replay lab headline */}
      <section className="py-10">
        <Card className="p-6 md:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold tracking-tight">Replay lab · Conservative preset</h2>
            <DataBadge source={replay.source} />
          </div>
          <div className="mt-6 grid gap-6 sm:grid-cols-3">
            <Stat label="Liquidations prevented" value={`${replay.data.liquidationsPrevented} / ${replay.data.liquidationsInWindow}`} sub={`${replay.data.preventedPct.toFixed(1)}%`} />
            <Stat label="Saved for traders, net of slippage and bounties" value={usd(replay.data.usdSaved)} sub="4 hours after the trigger" />
            <Stat label="Paid to rescuers" value={usd(replay.data.bountiesPaidUsd)} sub={`over ${replay.data.liquidationsInWindow.toLocaleString("en-US")}${replay.source === "live" ? " real" : ""} liquidations`} />
          </div>
          <Link href="/replay" className="text-chute mt-6 inline-block text-sm hover:underline">
            See every replayed liquidation →
          </Link>
        </Card>
      </section>
    </main>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <p className="text-mute text-sm">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-mute mt-1 text-sm">{sub}</p>}
    </div>
  );
}

function AtRiskList({ items }: { items: RiskSnapshot[] }) {
  if (items.length === 0) {
    return (
      <Card className="text-mute mt-6 p-8 text-center text-sm">
        No watched Phoenix account is close to liquidation right now. Calm market.
      </Card>
    );
  }
  return (
    <ul className="mt-6 grid gap-3 sm:grid-cols-2">
      {items.map((s) => {
        const p = [...s.positions].sort((a, b) => distance(a) - distance(b))[0];
        return (
          <li key={`${s.trader.authority}-${s.trader.pdaIndex}-${s.trader.subaccountIndex}`}>
            <Link href={`/shadow/${s.trader.authority}`} className="block">
              <Card className="hover:border-mute p-5 transition-colors">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-sm">{shortAddr(s.trader.authority)}</span>
                  <TierPill tier={s.tier} />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
                  <Metric label="Score" value={Math.round(s.score).toString()} />
                  <Metric label="P(liq 1h)" value={pct(s.pLiq.h1h)} />
                  <Metric label="To liquidation" value={p ? `${(distance(p) * 100).toFixed(1)}%` : "—"} />
                </div>
                {p && (
                  <p className="text-mute mt-3 text-xs">
                    {p.side === "long" ? "Long" : "Short"} {p.symbol} · {usd(p.notionalUsd)} · {p.leverage.toFixed(1)}×
                  </p>
                )}
              </Card>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-mute text-xs">{label}</p>
      <p className="mt-0.5 font-medium tabular-nums">{value}</p>
    </div>
  );
}

function distance(p: RiskSnapshot["positions"][number]): number {
  if (p.liqPrice == null || p.markPrice <= 0) return Infinity;
  return Math.abs(p.markPrice - p.liqPrice) / p.markPrice;
}
