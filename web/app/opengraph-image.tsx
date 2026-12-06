import { ImageResponse } from "next/og";

export const alt = "PerpChute: a parachute for your perp";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const EDGE = "4px solid #ff6a1a";
const CORNERS = [
  { top: 36, left: 36, borderTop: EDGE, borderLeft: EDGE },
  { top: 36, right: 36, borderTop: EDGE, borderRight: EDGE },
  { bottom: 36, left: 36, borderBottom: EDGE, borderLeft: EDGE },
  { bottom: 36, right: 36, borderBottom: EDGE, borderRight: EDGE },
];

export default function OgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 80,
          backgroundColor: "#0e1012",
          backgroundImage: "radial-gradient(circle at 80% 105%, rgba(255,106,26,0.3), rgba(14,16,18,0) 55%)",
          color: "#e6e3dc",
          position: "relative",
        }}
      >
        {/* HUD corner brackets */}
        {CORNERS.map((style, i) => (
          <div key={i} style={{ position: "absolute", width: 56, height: 56, display: "flex", ...style }} />
        ))}
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <svg width="88" height="88" viewBox="0 0 32 32" fill="none">
            <path d="M3 14C3 7.4 8.8 3 16 3s13 4.4 13 11" stroke="#ff6a1a" strokeWidth="2" strokeLinecap="round" />
            <path d="M3 14c2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0" stroke="#ff6a1a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 14l11 12M9.5 14l4.5 12M22.5 14L18 26M29 14L18 26" stroke="#ff6a1a" strokeWidth="1.25" strokeLinecap="round" opacity=".7" />
            <rect x="13" y="25" width="6" height="4" rx="1" fill="#ff6a1a" />
          </svg>
          <div style={{ fontSize: 80, fontWeight: 700, letterSpacing: -3 }}>PerpChute</div>
        </div>
        <div style={{ marginTop: 36, fontSize: 52, fontWeight: 600, lineHeight: 1.12, letterSpacing: -1.5 }}>Liquidators get paid when you lose.</div>
        <div style={{ fontSize: 52, fontWeight: 600, lineHeight: 1.12, letterSpacing: -1.5, color: "#ff6a1a" }}>Rescuers get paid when you don&apos;t.</div>
        <div style={{ marginTop: 36, fontSize: 28, color: "#8b9097", display: "flex" }}>
          Liquidation rescue for Phoenix perps on Solana, replayed on real liquidations
        </div>
      </div>
    ),
    size,
  );
}
