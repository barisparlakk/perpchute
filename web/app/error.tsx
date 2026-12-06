"use client";

import Link from "next/link";
import { Card } from "@/components/ui/Card";

/** Page-level error boundary: a calm message and a retry, never a stack trace. */
export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <Card className="p-8 text-center">
        <p className="label-inst text-chute">Something went wrong</p>
        <p className="mt-3 text-lg font-semibold tracking-[-0.02em]">Something went wrong loading this page.</p>
        <p className="text-mute mt-2 text-sm">A data source (Phoenix, the RPC or the risk engine) may be slow or down. Nothing was sent.</p>
        <div className="mt-6 flex justify-center gap-3 text-sm">
          <button type="button" onClick={reset} className="btn btn-primary">
            Try again
          </button>
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        </div>
      </Card>
    </main>
  );
}
