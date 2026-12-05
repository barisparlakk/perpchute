/** Shown while a server page (replay lab, leaderboard, shadow view) loads its data. */
export default function Loading() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-12" aria-busy="true" aria-label="Loading">
      <div className="bg-panel h-4 w-28 animate-pulse rounded" />
      <div className="bg-panel mt-4 h-8 w-3/4 max-w-xl animate-pulse rounded" />
      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-panel border-line h-32 animate-pulse rounded-2xl border" />
        ))}
      </div>
      <div className="bg-panel border-line mt-6 h-64 animate-pulse rounded-2xl border" />
    </main>
  );
}
