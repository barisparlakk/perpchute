import { notFound } from "next/navigation";
import { isAddress } from "@solana/kit";
import { AuthorityForm } from "@/components/AuthorityForm";
import { TraderRiskPanel } from "@/components/TraderRiskPanel";
import { shortAddr } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ authority: string }> }) {
  const { authority } = await params;
  return { title: `Shadow · ${shortAddr(authority)}` };
}

export default async function ShadowTrader({ params }: { params: Promise<{ authority: string }> }) {
  const { authority } = await params;
  if (!isAddress(authority)) notFound();
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="text-chute text-sm font-medium">Shadow mode · read-only</p>
          <h1 className="mt-2 truncate font-mono text-xl" title={authority}>{authority}</h1>
        </div>
        <div className="md:w-[28rem]">
          <AuthorityForm />
        </div>
      </div>
      <div className="mt-8">
        <TraderRiskPanel authority={authority} />
      </div>
    </main>
  );
}
