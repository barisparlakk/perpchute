import type { TraderRef } from "@ripcord/shared";
import type { Registry } from "./index";

export type JsonRpc = <T>(method: string, params: unknown[]) => Promise<T>;

/**
 * Shadow discovery (D-201): recent Phoenix fills → tx signers → every subaccount with an open position.
 * Read-only: uses Phoenix REST + getTransaction. Results are cached for `ttlMs` to stay inside free rate limits.
 */
export class FillsDiscoveryRegistry implements Registry {
  private cache: { at: number; traders: TraderRef[] } | null = null;

  constructor(
    private readonly opts: {
      phoenixApiUrl: string;
      rpc: JsonRpc;
      symbols?: string[];
      fillsPerSymbol?: number;
      maxTxs?: number;
      ttlMs?: number;
      /** authorities that sign Phoenix txs but are not traders (Flight sponsors etc.) */
      ignore?: string[];
    }
  ) {}

  async list(): Promise<TraderRef[]> {
    const ttl = this.opts.ttlMs ?? 5 * 60_000;
    if (this.cache && Date.now() - this.cache.at < ttl) return this.cache.traders;
    const traders = await this.discover();
    this.cache = { at: Date.now(), traders };
    return traders;
  }

  private async discover(): Promise<TraderRef[]> {
    const sigs = new Set<string>();
    for (const sym of this.opts.symbols ?? ["SOL", "BTC", "ETH"]) {
      const r = await fetch(new URL(`/v1/trades/${encodeURIComponent(sym)}/fills?limit=${this.opts.fillsPerSymbol ?? 20}`, this.opts.phoenixApiUrl));
      if (!r.ok) continue;
      const j = (await r.json()) as { data?: { transactionSignature: string }[] };
      j.data?.forEach((f) => sigs.add(f.transactionSignature));
    }
    const ignore = new Set(this.opts.ignore ?? []);
    const authorities = new Set<string>();
    for (const sig of [...sigs].slice(0, this.opts.maxTxs ?? 30)) {
      try {
        const tx = await this.opts.rpc<any>("getTransaction", [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
        for (const k of tx?.transaction?.message?.accountKeys ?? []) if (k.signer && !ignore.has(k.pubkey)) authorities.add(k.pubkey);
      } catch {
        /* rate limited or pruned: skip */
      }
    }
    const out: TraderRef[] = [];
    for (const authority of authorities) {
      try {
        const r = await fetch(new URL(`/v1/trader/state/${authority}`, this.opts.phoenixApiUrl));
        if (!r.ok) continue;
        const s: any = await r.json();
        for (const sa of s?.snapshot?.subaccounts ?? []) {
          if ((sa.positions ?? []).some((p: any) => BigInt(p.basePositionLots) !== 0n)) {
            out.push({ authority, pdaIndex: s.traderPdaIndex ?? 0, subaccountIndex: sa.subaccountIndex });
          }
        }
      } catch {
        /* skip */
      }
    }
    return out;
  }
}
