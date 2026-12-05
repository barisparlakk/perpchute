/** PerpChute mark: a parachute canopy with rigging lines. Inherits currentColor. */
export function ParachuteMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <path d="M3 14C3 7.4 8.8 3 16 3s13 4.4 13 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M3 14c2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 14l11 12M9.5 14l4.5 12M22.5 14L18 26M29 14L18 26" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" opacity=".7" />
      <rect x="13" y="25" width="6" height="4" rx="1" fill="currentColor" />
    </svg>
  );
}
