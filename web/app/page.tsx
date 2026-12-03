import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-24">
      <p className="text-chute text-sm tracking-widest uppercase">Ripcord</p>
      <h1 className="mt-4 text-4xl font-semibold leading-tight">
        Liquidators get paid when you lose.
        <br />
        Rescuers get paid when you don&apos;t.
      </h1>
      <p className="text-mute mt-6">Automatic, verified liquidation rescue for Phoenix perps on Solana.</p>
      <Link href="/spike" className="text-chute mt-10 inline-block underline">
        S6 spike page →
      </Link>
    </main>
  );
}
