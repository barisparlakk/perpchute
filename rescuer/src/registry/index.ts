import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { TraderRef } from "@ripcord/shared";

const TraderRefSchema = z.object({
  authority: z.string().min(32).max(44),
  pdaIndex: z.number().int().min(0).max(255).default(0),
  subaccountIndex: z.number().int().min(0).max(255).default(0),
});
const WatchlistSchema = z.array(TraderRefSchema);

export interface Registry {
  list(): Promise<TraderRef[]>;
}

export const traderKey = (t: TraderRef) => `${t.authority}:${t.pdaIndex}:${t.subaccountIndex}`;

/** Static list from a JSON file: `[{ "authority": "…", "pdaIndex": 0, "subaccountIndex": 1 }]`. */
export class WatchlistRegistry implements Registry {
  constructor(private readonly path: string) {}

  async list(): Promise<TraderRef[]> {
    const raw = JSON.parse(await readFile(this.path, "utf8"));
    return WatchlistSchema.parse(raw);
  }
}

export class StaticRegistry implements Registry {
  constructor(private readonly traders: TraderRef[]) {}
  async list(): Promise<TraderRef[]> {
    return this.traders;
  }
}

/**
 * Fork mode: every Protection account of the Guard is a protected trader.
 * INTEGRATION: getProgramAccounts(RIPCORD_GUARD_PROGRAM_ID, Protection discriminator) once Agent A publishes the
 * IDL in packages/shared/idl/. Until then this falls back to the watchlist.
 */
export class GuardRegistry implements Registry {
  constructor(private readonly fallback: Registry) {}
  async list(): Promise<TraderRef[]> {
    return this.fallback.list();
  }
}
