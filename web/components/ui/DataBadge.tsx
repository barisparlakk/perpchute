export type DataSource = "live" | "fixture" | "synthetic" | "unavailable";

const STYLE: Record<DataSource, { label: string; cls: string; title: string }> = {
  live: { label: "Live · mainnet", cls: "text-safe border-safe/40", title: "Real Phoenix mainnet data" },
  fixture: { label: "Demo data", cls: "text-warn border-warn/60 bg-warn/10", title: "Fixture numbers for development. Not real." },
  synthetic: { label: "Synthetic", cls: "text-warn border-warn/60", title: "Simulated from candles, not real liquidation records" },
  unavailable: { label: "Offline", cls: "text-mute border-line-strong", title: "The data service is not reachable right now" },
};

/** Always shown next to numbers so fixture data can never pass for real data. */
export function DataBadge({ source, label, title }: { source: DataSource; label?: string; title?: string }) {
  const s = STYLE[source];
  return (
    <span
      title={title ?? s.title}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-1 font-mono text-[11px] leading-none tracking-[0.04em] whitespace-nowrap ${s.cls}`}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {label ?? s.label}
    </span>
  );
}
