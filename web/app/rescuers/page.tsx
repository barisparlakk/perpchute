import type { Metadata } from "next";
import Link from "next/link";
import type { PresetName } from "@ripcord/shared";
import { ReplayBadge, windowText } from "@/components/landing/Instruments2D";
import { Card } from "@/components/ui/Card";
import { DataBadge } from "@/components/ui/DataBadge";
import { rescuerLabel, usd } from "@/lib/format";
import { getReplay } from "@/lib/replay";
import { getLeaderboard, type LeaderboardOrigin } from "@/lib/rescues";

const PRESET_ORDER: PresetName[] = ["conservative", "balanced", "aggressive"];

export const metadata: Metadata = { title: "Rescuers" };
export const dynamic = "force-dynamic";

const ORIGIN: Record<LeaderboardOrigin, { badge: Parameters<typeof DataBadge>[0]; note: string }> = {
  "rescuer-fork": {
    badge: { source: "live", label: "Live · fork rescuers", title: "From the running rescuer (local mainnet fork)" },
    note: "Rescuer wallets that landed verified rescues on the local mainnet fork. Bounties are paid by the Guard from each owner's escrow.",
  },
  "rescuer-replay": {
    badge: { source: "synthetic", label: "Simulated bots · replay", title: "Simulated rescuer bots racing over replayed liquidations" },
    note: "Simulated rescuer bots with different latencies, racing for each rescue step of the replayed Phoenix liquidations. The fastest bot wins the bounty.",
  },
  recorded: {
    badge: { source: "synthetic", label: "Recorded · fork demo", title: "Real rescues recorded on the local mainnet fork" },
    note: "Rescues the Guard executed on a local mainnet fork during a recorded demo run.",
  },
  fixture: {
    badge: { source: "fixture" },
    note: "The rescuer isn't connected, so this shows sample data. Numbers are not real.",
  },
};

