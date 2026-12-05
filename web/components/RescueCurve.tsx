/**
 * Illustrative (not data): risk score climbs toward liquidation, the chute is deployed
 * at the trigger line, and the score falls back to the target. The un-rescued path is dashed.
 */
export function RescueCurve() {
  return (
    <svg viewBox="0 0 360 220" className="h-auto w-full" role="img" aria-label="Illustration: a rescue pulls the risk score back below the trigger before liquidation">
      <defs>
        <linearGradient id="rc-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="var(--color-chute)" stopOpacity=".25" />
          <stop offset="1" stopColor="var(--color-chute)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* thresholds */}
      <line x1="0" x2="360" y1="30" y2="30" stroke="var(--color-danger)" strokeOpacity=".5" strokeDasharray="3 5" />
      <text x="356" y="24" textAnchor="end" fontSize="10" fill="var(--color-danger)">liquidation · 1000</text>
      <line x1="0" x2="360" y1="72" y2="72" stroke="var(--color-chute)" strokeOpacity=".6" strokeDasharray="3 5" />
      <text x="356" y="66" textAnchor="end" fontSize="10" fill="var(--color-chute)">trigger · 800</text>
      <line x1="0" x2="360" y1="114" y2="114" stroke="var(--color-safe)" strokeOpacity=".5" strokeDasharray="3 5" />
      <text x="356" y="108" textAnchor="end" fontSize="10" fill="var(--color-safe)">target · 600</text>
      {/* path without PerpChute */}
      <path d="M190 72 C 215 55, 230 40, 250 30" stroke="var(--color-mute)" strokeWidth="1.5" strokeDasharray="4 4" fill="none" />
      <circle cx="250" cy="30" r="4" fill="var(--color-danger)" />
      {/* path with PerpChute */}
      <path d="M0 170 C 50 160, 90 150, 120 130 S 170 85, 190 72 L 200 118 C 230 124, 280 122, 360 128 L 360 220 L 0 220 Z" fill="url(#rc-fill)" />
      <path d="M0 170 C 50 160, 90 150, 120 130 S 170 85, 190 72 L 200 118 C 230 124, 280 122, 360 128" stroke="var(--color-chute)" strokeWidth="2.5" fill="none" strokeLinejoin="round" />
      <circle cx="190" cy="72" r="5" fill="var(--color-ink)" stroke="var(--color-chute)" strokeWidth="2.5" />
      <text x="180" y="62" textAnchor="end" fontSize="11" fill="var(--color-text)">chute deployed</text>
      <text x="206" y="150" fontSize="11" fill="var(--color-mute)">−25% of the position</text>
      <text x="206" y="165" fontSize="11" fill="var(--color-mute)">score 870 → 540</text>
    </svg>
  );
}
