"use client";

import { FORK_ENABLED, useNetwork } from "./NetworkProvider";

export function NetworkSwitch() {
  const { network, setNetwork } = useNetwork();
  if (!FORK_ENABLED) {
    return <span className="border-line text-mute hidden rounded-full border px-3 py-1 text-xs sm:inline">Mainnet · read-only</span>;
  }
  return (
    <div role="radiogroup" aria-label="Network" className="border-line hidden rounded-full border p-0.5 text-xs sm:flex">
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
          className={`rounded-full px-3 py-1 ${network === n ? (n === "fork" ? "bg-chute text-black" : "bg-line text-text") : "text-mute hover:text-text"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
