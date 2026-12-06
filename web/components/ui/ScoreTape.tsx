/**
 * Horizontal margin-score tape (0 → liquidation), like a vertical-speed tape laid flat: ticks every 100,
 * an amber notch at the policy trigger, a red stretch near liquidation and the fill up to the score.
 */
export function ScoreTape({ score, trigger, max = 1000, className = "" }: { score: number; trigger: number; max?: number; className?: string }) {
  const f = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  const over = score >= trigger;
  const fill = score >= max ? "bg-danger" : over ? "bg-chute" : "bg-mute";
  return (
    <span className={`flex items-center gap-3 ${className}`}>
      <span className="relative block h-4 flex-1" aria-hidden>
        {/* ticks */}
        {Array.from({ length: 11 }, (_, i) => (
          <span key={i} className="bg-line-strong absolute top-0 h-1.5 w-px" style={{ left: `${i * 10}%` }} />
        ))}
        <span className="bg-danger/50 absolute top-2 h-1.5" style={{ left: "90%", right: 0 }} />
        <span className="bg-line absolute inset-x-0 top-2 h-1.5" style={{ right: "10%" }} />
        <span className={`absolute top-2 left-0 h-1.5 ${fill}`} style={{ width: f(score) }} />
        <span className="bg-chute absolute top-0 h-4 w-0.5" style={{ left: f(trigger) }} />
      </span>
      <span className={`readout w-10 shrink-0 text-right text-sm ${over ? "text-chute" : ""}`}>{Math.round(score)}</span>
    </span>
  );
}