export default async function RescuersPage() {
  const [board, ...replays] = await Promise.all([getLeaderboard(), ...PRESET_ORDER.map((p) => getReplay(p))]);
  const lead = replays[0]; // conservative: the preset the headline numbers use everywhere (D-011)
  const ls = lead.summary;
  const steps = lead.extra?.steps;
  const perStep = steps ? ls.bountiesPaidUsd / steps : null;
  const presetRows = PRESET_ORDER.map((p, i) => ({
    preset: p,
    bounties: replays[i].summary.bountiesPaidUsd,
    steps: replays[i].extra?.steps ?? null,
    prevented: replays[i].summary.liquidationsPrevented,
  }));
  const o = ORIGIN[board.origin];
  const total = board.rows.reduce((k, r) => k + Number(r.bountiesUsdcAtoms) / 1e6, 0);
  const rescues = board.rows.reduce((k, r) => k + r.rescues, 0);

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:py-12">
      <p className="text-chute text-sm font-medium">Rescuers</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">Anyone can run a rescuer. Only verified rescues get paid.</h1>
      <p className="text-mute mt-3 max-w-2xl">
        Rescues are permissionless. A rescuer bot watches protected accounts, and when one passes its owner&apos;s trigger it sends the
        Guard&apos;s <code className="text-text">rescue</code> instruction. The Guard checks the account was at risk, acts within the
        owner&apos;s limits, checks the account is safer afterwards, and only then pays a capped bounty.
      </p>

      {/* The replay first: what the Guard's bounty rules would have paid over every real Phoenix liquidation. */}
      <section aria-labelledby="replay-h" className="mt-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="replay-h" className="text-xl font-semibold tracking-tight sm:text-2xl">
            What rescuers would have been paid on Phoenix
          </h2>
          <ReplayBadge replay={lead} />
        </div>
        <p className="text-mute mt-2 max-w-2xl text-sm leading-relaxed">
          The Guard&apos;s rules replayed over all {ls.liquidationsInWindow.toLocaleString("en-US")} Phoenix liquidations from{" "}
          {windowText(ls.window)}, conservative preset. A rescuer is paid for each rescue step the Guard verifies. Simulated: no real
          rescuer was paid.
        </p>
        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4">
          <Stat k="bounties paid" v={usd(ls.bountiesPaidUsd, 2)} big />
          {steps != null && <Stat k="rescue steps paid" v={steps.toLocaleString("en-US")} />}
          <Stat k="liquidations prevented" v={ls.liquidationsPrevented.toLocaleString("en-US")} />
          {perStep != null && <Stat k="average bounty per step" v={usd(perStep, 2)} />}
        </dl>
        <div className="border-line mt-7 overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[330px] text-sm tabular-nums">
            <thead>
              <tr className="text-mute border-line border-b text-left text-xs">
                <th scope="col" className="px-3 py-2.5 sm:px-4 font-normal">Preset</th>
                <th scope="col" className="px-3 py-2.5 sm:px-4 text-right font-normal">Rescue steps</th>
                <th scope="col" className="px-3 py-2.5 sm:px-4 text-right font-normal">Prevented</th>
                <th scope="col" className="px-3 py-2.5 sm:px-4 text-right font-normal">Bounties paid</th>
              </tr>
            </thead>
            <tbody>
              {presetRows.map((r) => (
                <tr key={r.preset} className="border-line border-b last:border-b-0">
                  <th scope="row" className="px-3 py-2.5 sm:px-4 text-left font-normal capitalize">
                    {r.preset}
                  </th>
                  <td className="px-3 py-2.5 sm:px-4 text-right">{r.steps != null ? r.steps.toLocaleString("en-US") : "–"}</td>
                  <td className="px-3 py-2.5 sm:px-4 text-right">{r.prevented.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2.5 sm:px-4 text-right font-medium">{usd(r.bounties, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Card className="mt-10 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Leaderboard on the mainnet fork</h2>
          <DataBadge {...o.badge} />
        </div>
        <p className="text-mute mt-1 text-xs">{o.note}</p>

        {board.rows.length === 0 ? (
          <p className="text-mute mt-6 text-sm">No rescues yet.</p>
        ) : (
          <>
            <dl className="mt-5 grid grid-cols-3 gap-4 text-sm">
              <Fact k="Rescuers" v={String(board.rows.length)} />
              <Fact k="Rescues" v={rescues.toLocaleString("en-US")} />
              <Fact k="Bounties paid" v={usd(total, 2)} />
            </dl>
            <ol className="mt-6 space-y-2">
              {board.rows.map((r, i) => {
                const bounty = Number(r.bountiesUsdcAtoms) / 1e6;
                const share = total > 0 ? (bounty / total) * 100 : 0;
                return (
                  <li key={r.rescuer} className="border-line rounded-xl border px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                      <span className="flex items-center gap-3">
                        <span className={`w-5 font-mono text-xs ${i === 0 ? "text-chute" : "text-mute"}`}>{i + 1}</span>
                        <span className={r.rescuer.startsWith("replay:") ? "" : "font-mono"}>{rescuerLabel(r.rescuer)}</span>
                      </span>
                      <span className="flex items-center gap-4 tabular-nums">
                        <span className="text-mute">{r.rescues.toLocaleString("en-US")} rescues</span>
                        <span className="w-24 text-right font-medium">{usd(bounty, 2)}</span>
                      </span>
                    </div>
                    <div className="bg-line mt-2 h-1.5 rounded-full">
                      <div className="bg-chute h-1.5 rounded-full" style={{ width: `${share}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </Card>

      <p className="text-mute mt-6 text-sm">
        See the rescues themselves on the <Link href="/dashboard" className="text-chute hover:underline">rescue timeline</Link>, or how
        often a rescue would have helped in the <Link href="/replay" className="text-chute hover:underline">replay lab</Link>.
      </p>
    </main>
  );
}

function Stat({ k, v, big = false }: { k: string; v: string; big?: boolean }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-mute mt-1 text-sm">{k}</dt>
      <dd className={`font-semibold tracking-[-0.03em] tabular-nums ${big ? "text-chute text-3xl sm:text-4xl" : "text-2xl sm:text-3xl"}`}>{v}</dd>
    </div>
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
