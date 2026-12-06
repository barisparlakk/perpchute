import { ImageResponse } from "next/og";

export const alt = "PerpChute: sleep through the crash, wake up with your position";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Theme A (issue #28): night navy, the dawn glow rising from the bottom, the P-chute app icon and wordmark. */
export default function OgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#060a18",
          backgroundImage:
            "radial-gradient(ellipse at 50% 112%, #9cc3ff 0%, #4a7be0 18%, #1d3478 40%, rgba(6,10,24,0) 68%)",
          color: "#ffffff",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 26 }}>
          <svg width="104" height="104" viewBox="0 0 64 64">
            <rect width="64" height="64" rx="14" fill="#0A1230" />
            <g transform="translate(9.6 9.6) scale(.7)">
              <path
                fillRule="evenodd"
                fill="#FF6A1A"
                d="M19 9H31A17 17 0 0 1 31 43H19Z M26.5 28A7.5 7.5 0 0 1 41.5 28a2.5 2.5 0 0 0-5 0a2.5 2.5 0 0 0-5 0a2.5 2.5 0 0 0-5 0Z"
              />
              <rect x="14" y="9" width="10" height="47" rx="5" fill="#FFFFFF" />
            </g>
          </svg>
          <div style={{ display: "flex", fontSize: 76, fontWeight: 700, letterSpacing: -3 }}>
            <span>Perp</span>
            <span style={{ color: "#ff6a1a" }}>Chute</span>
          </div>
        </div>
        <div style={{ marginTop: 44, fontSize: 64, fontWeight: 700, lineHeight: 1.08, letterSpacing: -2.5 }}>Sleep through the crash.</div>
        <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.08, letterSpacing: -2.5, color: "#b8ceff" }}>
          Wake up with your position.
        </div>
        <div style={{ marginTop: 34, fontSize: 28, color: "#c3ceee", display: "flex" }}>
          Liquidation rescue for Phoenix perps on Solana
        </div>
      </div>
    ),
    size,
  );
}
