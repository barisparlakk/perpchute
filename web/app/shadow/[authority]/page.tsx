import { isAddress } from "@solana/kit";
import { AuthorityForm } from "@/components/AuthorityForm";
import { TraderRiskPanel } from "@/components/TraderRiskPanel";
import { shortAddr } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ authority: string }> }) {
  const { authority } = await params;
  return { title: isAddress(authority) ? `Shadow · ${shortAddr(authority)}` : "Not a Solana address" };
}

export default async function ShadowTrader({ params }: { params: Promise<{ authority: string }> }) {
  const { authority } = await params;
  if (!isAddress(authority)) return <InvalidAddress value={safeDecode(authority)} />;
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

function InvalidAddress({ value }: { value: string }) {
  return (
    <main className="mx-auto max-w-2xl px-4 py-24 text-center">
      <p className="label-inst text-chute">Shadow mode · read-only</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-balance">That isn&apos;t a valid Solana address.</h1>
      <p className="text-mute mt-3 break-all font-mono text-sm">{value}</p>
      <p className="text-mute mt-3">Paste a Phoenix trader&apos;s wallet address, for example from Phoenix or a block explorer.</p>
      <div className="mx-auto mt-8 max-w-md text-left">
        <AuthorityForm />
      </div>
    </main>
  );
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
