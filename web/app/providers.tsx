"use client";

import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import "@solana/wallet-adapter-react-ui/styles.css";

/**
 * Solflare is registered explicitly (listed first). Phantom, Backpack and any other
 * Wallet Standard wallet are discovered automatically by WalletProvider.
 * The RPC endpoint is our own /api/rpc proxy so the Helius key never reaches the browser.
 */
export function Providers({ children }: { children: ReactNode }) {
  const endpoint = useMemo(() => {
    const origin = typeof window === "undefined" ? "http://localhost:3000" : window.location.origin;
    return `${origin}/api/rpc?network=mainnet`;
  }, []);
  const wallets = useMemo(() => [new SolflareWalletAdapter()], []);

  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
