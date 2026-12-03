"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Network } from "@/lib/env";

/** Fork is a local-demo network (RPC_URL_FORK on the server). The public site only offers mainnet shadow mode. */
export const FORK_ENABLED = process.env.NEXT_PUBLIC_FORK_ENABLED === "1";
const DEFAULT: Network = FORK_ENABLED && process.env.NEXT_PUBLIC_DEFAULT_NETWORK === "fork" ? "fork" : "mainnet";
const KEY = "ripcord.network";

const Ctx = createContext<{ network: Network; setNetwork: (n: Network) => void }>({ network: DEFAULT, setNetwork: () => {} });

export function NetworkProvider({ children }: { children: ReactNode }) {
  const [network, setNetworkState] = useState<Network>(DEFAULT);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved === "fork" && FORK_ENABLED) setNetworkState("fork");
      if (saved === "mainnet") setNetworkState("mainnet");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const setNetwork = (n: Network) => {
    const next = n === "fork" && !FORK_ENABLED ? "mainnet" : n;
    setNetworkState(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* ignore */
    }
  };

  return <Ctx.Provider value={{ network, setNetwork }}>{children}</Ctx.Provider>;
}

export const useNetwork = () => useContext(Ctx);
