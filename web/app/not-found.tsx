import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-24 text-center">
      <p className="text-chute text-sm font-medium">404</p>
      <h1 className="mt-2 text-2xl font-semibold">Nothing to rescue here.</h1>
      <Link href="/" className="text-chute mt-6 inline-block text-sm hover:underline">
        Back to PerpChute →
      </Link>
    </main>
  );
}
