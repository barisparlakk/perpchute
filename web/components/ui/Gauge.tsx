/**
 * Semicircle instrument gauge (SVG, server-rendered). The needle's final angle is in the markup, so the
 * reading is right without JavaScript; CSS only settles it from rest once (off under reduced motion).
 *
 * Scale runs left (min) to right (max) over 180°. Bands colour a stretch of the scale (red only for
 * liquidation), marks are notches with a short label (the policy trigger), the value arc is amber.
 */

export type GaugeTone = "chute" | "danger" | "safe" | "mute";

export interface GaugeBand {
  from: number;
  to: number;
  tone: GaugeTone;
}

export interface GaugeMark {
  value: number;
  label: string;
  tone?: GaugeTone;
}

interface GaugeProps {
  min: number;
  max: number;
  /** null = no reading: the needle rests at min and the value arc is not drawn. */
  value: number | null;
  majorStep: number;
  minorStep: number;
  /** Which major ticks get a number. Defaults to every major tick. */
  labelStep?: number;
  format?: (v: number) => string;
  bands?: GaugeBand[];
  marks?: GaugeMark[];
  /** Accessible name, e.g. "Margin score 862 of 1000". */
  title: string;
  className?: string;
}

const CX = 160;
const CY = 160;
const R = 132;

const TONE: Record<GaugeTone, string> = {
  chute: "var(--color-chute)",
  danger: "var(--color-danger)",
  safe: "var(--color-safe)",
  mute: "var(--color-mute)",
};

/** Angle in degrees, 0 = straight up, −90 = min (left), +90 = max (right). */
function angleOf(v: number, min: number, max: number): number {
  const f = Math.min(1, Math.max(0, (v - min) / (max - min)));
  return -90 + 180 * f;
}

function polar(angleDeg: number, r: number): [number, number] {
  const a = (angleDeg * Math.PI) / 180;
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)];
}

function arcPath(fromDeg: number, toDeg: number, r: number): string {
  const [x0, y0] = polar(fromDeg, r);
  const [x1, y1] = polar(toDeg, r);
  const large = toDeg - fromDeg > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function Gauge({
  min,
  max,
  value,
  majorStep,
  minorStep,
  labelStep,
  format = (v) => String(v),
  bands = [],
  marks = [],
  title,
  className = "",
}: GaugeProps) {
  const ticks: { v: number; major: boolean; label: boolean }[] = [];
  const eps = minorStep / 1000;
  for (let v = min; v <= max + eps; v += minorStep) {
    const rv = r2(v);
    const major = Math.abs(rv / majorStep - Math.round(rv / majorStep)) < 1e-6;
    const lab = major && Math.abs(rv / (labelStep ?? majorStep) - Math.round(rv / (labelStep ?? majorStep))) < 1e-6;
    ticks.push({ v: rv, major, label: lab });
  }

  const needleDeg = value == null ? -90 : angleOf(value, min, max);

  return (
    <svg viewBox="-36 0 392 178" role="img" aria-label={title} className={`block w-full ${className}`}>
      {/* track */}
      <path d={arcPath(-90, 90, R)} fill="none" stroke="var(--color-line-strong)" strokeWidth="1" />

      {/* bands, just inside the track */}
      {bands.map((b, i) => (
        <path
          key={i}
          d={arcPath(angleOf(b.from, min, max), angleOf(b.to, min, max), R - 4)}
          fill="none"
          stroke={TONE[b.tone]}
          strokeWidth="6"
          opacity={b.tone === "danger" ? 0.85 : 0.5}
        />
      ))}

      {/* value arc */}
      {value != null && value > min && (
        <path
          className="arc-value"
          d={arcPath(-90, needleDeg, R + 5)}
          fill="none"
          stroke="var(--color-chute)"
          strokeWidth="3"
          pathLength={1}
          strokeDasharray="1"
          style={{ ["--len" as string]: 1 }}
        />
      )}

      {/* ticks */}
      {ticks.map((t) => {
        const a = angleOf(t.v, min, max);
        const [x0, y0] = polar(a, R - 10);
        const [x1, y1] = polar(a, R - (t.major ? 22 : 15));
        return (
          <line
            key={t.v}
            x1={r2(x0)}
            y1={r2(y0)}
            x2={r2(x1)}
            y2={r2(y1)}
            stroke={t.major ? "var(--color-mute)" : "var(--color-faint)"}
            strokeWidth={t.major ? 1.5 : 1}
          />
        );
      })}
      {ticks
        .filter((t) => t.label)
        .map((t) => {
          const a = angleOf(t.v, min, max);
          const [x, y] = polar(a, R - 38);
          return (
            <text
              key={`l${t.v}`}
              x={r2(x)}
              y={r2(y)}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="var(--color-mute)"
              style={{ font: "500 11px var(--font-geist-mono), monospace", fontVariantNumeric: "tabular-nums" }}
            >
              {format(t.v)}
            </text>
          );
        })}

      {/* marks: notch outside the arc + label */}
      {marks.map((m) => {
        const a = angleOf(m.value, min, max);
        const [tx, ty] = polar(a, R + 9);
        const [bx0, by0] = polar(a - 2.2, R + 17);
        const [bx1, by1] = polar(a + 2.2, R + 17);
        const [lx, ly] = polar(a, R + 26);
        const color = TONE[m.tone ?? "chute"];
        const anchor = a < -12 ? "end" : a > 12 ? "start" : "middle";
        return (
          <g key={`m${m.value}`}>
            <path d={`M ${r2(tx)} ${r2(ty)} L ${r2(bx0)} ${r2(by0)} L ${r2(bx1)} ${r2(by1)} Z`} fill={color} />
            <text
              x={r2(lx)}
              y={r2(ly)}
              textAnchor={anchor}
              dominantBaseline="middle"
              fill={color}
              style={{ font: "500 10px var(--font-geist-mono), monospace", letterSpacing: "0.06em", textTransform: "uppercase" }}
            >
              {m.label}
            </text>
          </g>
        );
      })}

      {/* needle */}
      <g className="needle" style={{ transformOrigin: `${CX}px ${CY}px`, ["--to" as string]: `${r2(needleDeg)}deg` }}>
        <line x1={CX} y1={CY + 12} x2={CX} y2={CY - (R - 16)} stroke={value == null ? "var(--color-faint)" : "var(--color-chute)"} strokeWidth="2" strokeLinecap="round" />
      </g>
      <circle cx={CX} cy={CY} r="7" fill="var(--color-ink)" stroke="var(--color-line-strong)" strokeWidth="1.5" />
      <circle cx={CX} cy={CY} r="2" fill="var(--color-text)" />
    </svg>
  );
}
