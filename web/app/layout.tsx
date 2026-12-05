import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DemoBanner } from "@/components/DemoBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Providers } from "./providers";
import "./globals.css";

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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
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
