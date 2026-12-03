/**
 * Surfpool fork cheats for Phoenix — FORK ONLY. Every entry point refuses a non-local RPC.
 * Layouts were verified against the Rise SDK decoders and on a live fork (docs/DECISIONS.md D-004, D-008).
 *
 *  - PerpAssetMap: per-asset 1568-byte slot after a 16-byte symbol key. markPrice.price = (slot u64, ticks u64)
 *    at value+16; book/perp components repeat the pair. setMarks() refreshes slot/timestamp words and can move it.
 *  - SplineCollection (maker liquidity): header 112 bytes, then 1336-byte splines. A spline quotes regions at
 *    offsets around `midPrice` (+40); fills are tracked in bid/askFilledAmount (+88/+96) and per-region
 *    filledSize/hiddenFilledSize (+32/+36 inside each 48-byte region; 10 bid regions @+120, 10 ask @+600).
 *    setSplines() moves every active mid by a ratio, refills the quotes and refreshes userUpdateSlot (+64).
 *  - Trader: capability flags u32 @96. Fresh registrations get 0x06; activated traders 0x3E (mainnet invite gate).
 */
import { decodePerpAssetMap, decodeSplineCollection, type PhoenixClient } from "@ellipsis-labs/rise";

export type Rpc = <T>(method: string, params: unknown[]) => Promise<T>;

export function isLocal(url: string): boolean {
  const h = new URL(url).hostname;
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
}

