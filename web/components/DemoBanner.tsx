"use client";

import { useNetwork } from "./NetworkProvider";

/** Says plainly what the site does on each network: mainnet is read-only shadow mode, the fork is a local demo. */
export function DemoBanner() {
  const { network } = useNetwork();
  const fork = network === "fork";
  return (
    <div className={`border-line border-b text-xs ${fork ? "bg-chute/10" : "bg-panel"}`}>
      <p className="text-mute mx-auto flex max-w-6xl items-baseline gap-3 px-4 py-2 sm:px-6">
        <span className={`label-inst shrink-0 ${fork ? "text-chute" : "text-text"}`}>{fork ? "Fork demo" : "Shadow mode"}</span>
        {fork ? (
          <span>Transactions go to a local copy of Solana mainnet with the PerpChute Guard deployed. No real funds move.</span>
        ) : (
          <span>
            Reads real Phoenix accounts and shows what PerpChute would do. Never sends a transaction.
            <span className="hidden sm:inline"> Real rescues run on a local mainnet fork; every number says where it comes from.</span>
          </span>
        )}
      </p>
    </div>
  );
}
