import { NextResponse } from "next/server";
import { address, isAddress } from "@solana/kit";
import { decodeTrader, getPhoenixTraderSubaccountAddress } from "@ellipsis-labs/rise";
import type { RiskTier } from "@ripcord/shared";
import { guardAccounts, guardProgramId } from "@/lib/guard";
import { getMultipleAccounts, RpcUnavailable } from "@/lib/rpc";
import { phoenix } from "@/lib/phoenix";
import { getTraderView } from "@/lib/traderView";
import type { Network } from "@/lib/env";

export const dynamic = "force-dynamic";

export interface ProtectAccount {
  pdaIndex: number;
  subaccountIndex: number;
  trader: string;
  exists: boolean;
  positionAuthority: string | null;
  delegation: "self" | "ripcord" | "other" | "unknown";
  protection: string;
  protectionExists: boolean;
  escrow: string;
  tier: RiskTier | null;
  score: number | null;
  positions: number;
}

const DEFAULT_PUBKEY = "11111111111111111111111111111111";

/** GET /api/protect/accounts?network=mainnet|fork&owner=<wallet> → the owner's Phoenix trader subaccounts + delegation state. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const network: Network = url.searchParams.get("network") === "fork" ? "fork" : "mainnet";
  const owner = url.searchParams.get("owner") ?? "";
  if (!isAddress(owner)) return NextResponse.json({ error: "invalid owner" }, { status: 400 });

  // Which subaccounts exist: Phoenix REST lists them (fork accounts are clones of mainnet ones).
  let indices = [0];
  const risk = new Map<number, { tier: RiskTier; score: number; positions: number }>();
  try {
    if (network === "mainnet") {
      const view = await getTraderView(owner, 0, "balanced");
      for (const s of view.subaccounts) risk.set(s.trader.subaccountIndex, { tier: s.tier, score: s.score, positions: s.positions.length });
      indices = [...new Set([0, ...view.subaccounts.map((s) => s.trader.subaccountIndex)])];
    } else {
      const snap = await phoenix().api.traders().getTraderStateSnapshot(owner, { traderPdaIndex: 0 });
      indices = [...new Set([0, ...snap.snapshot.subaccounts.filter((s) => s.positions.length > 0).map((s) => s.subaccountIndex)])];
    }
  } catch {
    /* fall back to subaccount 0 */
  }
  indices.sort((a, b) => a - b);

  try {
    const traders = await Promise.all(
      indices.map((i) => getPhoenixTraderSubaccountAddress({ authority: address(owner) as never, traderPdaIndex: 0, subaccountIndex: i })),
    );
    const guards = await Promise.all(traders.map((t) => guardAccounts(address(owner), t)));
    const infos = await getMultipleAccounts(network, [...traders, ...guards.map((g) => g.protection)]);

    const accounts: ProtectAccount[] = indices.map((i, k) => {
      const info = infos[k];
      let positionAuthority: string | null = null;
      if (info) {
        try {
          positionAuthority = decodeTrader(info.bytes).positionAuthority;
        } catch {
          positionAuthority = null;
        }
      }
      const g = guards[k];
      const delegation: ProtectAccount["delegation"] = !positionAuthority
        ? "unknown"
        : positionAuthority === g.protection
          ? "ripcord"
          : positionAuthority === owner || positionAuthority === DEFAULT_PUBKEY
            ? "self"
            : "other";
      const r = risk.get(i);
      return {
        pdaIndex: 0,
        subaccountIndex: i,
        trader: traders[k],
        exists: info !== null,
        positionAuthority,
        delegation,
        protection: g.protection,
        protectionExists: infos[indices.length + k] !== null,
        escrow: g.escrow,
        tier: r?.tier ?? null,
        score: r?.score ?? null,
        positions: r?.positions ?? 0,
      };
    });
    return NextResponse.json({ network, owner, guard: { programId: guardProgramId() }, accounts });
  } catch (err) {
    const message = err instanceof RpcUnavailable || err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
