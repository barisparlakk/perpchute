import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { DemoBanner } from "@/components/DemoBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Providers } from "./providers";
import "./globals.css";

const sans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex-sans", display: "swap" });
const mono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-plex-mono", display: "swap" });

const DESCRIPTION =
  "A parachute for leveraged traders on Phoenix: an on-chain guard that steps in before liquidation, cancelling risky orders or trimming the position, and only keeps the change if margin health actually improved.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://perpchute.com"),
  title: { default: "PerpChute · a parachute for your perp", template: "%s · PerpChute" },
  description: DESCRIPTION,
  applicationName: "PerpChute",
  openGraph: {
    type: "website",
    siteName: "PerpChute",
    title: "PerpChute · a parachute for your perp",
    description: DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: "PerpChute · a parachute for your perp", description: DESCRIPTION },
};

export const viewport: Viewport = { themeColor: "#0e1012", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <Providers>
          <SiteHeader />
          <DemoBanner />
          <div className="flex-1">{children}</div>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
