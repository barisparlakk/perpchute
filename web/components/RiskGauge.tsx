import type { RiskTier } from "@ripcord/shared";

/**
 * Semicircle gauge for the Phoenix-style risk score (MM / effective collateral × 1000).
 * Zones follow the selected policy: target and trigger. 1000 ≈ liquidatable.
 */
export function RiskGauge({ score, tier, trigger, target }: { score: number; tier: RiskTier; trigger: number; target: number }) {
  const R = 90;
  const cx = 110;
  const cy = 105;
  const clamp = (v: number) => Math.max(0, Math.min(1000, v));
  const point = (v: number, r = R) => {
    const a = Math.PI * (1 - clamp(v) / 1000);
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)] as const;
  };
  const arc = (from: number, to: number) => {
    const [x1, y1] = point(from);
    const [x2, y2] = point(to);
    return `M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}`;
  };
  const [nx, ny] = point(score, R - 14);
  const color = tier === "Safe" ? "var(--color-safe)" : tier === "AtRisk" ? "var(--color-warn)" : tier === "Cancellable" ? "var(--color-chute)" : "var(--color-danger)";

  return (
    <svg viewBox="0 0 220 130" className="h-auto w-full max-w-xs" role="img" aria-label={`Risk score ${Math.round(score)} of 1000, tier ${tier}`}>
      <path d={arc(0, target)} stroke="var(--color-safe)" strokeOpacity=".55" strokeWidth="12" fill="none" />
      <path d={arc(target, trigger)} stroke="var(--color-warn)" strokeOpacity=".55" strokeWidth="12" fill="none" />
      <path d={arc(trigger, 1000)} stroke="var(--color-danger)" strokeOpacity=".55" strokeWidth="12" fill="none" />
      {[target, trigger].map((v) => {
        const [x1, y1] = point(v, R - 9);
        const [x2, y2] = point(v, R + 9);
        return <line key={v} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--color-text)" strokeOpacity=".6" strokeWidth="1.5" />;
      })}
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke={color} strokeWidth="3" strokeLinecap="round" style={{ transition: "all 600ms ease" }} />
      <circle cx={cx} cy={cy} r="5" fill={color} />
      <text x={cx} y={cy - 28} textAnchor="middle" fontSize="28" fontWeight="600" fill="var(--color-text)">
        {score >= 1000 ? "1000+" : score < 10 ? score.toFixed(1) : Math.round(score)}
      </text>
      <text x={cx - R} y={cy + 18} textAnchor="middle" fontSize="9" fill="var(--color-mute)">0</text>
      <text x={cx + R} y={cy + 18} textAnchor="middle" fontSize="9" fill="var(--color-mute)">1000</text>
    </svg>
  );
}
