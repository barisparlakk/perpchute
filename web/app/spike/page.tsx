import { SpikeClient } from "./SpikeClient";

export default function SpikePage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-2xl font-semibold">S6 spike — Rise in the browser vs route handler</h1>
      <p className="text-mute mt-2 text-sm">
        Internal page. Reads a Phoenix trader&apos;s state with <code>@ellipsis-labs/rise</code> directly from the browser
        and through <code>/api/phoenix/trader/[authority]</code>.
      </p>
      <SpikeClient />
    </main>
  );
}
