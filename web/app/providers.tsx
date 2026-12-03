"use client";

import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { NetworkProvider, useNetwork } from "@/components/NetworkProvider";
import "@solana/wallet-adapter-react-ui/styles.css";

/**
 * Solflare is registered explicitly (listed first). Phantom, Backpack and any other
 * Wallet Standard wallet are discovered automatically by WalletProvider.
 * The RPC endpoint is our own /api/rpc proxy so the Helius key never reaches the browser;
 * it follows the network switch (mainnet = read-only allowlist, fork = local validator).
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <NetworkProvider>
      <Inner>{children}</Inner>
    </NetworkProvider>
  );
}

function Inner({ children }: { children: ReactNode }) {
  const { network } = useNetwork();
  const endpoint = useMemo(() => {
    const origin = typeof window === "undefined" ? "http://localhost:3000" : window.location.origin;
    return `${origin}/api/rpc?network=${network}`;
  }, [network]);
  const wallets = useMemo(() => [new SolflareWalletAdapter()], []);

  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
