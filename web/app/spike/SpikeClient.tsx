"use client";

import { useState } from "react";
import { createPhoenixClient } from "@ellipsis-labs/rise";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PHOENIX_API_URL_DEFAULT } from "@ripcord/shared";

type Result = { path: string; ms: number; ok: boolean; body: unknown };

export function SpikeClient() {
  const { publicKey, wallet } = useWallet();
  const [authority, setAuthority] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const target = authority.trim() || publicKey?.toBase58() || "";

  async function readInBrowser() {
    const started = performance.now();
    try {
      const client = createPhoenixClient({ apiUrl: PHOENIX_API_URL_DEFAULT, ws: false });
      const state = await client.api.traders().getTraderStateSnapshot(target, { traderPdaIndex: 0 });
      push({ path: "browser → perp-api (Rise)", ms: performance.now() - started, ok: true, body: state });
    } catch (err) {
      push({ path: "browser → perp-api (Rise)", ms: performance.now() - started, ok: false, body: String(err) });
    }
  }

  async function readViaServer() {
    const started = performance.now();
    const res = await fetch(`/api/phoenix/trader/${target}`);
    const body = await res.json().catch(() => null);
    push({ path: "browser → /api/phoenix → Hawkeye (RPC simulate)", ms: performance.now() - started, ok: res.ok, body });
  }

  function push(r: Result) {
    setResults((prev) => [r, ...prev].slice(0, 6));
  }

  return (
    <section className="mt-8 space-y-6">
      <div className="flex items-center gap-4">
        <WalletMultiButton />
        <span className="text-mute text-sm">{wallet ? `${wallet.adapter.name} connected` : "Solflare first; Phantom / Backpack via Wallet Standard"}</span>
      </div>

      <div className="space-y-2">
        <label className="text-mute block text-sm" htmlFor="authority">
          Phoenix trader authority (defaults to the connected wallet)
        </label>
        <input
          id="authority"
          className="border-line bg-panel w-full rounded-md border px-3 py-2 font-mono text-sm"
          value={authority}
          onChange={(e) => setAuthority(e.target.value)}
          placeholder={publicKey?.toBase58() ?? "base58 wallet address"}
        />
        <div className="flex gap-3">
          <button disabled={!target} onClick={readInBrowser} className="bg-chute rounded-full px-4 py-2 text-sm text-black disabled:opacity-40">
            Read in browser
          </button>
          <button disabled={!target} onClick={readViaServer} className="border-line rounded-full border px-4 py-2 text-sm disabled:opacity-40">
            Read via route handler
          </button>
        </div>
      </div>

      {results.map((r, i) => (
        <div key={i} className="border-line bg-panel rounded-md border p-3">
          <p className="text-sm">
            <span className={r.ok ? "text-safe" : "text-danger"}>{r.ok ? "OK" : "FAIL"}</span> · {r.path} · {Math.round(r.ms)} ms
          </p>
          <pre className="text-mute mt-2 max-h-64 overflow-auto text-xs">{JSON.stringify(r.body, null, 2)}</pre>
        </div>
      ))}
    </section>
  );
}
