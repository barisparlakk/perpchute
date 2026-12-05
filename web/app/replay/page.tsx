import type { Metadata } from "next";
import Link from "next/link";
import type { PresetName, ReplaySummary } from "@ripcord/shared";
import { Card } from "@/components/ui/Card";
import { DataBadge } from "@/components/ui/DataBadge";
import { usd } from "@/lib/format";
import { getReplaySummary, type Sourced } from "@/lib/riskApi";

export const metadata: Metadata = { title: "Replay lab" };
export const revalidate = 30;

const PRESETS: PresetName[] = ["conservative", "balanced", "aggressive"];

export default async function ReplayPage() {
  const all = await Promise.all(PRESETS.map((p) => getReplaySummary(p)));
  // The fixture is a single preset: never show it three times as if it were three results.
  const rows: Sourced<ReplaySummary>[] = all.every((r) => r.source === "fixture") ? [all[1]] : all.filter((r) => r.source !== "fixture");
  const main = rows.find((r) => r.data.preset === "balanced") ?? rows[0];

  return (
    <main className="mx-auto max-w-6xl px-4 py-12">
      <p className="text-chute text-sm font-medium">Replay lab</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">What if PerpChute had been on during past liquidations?</h1>
      <p className="text-mute mt-3 max-w-2xl">
        We replay real Phoenix liquidations against each preset with the Guard&apos;s own rules (trigger, step size, cooldown,
        slippage band, bounty) and count which ones a rescue would have prevented, net of slippage and bounties.
      </p>

      <section className="mt-10 grid gap-4 md:grid-cols-3">
        {rows.map((r) => (
          <Card key={r.data.preset} className={`p-5 ${r === main ? "border-chute/50" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-medium capitalize">{r.data.preset}</h2>
              <DataBadge source={r.source} />
            </div>
            <p className="mt-4 text-4xl font-semibold tabular-nums">{r.data.preventedPct.toFixed(1)}%</p>
            <p className="text-mute text-sm">
              {r.data.liquidationsPrevented} of {r.data.liquidationsInWindow} liquidations prevented
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <Fact k="Saved (net)" v={usd(r.data.usdSaved)} />
              <Fact k="Bounties paid" v={usd(r.data.bountiesPaidUsd, 2)} />
              <Fact k="Slippage" v={usd(r.data.slippageCostUsd, 2)} />
              <Fact k="Unneeded rescues" v={`${r.data.falsePositiveRescues} · ${usd(r.data.falsePositiveCostUsd, 2)}`} />
            </dl>
            <p className="text-mute mt-4 text-xs">
              Window {new Date(r.data.window.from).toLocaleDateString("en-US")} – {new Date(r.data.window.to).toLocaleDateString("en-US")} · source{" "}
              {r.data.dataSource}
            </p>
          </Card>
        ))}
      </section>

      {main && main.data.byMarket.length > 0 && (
        <Card className="mt-8 p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">
              By market <span className="text-mute font-normal capitalize">· {main.data.preset}</span>
            </h2>
            <DataBadge source={main.source} />
          </div>
          <ul className="mt-5 space-y-3">
            {[...main.data.byMarket]
              .sort((a, b) => b.liquidations - a.liquidations)
              .map((m) => {
                const pct = m.liquidations ? (m.prevented / m.liquidations) * 100 : 0;
                return (
                  <li key={m.symbol} className="grid grid-cols-[6rem_1fr_auto] items-center gap-3 text-sm">
                    <span className="font-medium">{m.symbol.endsWith("-PERP") ? m.symbol : `${m.symbol}-PERP`}</span>
                    <span className="bg-line relative h-2.5 rounded-full" title={`${m.prevented} of ${m.liquidations} prevented`}>
                      <span className="bg-safe absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%` }} />
                    </span>
                    <span className="text-mute w-44 text-right tabular-nums">
                      {m.prevented}/{m.liquidations} · {usd(m.usdSaved)} saved
                    </span>
                  </li>
                );
              })}
          </ul>
        </Card>
      )}

      <p className="text-mute mt-8 text-xs">
        Numbers come from the PerpChute risk engine&apos;s replay. A badge other than &quot;Live · mainnet&quot; means the data is
        synthetic or demo data, not real liquidation records. <Link href="/shadow" className="text-chute hover:underline">Try shadow mode on a live trader →</Link>
      </p>
    </main>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-mute text-xs">{k}</dt>
      <dd className="mt-0.5 tabular-nums">{v}</dd>
    </div>
  );
}
