/**
 * Surfpool fork cheats for Phoenix (FORK ONLY — never point these at a real cluster).
 *
 * Phoenix keeps each perp asset's price in the PerpAssetMap account: one 1568-byte slot per asset, keyed by a
 * 16-byte symbol. The first 16 bytes of the value are `priceSequenceNumber`, then `markPrice.price` =
 * TicksAtSlot{slot u64, ticks u64} at +16, followed by spot/perp/book components and
 * `markPriceLastValidatedSlot[4]` / `oracleLastUpdatedTimestamps[5]`. Nothing updates these on a fork, so
 * orders fail with OracleMarkPriceUnavailable after ~a few hundred slots.
 *
 * `setMarks` rewrites, inside the asset's price block only (first PRICE_BLOCK bytes of the value):
 *   - every u64 that looks like a recent slot      → current fork slot
 *   - every u64 that looks like a recent unix time → now
 *   - every (slot, ticks) pair equal to the current mark → (current slot, new ticks) if a new price is given
 */
import { decodePerpAssetMap, type PhoenixClient } from "@ellipsis-labs/rise";

export const ASSET_SLOT_LEN = 1568;
// MarkPrice ends well before RiskParams etc.; 1000 bytes covers PriceComponent (checked against the decoder:
// the last oracle timestamp of SOL sits below this bound).
const PRICE_BLOCK = 1000;
const SLOT_WINDOW = 50_000_000n; // ~8 months of slots
const TS_WINDOW = 30n * 86_400n;

export type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;

export function localRpc(url: string): Rpc {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) throw new Error(`refusing: ${url} is not a local fork`);
  return async <T>(method: string, params: unknown[]) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = (await res.json()) as { result?: T; error?: unknown };
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
    return body.result as T;
  };
}

export interface AssetPrice {
  symbol: string;
  markTicks: bigint;
  markSlot: bigint;
}

/** Refresh (and optionally move) mark prices. `prices` maps symbol → new ticks; other symbols are only refreshed. */
export async function setMarks(
  rpc: Rpc,
  client: PhoenixClient,
  opts: { symbols?: string[]; prices?: Record<string, bigint> } = {}
): Promise<AssetPrice[]> {
  await client.exchange.ready();
  const mapAddr: string = (client.exchange.snapshot().exchange as any).perpAssetMap;
  const acct = await rpc<any>("getAccountInfo", [mapAddr, { encoding: "base64" }]);
  const data = Buffer.from(acct.value.data[0], "base64");
  const map = decodePerpAssetMap(data);
  const slot = BigInt(await rpc<number>("getSlot", []));
  const now = BigInt(Math.floor(Date.now() / 1000));
  const wanted = opts.symbols ?? map.metadata.entries.map((e: any) => String(e.key).replace(/\0+$/, ""));
  const out: AssetPrice[] = [];

  for (const e of map.metadata.entries as any[]) {
    const symbol = String(e.key).replace(/\0+$/, "");
    if (!wanted.includes(symbol)) continue;
    const key = Buffer.alloc(16);
    key.write(symbol, "ascii");
    const at = data.indexOf(key);
    if (at < 0) throw new Error(`symbol ${symbol} key not found`);
    const start = at + 16;
    const markTicks = BigInt(e.value.oraclePrice.markPrice.price.ticks);
    const markSlot = BigInt(e.value.oraclePrice.markPrice.price.slot);
    const newTicks = opts.prices?.[symbol];

    for (let off = start; off + 8 <= start + PRICE_BLOCK; off += 8) {
      const v = data.readBigUInt64LE(off);
      if (newTicks !== undefined && v === markSlot && off + 16 <= start + PRICE_BLOCK && data.readBigUInt64LE(off + 8) === markTicks) {
        data.writeBigUInt64LE(slot, off);
        data.writeBigUInt64LE(newTicks, off + 8);
        off += 8;
      } else if (v > slot - SLOT_WINDOW && v <= slot) {
        data.writeBigUInt64LE(slot, off);
      } else if (v > now - TS_WINDOW && v <= now + 60n) {
        data.writeBigUInt64LE(now, off);
      }
    }
    out.push({ symbol, markTicks: newTicks ?? markTicks, markSlot: slot });
  }

  await rpc("surfnet_setAccount", [
    mapAddr,
    { data: data.toString("hex"), lamports: acct.value.lamports, owner: acct.value.owner, executable: false },
  ]);
  return out;
}

export async function readMark(rpc: Rpc, client: PhoenixClient, symbol: string): Promise<AssetPrice> {
  await client.exchange.ready();
  const mapAddr: string = (client.exchange.snapshot().exchange as any).perpAssetMap;
  const acct = await rpc<any>("getAccountInfo", [mapAddr, { encoding: "base64" }]);
  const map = decodePerpAssetMap(Buffer.from(acct.value.data[0], "base64"));
  const e: any = map.metadata.entries.find((x: any) => String(x.key).replace(/\0+$/, "") === symbol);
  if (!e) throw new Error(`symbol ${symbol} not in PerpAssetMap`);
  return { symbol, markTicks: BigInt(e.value.oraclePrice.markPrice.price.ticks), markSlot: BigInt(e.value.oraclePrice.markPrice.price.slot) };
}
