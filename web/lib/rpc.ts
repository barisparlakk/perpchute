import "server-only";
import { serverRpcUrl, type Network } from "./env";

export class RpcUnavailable extends Error {}

/** JSON-RPC call against the server-side RPC for a network. Never leaks the URL in errors. */
export async function rpcCall<T>(network: Network, method: string, params: unknown[]): Promise<T> {
  const url = serverRpcUrl(network);
  if (!url) throw new RpcUnavailable(`no RPC configured for ${network}`);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new RpcUnavailable(network === "fork" ? "local fork RPC is not running" : "mainnet RPC unreachable");
  }
  if (!res.ok) throw new RpcUnavailable(`RPC ${method} failed with HTTP ${res.status}`);
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error) throw new Error(`RPC ${method}: ${json.error.message ?? "error"}`);
  return json.result as T;
}

export async function getMultipleAccounts(network: Network, addresses: string[]) {
  const r = await rpcCall<{ value: ({ data: [string, string]; owner: string; executable: boolean; lamports: number } | null)[] }>(
    network,
    "getMultipleAccounts",
    [addresses, { encoding: "base64", commitment: "confirmed" }],
  );
  return r.value.map((a) => (a ? { ...a, bytes: Uint8Array.from(Buffer.from(a.data[0], "base64")) } : null));
}
