import { NextResponse, type NextRequest } from "next/server";
import { serverRpcUrl, type Network } from "@/lib/env";

// JSON-RPC proxy so the RPC key stays server-side.
// Mainnet is read-only by construction: sendTransaction is never forwarded.
const READ_METHODS = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getLatestBlockhash",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
  "getGenesisHash",
  "getVersion",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getTransaction",
  "getRecentPrioritizationFees",
  "isBlockhashValid",
  "simulateTransaction",
]);
const FORK_ONLY_METHODS = new Set(["sendTransaction", "requestAirdrop"]);

type RpcCall = { method?: unknown };

export async function POST(req: NextRequest) {
  const network: Network = req.nextUrl.searchParams.get("network") === "fork" ? "fork" : "mainnet";
  const body: unknown = await req.json().catch(() => null);
  const calls: RpcCall[] = Array.isArray(body) ? body : [body as RpcCall];
  for (const call of calls) {
    const method = typeof call?.method === "string" ? call.method : "";
    const allowed = READ_METHODS.has(method) || (network === "fork" && FORK_ONLY_METHODS.has(method));
    if (!allowed) {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32601, message: `method not allowed on ${network}: ${method}` } },
        { status: 403 },
      );
    }
  }

  const upstream = serverRpcUrl(network);
  if (!upstream) {
    return NextResponse.json({ error: "RPC_URL_MAINNET is not configured" }, { status: 503 });
  }

  let res: Response;
  try {
    res = await fetch(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    // Never echo the upstream URL: it contains the API key.
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "upstream RPC unreachable" } }, { status: 502 });
  }
  return new NextResponse(res.body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") ?? "application/json" },
  });
}
