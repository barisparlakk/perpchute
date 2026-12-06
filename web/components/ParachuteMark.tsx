/** PerpChute mark: a canopy drawn like a gauge face (semicircle, gores) with lines to the payload. Inherits currentColor. */
export function ParachuteMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <path d="M3.5 15.5a12.5 12.5 0 0 1 25 0z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M16 3v12.5M9.75 4.7l3.1 10.8M22.25 4.7l-3.1 10.8" stroke="currentColor" strokeWidth="1.25" opacity=".55" />
      <path d="M3.5 15.5 14.6 26M28.5 15.5 17.4 26M12.85 15.5l1.9 10.5M19.15 15.5l-1.9 10.5" stroke="currentColor" strokeWidth="1.1" opacity=".75" />
      <rect x="13.5" y="25.5" width="5" height="4" rx=".75" fill="currentColor" />
    </svg>
  );
}
