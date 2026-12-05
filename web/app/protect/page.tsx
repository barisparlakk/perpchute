import { Suspense } from "react";
import { ProtectClient } from "./ProtectClient";

export const metadata = { title: "Protect" };

export default function ProtectPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <p className="text-chute text-sm font-medium">Protect</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">Deploy the chute before the liquidator does.</h1>
      <p className="text-mute mt-3 max-w-2xl">
        One signature: create your Protection, fund a small bounty escrow, and delegate your Phoenix position authority to the
        PerpChute Guard. Your funds stay on Phoenix.
      </p>
      <Suspense fallback={<div className="bg-panel border-line mt-8 h-40 animate-pulse rounded-2xl border" />}>
        <ProtectClient />
      </Suspense>
    </main>
  );
}
