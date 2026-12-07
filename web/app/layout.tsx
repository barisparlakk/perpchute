import { Analytics } from "@vercel/analytics/next";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { DemoBanner } from "@/components/DemoBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Providers } from "./providers";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

const DESCRIPTION =
  "A parachute for leveraged traders on Phoenix: an on-chain guard that steps in before liquidation, cancelling risky orders or trimming the position, and only keeps the change if margin health actually improved.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://www.perpchute.com"),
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

export const viewport: Viewport = { themeColor: "#060a18", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <Providers>
          <SiteHeader />
          <DemoBanner />
          <div className="relative isolate flex-1">
            <div aria-hidden className="page-glow pointer-events-none absolute inset-x-0 top-0 -z-10 h-[620px]" />
            {children}
          </div>
          <SiteFooter />
        </Providers>
        <Analytics />
      </body>
    </html>
  );
}
