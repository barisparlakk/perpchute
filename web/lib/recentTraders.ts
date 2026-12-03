import "server-only";
import { PHOENIX_PROGRAM_ADDRESS } from "@ellipsis-labs/rise";
import { serverRpcUrl } from "./env";

let cache: { at: number; value: Promise<string[]> } | undefined;

/** Fee-payer/signers of the most recent successful Phoenix transactions (public on-chain data). Cached 5 min. */
export function recentPhoenixTraders(limit = 6): Promise<string[]> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.value;
  const value = load(limit);
  value.catch(() => (cache = undefined));
  cache = { at: Date.now(), value };
  return value;
}

async function load(limit: number): Promise<string[]> {
  const rpcUrl = serverRpcUrl("mainnet");
  if (!rpcUrl) return [];
  const call = async <T,>(method: string, params: unknown[]): Promise<T> => {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
    });
    const json = (await res.json()) as { result?: T; error?: unknown };
    if (json.error) throw new Error(method);
    return json.result as T;
  };
  const sigs = await call<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [PHOENIX_PROGRAM_ADDRESS, { limit: 30 }]);
  const out = new Set<string>();
  for (const s of sigs) {
    if (out.size >= limit) break;
    if (s.err) continue;
    // Sequential on purpose: Helius free tier rate-limits bursts. v1 transactions exist on mainnet now.
    const tx = await call<{ transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } } } | null>(
      "getTransaction",
      [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 }],
    ).catch(() => null);
    const signer = tx?.transaction.message.accountKeys.find((k) => k.signer)?.pubkey;
    if (signer) out.add(signer);
  }
  return [...out];
}
