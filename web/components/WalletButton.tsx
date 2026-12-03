"use client";

import dynamic from "next/dynamic";

// Rendered client-only: the adapter's button reads window state and would mismatch on hydration.
export const WalletButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false, loading: () => <div className="bg-chute/30 h-10 w-36 rounded-full" /> },
);
