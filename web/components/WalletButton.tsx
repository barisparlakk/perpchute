"use client";

import dynamic from "next/dynamic";

// Rendered client-only: the adapter's button reads window state and would mismatch on hydration.
export const WalletButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false, loading: () => <div className="h-[38px] w-32 rounded-full border border-white/10 bg-white/[0.06]" /> },
);