export function localRpc(url: string): Rpc {
  if (!isLocal(url)) throw new Error(`refusing: fork cheats need a local RPC (got host ${new URL(url).host})`);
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

async function getAccount(rpc: Rpc, address: string) {
  const a = await rpc<any>("getAccountInfo", [address, { encoding: "base64" }]);
  if (!a?.value) throw new Error(`account ${address} not found on fork`);
  return { data: Buffer.from(a.value.data[0], "base64"), lamports: a.value.lamports as number, owner: a.value.owner as string };
}

async function setAccount(rpc: Rpc, address: string, acct: { data: Buffer; lamports: number; owner: string }) {
  await rpc("surfnet_setAccount", [address, { data: acct.data.toString("hex"), lamports: acct.lamports, owner: acct.owner, executable: false }]);
}

const clean = (s: unknown) => String(s).replace(/\0+$/, "");

async function exchange(client: PhoenixClient) {
  await client.exchange.ready();
  return client.exchange.snapshot() as any;
}

/** exchange snapshot `markets` may be a Map, array or record depending on the SDK source (API vs RPC). */
export function findMarket(snap: any, symbol: string): any {
  const m = snap.markets;
  if (!m) return null;
  if (m instanceof Map) return m.get(symbol) ?? null;
  if (Array.isArray(m)) return m.find((x: any) => x.symbol === symbol) ?? null;
  return m[symbol] ?? Object.values(m).find((x: any) => x?.symbol === symbol) ?? null;
}

// ------------------------------------------------------------------------------------------------ marks
export const ASSET_SLOT_LEN = 1568;
const PRICE_BLOCK = 1000;
const SLOT_WINDOW = 50_000_000n;
const TS_WINDOW = 30n * 86_400n;

export interface AssetPrice {
  symbol: string;
  markTicks: bigint;
}

/** Refresh every asset's price slots/timestamps; move the mark of the symbols in `prices`. */
export async function setMarks(rpc: Rpc, client: PhoenixClient, prices: Record<string, bigint> = {}): Promise<void> {
  const addr: string = (await exchange(client)).exchange.perpAssetMap;
  const acct = await getAccount(rpc, addr);
  const data = acct.data;
  const map = decodePerpAssetMap(data);
  const slot = BigInt(await rpc<number>("getSlot", []));
  const now = BigInt(Math.floor(Date.now() / 1000));
  for (const e of map.metadata.entries as any[]) {
    const symbol = clean(e.key);
    const key = Buffer.alloc(16);
    key.write(symbol, "ascii");
    const start = data.indexOf(key);
    if (start < 0) continue;
    const v0 = start + 16;
    const markTicks = BigInt(e.value.oraclePrice.markPrice.price.ticks);
    const markSlot = BigInt(e.value.oraclePrice.markPrice.price.slot);
    const newTicks = prices[symbol];
    for (let off = v0; off + 8 <= v0 + PRICE_BLOCK; off += 8) {
      const v = data.readBigUInt64LE(off);
      if (newTicks !== undefined && v === markSlot && off + 16 <= v0 + PRICE_BLOCK && data.readBigUInt64LE(off + 8) === markTicks) {
        data.writeBigUInt64LE(slot, off);
        data.writeBigUInt64LE(newTicks, off + 8);
        off += 8;
      } else if (v > slot - SLOT_WINDOW && v <= slot) {
        data.writeBigUInt64LE(slot, off);
      } else if (v > now - TS_WINDOW && v <= now + 60n) {
        data.writeBigUInt64LE(now, off);
      }
    }
  }
  await setAccount(rpc, addr, acct);
}

export async function readMark(rpc: Rpc, client: PhoenixClient, symbol: string): Promise<bigint> {
  const addr: string = (await exchange(client)).exchange.perpAssetMap;
  const map = decodePerpAssetMap((await getAccount(rpc, addr)).data);
  const e: any = map.metadata.entries.find((x: any) => clean(x.key) === symbol);
  if (!e) throw new Error(`symbol ${symbol} not in PerpAssetMap`);
  return BigInt(e.value.oraclePrice.markPrice.price.ticks);
}

// ------------------------------------------------------------------------------------------------ splines (book)
export const SPLINE_HEADER = 112;
export const SPLINE_LEN = 1336;
// bidOffset/askOffset are the fill cursors (index of the current region). Refill must reset them too, or makers
// keep quoting only from their deepest region and fork sells fill ~1.5% below mark (D-008 amendment).
const S = { trader: 0, isActive: 32, midPrice: 40, userUpdateSlot: 64, bidOffset: 72, askOffset: 80, bidFilled: 88, askFilled: 96, bidRegions: 120, askRegions: 600 };
const REGION_LEN = 48;
const REGION_FILLED = 32;
const REGION_HIDDEN_FILLED = 36;

export interface SplineMoveResult {
  symbol: string;
  active: number;
  midsBefore: bigint[];
  midsAfter: bigint[];
}

/**
 * Move the maker book of `symbol`: every active spline's midPrice ← round(mid × ratio) (ratio = newMark/oldMark),
 * reset fills (fresh liquidity) and refresh userUpdateSlot. ratio=1 just refills + refreshes.
 */
export async function setSplines(rpc: Rpc, client: PhoenixClient, symbol: string, ratio = 1, opts: { refill?: boolean } = {}): Promise<SplineMoveResult> {
  const snap = await exchange(client);
  const market = findMarket(snap, symbol);
  if (!market?.splinePubkey) throw new Error(`no spline collection for ${symbol}`);
  const acct = await getAccount(rpc, market.splinePubkey);
  const data = acct.data;
  const decoded = decodeSplineCollection(data);
  const slot = BigInt(await rpc<number>("getSlot", []));
  const res: SplineMoveResult = { symbol, active: 0, midsBefore: [], midsAfter: [] };
  for (let i = 0; i < decoded.numSplines; i++) {
    const at = SPLINE_HEADER + i * SPLINE_LEN;
    const sp = decoded.splines[i];
    // Layout self-check against the SDK decoder: if Phoenix changes the struct, fail loudly instead of corrupting.
    if (
      data.readBigUInt64LE(at + S.midPrice) !== BigInt(sp.midPrice) ||
      (data[at + S.isActive] !== 0) !== sp.isActive ||
      data.readBigUInt64LE(at + S.bidOffset) !== BigInt(sp.bidOffset) ||
      data.readBigUInt64LE(at + S.askOffset) !== BigInt(sp.askOffset)
    ) {
      throw new Error(`spline layout mismatch at index ${i}; refusing to patch`);
    }
    if (!sp.isActive) continue;
    res.active++;
    const before = BigInt(sp.midPrice);
    const after = ratio === 1 || before === 0n ? before : BigInt(Math.max(1, Math.round(Number(before) * ratio)));
    data.writeBigUInt64LE(after, at + S.midPrice);
    data.writeBigUInt64LE(slot, at + S.userUpdateSlot);
    if (opts.refill !== false) {
      data.writeBigUInt64LE(0n, at + S.bidFilled);
      data.writeBigUInt64LE(0n, at + S.askFilled);
      // Re-arm a side's cursor only for a sane quote: mid > 0 and every region within ±mid. A placeholder spline
      // (e.g. offset 1e8 around a 7k mid, cursor parked at the end) would price bids below zero and panic Phoenix.
      const sane = (regions: any[], n: number) => after > 0n && regions.slice(0, n).every((r) => BigInt(r.endOffset) < after);
      if (sane(sp.bidRegions, Number(sp.bidNumRegions))) data.writeBigUInt64LE(0n, at + S.bidOffset);
      if (sane(sp.askRegions, Number(sp.askNumRegions))) data.writeBigUInt64LE(0n, at + S.askOffset);
      for (const base of [S.bidRegions, S.askRegions]) {
        for (let r = 0; r < 10; r++) {
          data.writeUInt32LE(0, at + base + r * REGION_LEN + REGION_FILLED);
          data.writeUInt32LE(0, at + base + r * REGION_LEN + REGION_HIDDEN_FILLED);
        }
      }
    }
    res.midsBefore.push(before);
    res.midsAfter.push(after);
  }
  await setAccount(rpc, market.splinePubkey, acct);
  return res;
}

/** Median of the active, non-zero spline mids: the book's own reference price. */
export async function bookMid(rpc: Rpc, client: PhoenixClient, symbol: string): Promise<number | null> {
  const market = findMarket(await exchange(client), symbol);
  if (!market?.splinePubkey) return null;
  const mids = decodeSplineCollection((await getAccount(rpc, market.splinePubkey)).data)
    .splines.filter((s: any) => s.isActive && BigInt(s.midPrice) > 0n)
    .map((s: any) => Number(s.midPrice))
    .sort((a: number, b: number) => a - b);
  return mids.length ? mids[Math.floor(mids.length / 2)] : null;
}

/**
 * Move mark AND book of one market, keep every other market fresh. The book is scaled from its own median mid to
 * the new mark (not from the old mark), so repeated moves cannot drift the quotes away from the mark.
 */
export async function movePrice(rpc: Rpc, client: PhoenixClient, symbol: string, newTicks: bigint, fromTicks?: bigint) {
  const current = fromTicks ?? (await readMark(rpc, client, symbol));
  await setMarks(rpc, client, { [symbol]: newTicks });
  const ref = (await bookMid(rpc, client, symbol)) ?? Number(current);
  const book = await setSplines(rpc, client, symbol, Number(newTicks) / ref);
  return { from: current, to: newTicks, book };
}

/** Keeper tick: refresh all marks (no price change) and the given markets' maker quotes. */
export async function keepFresh(rpc: Rpc, client: PhoenixClient, symbols: string[]) {
  await setMarks(rpc, client);
  for (const s of symbols) await setSplines(rpc, client, s, 1, { refill: false });
}

// ------------------------------------------------------------------------------------------------ traders
export const TRADER_FLAGS_OFFSET = 96;
export const ACTIVATED_FLAGS = 0x3e;

export async function activateTrader(rpc: Rpc, traderAccount: string): Promise<{ before: number }> {
  const acct = await getAccount(rpc, traderAccount);
  const before = acct.data.readUInt32LE(TRADER_FLAGS_OFFSET);
  acct.data.writeUInt32LE(ACTIVATED_FLAGS, TRADER_FLAGS_OFFSET);
  await setAccount(rpc, traderAccount, acct);
  return { before };
}

export async function fundWallet(rpc: Rpc, owner: string, usdcMint: string, usdc: bigint, lamports = 10_000_000_000) {
  await rpc("requestAirdrop", [owner, lamports]);
  await rpc("surfnet_setTokenAccount", [owner, usdcMint, { amount: Number(usdc * 1_000_000n) }]);
}
