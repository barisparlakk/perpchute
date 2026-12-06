/**
 * PerpChute mark, the P-chute monogram (issue #28): the stem is the parachute lines, the orange bowl's hole is a tiny
 * canopy. The stem takes currentColor (white on dark, ink on light); `mono` draws the bowl in currentColor too, for
 * muted states. Below ~32px the canopy hole closes up and it still reads as a P.
 */
export function ParachuteMark({ className = "h-6 w-6", mono = false }: { className?: string; mono?: boolean }) {
  return (
    <svg viewBox="9 6 38 53" aria-hidden="true" className={className}>
      <path
        fillRule="evenodd"
        fill={mono ? "currentColor" : "#FF6A1A"}
        d="M19 9H31A17 17 0 0 1 31 43H19Z M26.5 28A7.5 7.5 0 0 1 41.5 28a2.5 2.5 0 0 0-5 0a2.5 2.5 0 0 0-5 0a2.5 2.5 0 0 0-5 0Z"
      />
      <rect x="14" y="9" width="10" height="47" rx="5" fill="currentColor" />
    </svg>
  );
}

/** Wordmark: "Perp" in the text colour, "Chute" in brand orange, bold and tight. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-[-0.04em] ${className}`}>
      <span className="text-text">Perp</span>
      <span className="text-chute">Chute</span>
    </span>
  );
}

/** Mark + wordmark lockup. */
export function Logo({ className = "", markClass = "h-7 w-[1.3rem]" }: { className?: string; markClass?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <ParachuteMark className={`text-text ${markClass}`} />
      <Wordmark />
    </span>
  );
}
