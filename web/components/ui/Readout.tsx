import type { ReactNode } from "react";

type Tone = "text" | "chute" | "danger" | "safe" | "mute";

const TONE: Record<Tone, string> = {
  text: "text-text",
  chute: "text-chute",
  danger: "text-danger",
  safe: "text-safe",
  mute: "text-mute",
};

/** One instrument reading: value + unit over a small instrument label. */
export function Readout({
  label,
  value,
  unit,
  tone = "text",
  size = "md",
  className = "",
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: string;
  tone?: Tone;
  size?: "xl" | "lg" | "md";
  className?: string;
}) {
  const valueCls = size === "xl" ? "text-5xl sm:text-6xl" : size === "lg" ? "text-3xl" : "text-xl";
  return (
    <div className={className}>
      <p className={`readout leading-none font-medium ${valueCls} ${TONE[tone]}`}>
        {value}
        {unit && <span className="text-mute ml-1 text-[0.45em] font-normal">{unit}</span>}
      </p>
      <p className="label-inst mt-2">{label}</p>
    </div>
  );
}

/** Label-left / value-right rows with hairlines, like the readout strip under a gauge. */
export function ReadoutRows({ rows, className = "" }: { rows: { label: ReactNode; value: ReactNode; tone?: Tone }[]; className?: string }) {
  return (
    <dl className={`divide-line border-line divide-y border-y ${className}`}>
      {rows.map((r, i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="label-inst">{r.label}</dt>
          <dd className={`readout text-right text-sm ${TONE[r.tone ?? "text"]}`}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Status annunciator: a lit dot and a short state word. */
export function Status({ tone = "chute", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`label-inst inline-flex items-center gap-2 ${TONE[tone]}`}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}
