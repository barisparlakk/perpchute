"use client";

import { FORK_ENABLED, useNetwork } from "./NetworkProvider";

export function NetworkSwitch() {
  const { network, setNetwork } = useNetwork();
  if (!FORK_ENABLED) {
    return <span className="label-inst border-line-strong hidden items-center gap-2 rounded-sm border px-2.5 py-1.5 sm:inline-flex">
        <span aria-hidden className="bg-mute h-1.5 w-1.5 rounded-full" />
        Mainnet · read-only
      </span>;
  }
  return (
    <div role="radiogroup" aria-label="Network" className="border-line-strong hidden rounded-md border p-0.5 font-mono text-[11px] tracking-[0.04em] sm:flex">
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
          className={`rounded-sm px-2.5 py-1 uppercase ${network === n ? (n === "fork" ? "bg-chute text-ink" : "bg-line text-text") : "text-mute hover:text-text"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
