"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function AuthorityForm({ initial = "" }: { initial?: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        if (!BASE58.test(v)) return setError("That doesn't look like a Solana address.");
        setError(null);
        router.push(`/shadow/${v}`);
      }}
    >
      <label htmlFor="authority" className="sr-only">Phoenix trader wallet address</label>
      <input
        id="authority"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Phoenix trader wallet address"
        autoComplete="off"
        spellCheck={false}
        className="border-line bg-panel focus:border-chute min-w-0 flex-1 rounded-full border px-4 py-2.5 font-mono text-sm outline-none"
      />
      <button className="bg-chute rounded-full px-5 py-2.5 text-sm font-medium text-black hover:brightness-110">Check risk</button>
      {error && <p className="text-danger text-sm sm:self-center">{error}</p>}
    </form>
  );
}
