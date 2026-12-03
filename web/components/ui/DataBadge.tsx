export type DataSource = "live" | "fixture" | "synthetic" | "unavailable";

const STYLE: Record<DataSource, { label: string; cls: string; title: string }> = {
  live: { label: "Live · mainnet", cls: "text-safe border-safe/40", title: "Real Phoenix mainnet data" },
  fixture: { label: "Demo data", cls: "text-warn border-warn/50", title: "Fixture numbers for development. Not real." },
  synthetic: { label: "Synthetic", cls: "text-warn border-warn/50", title: "Simulated from candles, not real liquidation records" },
  unavailable: { label: "Offline", cls: "text-mute border-line", title: "The data service is not reachable right now" },
};

/** Always shown next to numbers so fixture data can never pass for real data. */
export function DataBadge({ source, label, title }: { source: DataSource; label?: string; title?: string }) {
  const s = STYLE[source];
  return (
    <span title={title ?? s.title} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${s.cls}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label ?? s.label}
    </span>
  );
}
