import { NextResponse } from "next/server";
import { address, isAddress } from "@solana/kit";
import { getPhoenixTraderSubaccountAddress } from "@ellipsis-labs/rise";
import { phoenixApiUrl } from "@/lib/env";
import { getMultipleAccounts } from "@/lib/rpc";

export const dynamic = "force-dynamic";

/**
 * GET /api/phoenix/access/<wallet> → does this wallet have Phoenix access (an invite)?
 * Same endpoint as Rise's `api.invite().checkWallet()`: GET /v1/invite/check/{wallet} → { whitelisted, whitelisted_at, invite_code_used }.
 * `whitelisted` alone is not enough: wallets that trade on Phoenix today can answer false (seen on live traders, Dec 5),
 * so "no-invite" also requires that the wallet's main Phoenix trader account (pda 0, subaccount 0) is not on mainnet.
 * Any failure is "unknown", never "no-invite": callers then fall back to their normal flow.
 */
export interface PhoenixAccess {
  status: "access" | "no-invite" | "unknown";
  whitelisted?: boolean;
  traderExists?: boolean;
  reason?: string;
}

export async function GET(_req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  if (!isAddress(wallet)) return NextResponse.json({ error: "invalid wallet" }, { status: 400 });
  let body: PhoenixAccess;
  try {
    const res = await fetch(`${phoenixApiUrl()}/v1/invite/check/${wallet}`, { signal: AbortSignal.timeout(5000), next: { revalidate: 60 } });
    if (!res.ok) throw new Error(`Phoenix answered HTTP ${res.status}`);
    const j = (await res.json()) as { whitelisted?: unknown; whitelisted_at?: string | null };
    if (typeof j.whitelisted !== "boolean") throw new Error("unexpected Phoenix response");
    if (j.whitelisted) body = { status: "access", whitelisted: true };
    else {
      const trader = await getPhoenixTraderSubaccountAddress({ authority: address(wallet) as never, traderPdaIndex: 0, subaccountIndex: 0 });
      const [acc] = await getMultipleAccounts("mainnet", [trader]);
      body = { status: acc ? "access" : "no-invite", whitelisted: false, traderExists: !!acc };
    }
  } catch (err) {
    body = { status: "unknown", reason: err instanceof Error && err.name !== "TimeoutError" ? err.message : "no answer in time" };
  }
  return NextResponse.json(body, { headers: { "cache-control": "private, max-age=60" } });
}
