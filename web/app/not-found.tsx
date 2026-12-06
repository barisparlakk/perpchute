import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-24 text-center">
      <p className="label-inst text-chute">404 · off the map</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-[-0.04em] text-balance">Nothing to rescue here.</h1>
      <p className="text-mute mt-3">This page doesn&apos;t exist. Everything else is back at home.</p>
      <Link href="/" className="btn btn-primary mt-8">
        Back to PerpChute
      </Link>
    </main>
  );
}
