// S6 spike: read real Phoenix trader state on mainnet.
// Usage: pnpm --dir web spike:rise [authority...]   (loads ../.env; never prints it)
// 1. REST (perp-api.phoenix.trade) — may be unreachable from some networks.
// 2. RPC only: Hawkeye viewMargin via simulateTransaction over RPC_URL_MAINNET.
// Without authorities, it picks signers of recent Phoenix transactions.
import { createPhoenixClient, PHOENIX_PROGRAM_ADDRESS } from "@ellipsis-labs/rise";
import { readHawkeyeMargin } from "../lib/hawkeye.ts";

const rpcUrl = process.env.RPC_URL_MAINNET;
if (!rpcUrl) throw new Error("RPC_URL_MAINNET is not set");

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl!, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: T; error?: unknown };
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result as T;
}

async function recentSigners(limit: number): Promise<string[]> {
  const sigs = await rpc<{ signature: string; err: unknown }[]>("getSignaturesForAddress", [PHOENIX_PROGRAM_ADDRESS, { limit: 40 }]);
  const out = new Set<string>();
  for (const s of sigs.filter((s) => !s.err)) {
    if (out.size >= limit) break;
    const tx = await rpc<{ transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } } } | null>(
      "getTransaction",
      [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 }],
    ).catch(() => null);
    const signer = tx?.transaction.message.accountKeys.find((k) => k.signer)?.pubkey;
    if (signer) out.add(signer);
  }
  return [...out];
}

try {
  const t0 = Date.now();
  const client = createPhoenixClient({ ws: false });
  const markets = await client.api.markets().getMarkets();
  console.log(`REST ok: ${markets.length} markets in ${Date.now() - t0} ms`);
} catch (err) {
  console.log("REST unreachable:", (err as Error).message.slice(0, 140));
}

const authorities = process.argv.length > 2 ? process.argv.slice(2) : await recentSigners(6);
for (const authority of authorities) {
  try {
    console.log(JSON.stringify(await readHawkeyeMargin(rpcUrl, authority)));
  } catch (err) {
    console.log(authority, "ERR", (err as Error).message.slice(0, 200));
  }
}
