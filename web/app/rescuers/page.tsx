import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { DataBadge } from "@/components/ui/DataBadge";
import { rescuerLabel, usd } from "@/lib/format";
import { getLeaderboard, type LeaderboardOrigin } from "@/lib/rescues";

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
  const board = await getLeaderboard();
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

      <Card className="mt-8 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Leaderboard</h2>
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

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-mute text-xs">{k}</dt>
      <dd className="mt-1 text-lg tabular-nums">{v}</dd>
    </div>
  );
}
