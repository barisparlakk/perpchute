import { ImageResponse } from "next/og";

export const alt = "PerpChute: a parachute for your perp";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 80, background: "#0b0d10", color: "#e6e9ed" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <svg width="96" height="96" viewBox="0 0 32 32" fill="none">
            <path d="M3 14C3 7.4 8.8 3 16 3s13 4.4 13 11" stroke="#ff6a1a" strokeWidth="2" strokeLinecap="round" />
            <path d="M3 14c2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0 2.2-1.6 4.3-1.6 6.5 0" stroke="#ff6a1a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M3 14l11 12M9.5 14l4.5 12M22.5 14L18 26M29 14L18 26" stroke="#ff6a1a" strokeWidth="1.25" strokeLinecap="round" opacity=".7" />
            <rect x="13" y="25" width="6" height="4" rx="1" fill="#ff6a1a" />
          </svg>
          <div style={{ fontSize: 88, fontWeight: 700, letterSpacing: -2 }}>PerpChute</div>
        </div>
        <div style={{ marginTop: 40, fontSize: 52, fontWeight: 600, lineHeight: 1.15 }}>Liquidators get paid when you lose.</div>
        <div style={{ fontSize: 52, fontWeight: 600, lineHeight: 1.15, color: "#ff6a1a" }}>Rescuers get paid when you don&apos;t.</div>
        <div style={{ marginTop: 40, fontSize: 30, color: "#8b95a1" }}>Verified liquidation rescue for Phoenix perps on Solana</div>
      </div>
    ),
    size,
  );
}
