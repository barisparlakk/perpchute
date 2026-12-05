"use client";

import { useNetwork } from "./NetworkProvider";

/** Says honestly what the site does on each network: mainnet is read-only shadow mode, the fork is a local demo. */
export function DemoBanner() {
  const { network } = useNetwork();
  return (
    <div className={`border-line/60 border-t text-xs ${network === "fork" ? "bg-chute/10" : "bg-panel/60"}`}>
      <p className="text-mute mx-auto max-w-6xl px-4 py-2">
        {network === "fork" ? (
          <>
            <span className="text-chute font-medium">Fork demo.</span> Transactions go to a local copy of Solana mainnet with the
            PerpChute Guard deployed. No real funds move.
          </>
        ) : (
          <>
            <span className="text-text font-medium">Hackathon build · shadow mode.</span> This site reads real Phoenix accounts and shows
            what PerpChute would do, but never sends a transaction.
            <span className="hidden sm:inline"> Real rescues run on a local mainnet fork; every number has a badge saying where it comes from.</span>
          </>
        )}
      </p>
    </div>
  );
}
