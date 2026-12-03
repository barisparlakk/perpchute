import { NextResponse } from "next/server";
import { isAddress } from "@solana/kit";
import { serverRpcUrl } from "@/lib/env";
import { readHawkeyeMargin } from "@/lib/hawkeye";
import { phoenix } from "@/lib/phoenix";

export const dynamic = "force-dynamic";

// Trader margin/risk for a Phoenix authority.
// Primary: Hawkeye viewMargin simulated over our mainnet RPC (works without perp-api.phoenix.trade).
// ?source=rest additionally tries the Phoenix REST trader-state snapshot.
export async function GET(req: Request, ctx: { params: Promise<{ authority: string }> }) {
  const { authority } = await ctx.params;
  if (!isAddress(authority)) {
    return NextResponse.json({ error: "invalid authority" }, { status: 400 });
  }
  const url = new URL(req.url);
  const pdaIndex = clampIndex(url.searchParams.get("pda_index"));
  const sub = clampIndex(url.searchParams.get("sub"));
  const rpcUrl = serverRpcUrl("mainnet");
  if (!rpcUrl) return NextResponse.json({ error: "RPC_URL_MAINNET is not configured" }, { status: 503 });

  const started = Date.now();
  try {
    const margin = await readHawkeyeMargin(rpcUrl, authority, pdaIndex, sub);
    let rest: unknown;
    if (url.searchParams.get("source") === "rest") {
      rest = await phoenix()
        .api.traders()
        .getTraderStateSnapshot(authority, { traderPdaIndex: pdaIndex })
        .catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) }));
    }
    return NextResponse.json({ ms: Date.now() - started, source: "hawkeye-rpc", margin, rest });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Never echo upstream URLs (RPC key).
    return NextResponse.json({ ms: Date.now() - started, error: message.replace(/https?:\/\/\S+/g, "<rpc>") }, { status: 502 });
  }
}

function clampIndex(v: string | null): number {
  const n = Number(v ?? 0);
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : 0;
}
