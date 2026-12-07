/**
 * Landing artwork pieces: the painted scenes (web/public/landing, made by web/scripts/landing-art.py), the film grain
 * over them, and the orange canopy that hangs in the sky. Pure SVG/CSS, server-rendered.
 */

/** A falling reserve canopy: orange gores, lines down to a small payload. Sways gently unless motion is reduced. */
export function Chute({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 150" aria-hidden="true" className={`chute-drift ${className}`}>
      <defs>
        <linearGradient id="chute-shade" x1="0" x2="1">
          <stop offset="0" stopColor="#c94a10" />
          <stop offset="0.45" stopColor="#ff7a2e" />
          <stop offset="1" stopColor="#d5541a" />
        </linearGradient>
      </defs>
      {/* canopy: a dome with a scalloped skirt */}
      <path
        d="M8 46 C10 18 34 4 60 4 C86 4 110 18 112 46 Q104 40 95 46 Q86 40 78 46 Q69 40 60 46 Q51 40 42 46 Q34 40 25 46 Q16 40 8 46 Z"
        fill="url(#chute-shade)"
      />
      {/* gore seams */}
      <path d="M60 4 V46 M60 4 Q40 18 42 46 M60 4 Q80 18 78 46 M60 4 Q27 16 25 46 M60 4 Q93 16 95 46" stroke="#a63c0c" strokeOpacity="0.45" strokeWidth="1" fill="none" />
      {/* suspension lines */}
      <path d="M9 46 L58 118 M25 46 L59 118 M42 46 L59.5 118 M60 46 V118 M78 46 L60.5 118 M95 46 L61 118 M111 46 L62 118" stroke="#f3efe4" strokeOpacity="0.55" strokeWidth="0.7" />
      {/* payload */}
      <rect x="54.5" y="117" width="11" height="15" rx="2.5" fill="#1b1f22" />
      <rect x="57" y="112" width="6" height="6" rx="3" fill="#1b1f22" />
    </svg>
  );
}

/** A painted scene as a background layer, with grain and an optional bottom scrim for text. */
export function Scene({
  src,
  scrim = false,
  position = "center",
  parallax,
}: {
  src: string;
  scrim?: boolean;
  position?: string;
  /** Scroll speed of the scene relative to the page (0.15 = drifts down 15% of the scroll); see ScrollMotion. */
  parallax?: number;
}) {
  return (
    <>
      <div
        aria-hidden
        data-parallax={parallax}
        className={`absolute inset-x-0 bottom-0 bg-cover will-change-transform ${parallax ? "-top-[22%]" : "top-0"}`}
        style={{ backgroundImage: `url(${src})`, backgroundPosition: position }}
      />
      {scrim && <div aria-hidden className="land-scrim absolute inset-0" />}
      <div aria-hidden className="land-grain absolute inset-0" />
    </>
  );
}
