/** Entry point for scripts/*.mts: they import only from here (dependencies resolve from rescuer/). */
import { createPhoenixClient, type PhoenixClient } from "@ellipsis-labs/rise";
import { USDC_MINT } from "./trader";
export * from "./cheats";
export * from "./trader";
export { HawkeyeHealthSource } from "../phoenix/health";
export { Side } from "@ellipsis-labs/rise";
export { getAddressEncoder } from "@solana/kit";

/**
 * Phoenix client for the local fork. The exchange snapshot (market list + account addresses) is loaded ONCE: Rise
 * otherwise re-reads every market every 5 s (plus a 30 s TTL refresh), and on a lazy Surfpool fork each re-read of an
 * account mainnet doesn't have goes remote, so a few clients flood Surfpool's mainnet fetch queue until fetches time
 * out (D-208). Nothing we use changes in the snapshot on a fork: marks, books and traders are read from accounts.
 */
export function forkClient(rpcUrl: string): PhoenixClient {
  return createPhoenixClient({ rpcUrl, ws: false, exchangeMetadata: { rpc: { pollIntervalMs: 0, ttlMs: Number.MAX_SAFE_INTEGER } } } as any);
}

/**
 * A fork client whose exchange snapshot has loaded (D-208). Rise's snapshot reads every Phoenix market account at
 * once; Surfpool fetches accounts from mainnet behind the scenes and answers "Internal error" when that burst is
 * rate-limited. A client whose first load failed stays rejected for good (and an un-awaited rejection kills the
 * process), so retry with fresh clients. Later background refresh failures keep the loaded snapshot (non-fatal).
 */
export async function readyForkClient(rpcUrl: string, o: { tries?: number; log?: (m: string) => void } = {}): Promise<PhoenixClient> {
  const tries = o.tries ?? 8;
  for (let i = 1; ; i++) {
    const c = forkClient(rpcUrl);
    try {
      await Promise.race([c.exchange.ready(), new Promise((_, rej) => setTimeout(() => rej(new Error("snapshot load timed out after 60 s")), 60_000).unref())]);
      if (i > 1) o.log?.(`exchange snapshot loaded on attempt ${i}`);
      fixUsdcMint(c);
      return c;
    } catch (e) {
      if (i >= tries) throw new Error(`exchange snapshot did not load after ${tries} tries: ${(e as Error).message}`);
      o.log?.(`exchange snapshot load ${i}/${tries} failed (${(e as Error).message}); retrying`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}
/**
 * Rise 0.12.1 bug: a snapshot built from RPC (rather than Phoenix's HTTP API) sets `usdcMint` to the canonical mint
 * (PhUSD), so deposits send PhUSD as Ember's input and fail "Input mint mismatch" (6010). Whether a client got the
 * API or the RPC snapshot looked random. The snapshot is frozen, so serve a corrected copy (D-208).
 */
function fixUsdcMint(c: PhoenixClient) {
  const ex: any = c.exchange;
  const orig = ex.snapshot.bind(ex);
  ex.snapshot = () => {
    const s = orig();
    return s?.exchange && s.exchange.usdcMint !== USDC_MINT ? { ...s, exchange: { ...s.exchange, usdcMint: USDC_MINT } } : s;
  };
}
export * from "../executor/guard";
export { buildDelegateTraderIx } from "@ellipsis-labs/rise";
export { PRESETS } from "@ripcord/shared";
export type { PresetName } from "@ripcord/shared";
export { ForkExecutor } from "../executor/index";
export { localPlan } from "../planner/index";
