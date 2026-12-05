import Link from "next/link";
import { Suspense } from "react";
import { AuthorityForm } from "@/components/AuthorityForm";
import { Card } from "@/components/ui/Card";
import { shortAddr } from "@/lib/format";
import { recentPhoenixTraders } from "@/lib/recentTraders";

export const metadata = { title: "Shadow mode" };
export const dynamic = "force-dynamic";

export default function ShadowIndex() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-14">
      <p className="text-chute text-sm font-medium">Shadow mode · read-only</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">What would PerpChute do for this trader, right now?</h1>
      <p className="text-mute mt-3">
        Paste any Phoenix trader wallet. PerpChute reads its live margin on mainnet, scores the risk and shows the rescue it would
        perform. Nothing is signed or sent.
      </p>
      <div className="mt-8">
        <AuthorityForm />
      </div>
      <section className="mt-12">
        <h2 className="text-mute text-sm">Recently active on Phoenix</h2>
        <Suspense fallback={<p className="text-mute mt-3 text-sm">Reading recent Phoenix transactions…</p>}>
          <Recent />
        </Suspense>
      </section>
    </main>
  );
}

async function Recent() {
  const traders = await recentPhoenixTraders(6).catch(() => []);
  if (traders.length === 0) return <p className="text-mute mt-3 text-sm">Couldn&apos;t read recent activity right now.</p>;
  return (
    <ul className="mt-3 grid gap-2 sm:grid-cols-2">
      {traders.map((a) => (
        <li key={a}>
          <Link href={`/shadow/${a}`}>
            <Card className="hover:border-mute flex items-center justify-between px-4 py-3 text-sm transition-colors">
              <span className="font-mono">{shortAddr(a)}</span>
              <span className="text-mute">view →</span>
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}
