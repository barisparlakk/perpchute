"use client";

import { useNetwork } from "./NetworkProvider";

/** Says plainly what the site does on each network: mainnet is read-only shadow mode, the fork is a local demo. */
export function DemoBanner() {
  const { network } = useNetwork();
  const fork = network === "fork";
  return (
    <div className="mx-auto max-w-6xl px-3 pt-2 sm:px-4">
      <p
        className={`text-mute flex items-baseline gap-2.5 rounded-2xl border px-4 py-2 text-xs leading-relaxed ${
          fork ? "border-chute/25 bg-chute/[0.06]" : "border-white/[0.06] bg-white/[0.02]"
        }`}
      >
        <span className={`shrink-0 font-medium ${fork ? "text-chute" : "text-text"}`}>{fork ? "Fork demo" : "Shadow mode"}</span>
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
