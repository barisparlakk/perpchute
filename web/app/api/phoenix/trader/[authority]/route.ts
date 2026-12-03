import { NextResponse } from "next/server";
import { isAddress } from "@solana/kit";
import { phoenix } from "@/lib/phoenix";

export const dynamic = "force-dynamic";

// Server-side proxy for Phoenix trader state (spike S6 fallback path).
export async function GET(req: Request, ctx: { params: Promise<{ authority: string }> }) {
  const { authority } = await ctx.params;
  if (!isAddress(authority)) {
    return NextResponse.json({ error: "invalid authority" }, { status: 400 });
  }
  const pdaIndex = Number(new URL(req.url).searchParams.get("pda_index") ?? 0);
  const started = Date.now();
  try {
    const state = await phoenix().api.traders().getTraderStateSnapshot(authority, { traderPdaIndex: pdaIndex });
    return NextResponse.json({ ms: Date.now() - started, state });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ms: Date.now() - started, error: message }, { status: 502 });
  }
}
