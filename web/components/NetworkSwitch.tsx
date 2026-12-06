"use client";

import { FORK_ENABLED, useNetwork } from "./NetworkProvider";

export function NetworkSwitch() {
  const { network, setNetwork } = useNetwork();
  if (!FORK_ENABLED) {
    return (
      <span className="text-mute hidden h-[38px] items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 text-xs sm:inline-flex">
        <span aria-hidden className="bg-safe h-1.5 w-1.5 rounded-full shadow-[0_0_8px_var(--color-safe)]" />
        Mainnet · read-only
      </span>
    );
  }
  return (
    <div role="radiogroup" aria-label="Network" className="hidden rounded-full border border-white/[0.08] bg-white/[0.03] p-1 text-xs sm:flex">
      {(
        [
          ["fork", "Fork · local"],
          ["mainnet", "Mainnet · shadow"],
        ] as const
      ).map(([n, label]) => (
        <button
          key={n}
          role="radio"
          aria-checked={network === n}
          onClick={() => setNetwork(n)}
          className={`rounded-full px-3 py-1.5 ${network === n ? (n === "fork" ? "bg-chute text-ink" : "text-text bg-white/[0.1]") : "text-mute hover:text-text"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
