import { NextResponse } from "next/server";
import { isAddress } from "@solana/kit";
import { PRESETS, type PresetName } from "@ripcord/shared";
import { getTraderView } from "@/lib/traderView";

export const dynamic = "force-dynamic";

/** GET /api/trader/{authority}?pda_index=0&preset=balanced → TraderView (read-only). */
export async function GET(req: Request, ctx: { params: Promise<{ authority: string }> }) {
  const { authority } = await ctx.params;
  if (!isAddress(authority)) return NextResponse.json({ error: "Not a valid Solana address." }, { status: 400 });
  const url = new URL(req.url);
  const n = Number(url.searchParams.get("pda_index") ?? 0);
  const pdaIndex = Number.isInteger(n) && n >= 0 && n <= 255 ? n : 0;
  const p = url.searchParams.get("preset") ?? "balanced";
  const preset: PresetName = p in PRESETS ? (p as PresetName) : "balanced";
  try {
    return NextResponse.json(await getTraderView(authority, pdaIndex, preset));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message.replace(/https?:\/\/\S+/g, "<url>") }, { status: 502 });
  }
}
