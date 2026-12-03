/**
 * Ripcord Guard client, hand-encoded from the IDL (Anchor 1.1.2 Borsh layout; discriminators read from the IDL).
 * INTEGRATION: switch to packages/shared/idl/ripcord_guard.json after A's branch is merged (this is a copy of
 * agent/a-guard 55aa93d, D-105). The `rescue` account order below is the contract (D-105 point 4).
 */
import { AccountRole, address, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction } from "@solana/kit";
import type { Policy, RiskTier } from "@ripcord/shared";
import idl from "./ripcord_guard.idl.json";

export const GUARD_PROGRAM_ID = (process.env.RIPCORD_GUARD_PROGRAM_ID ?? idl.address) as Address;
export const PHOENIX_PROGRAM = address("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
export const HAWKEYE_PROGRAM = address("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
export const PHOENIX_LOG_AUTHORITY = address("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS");
export const PHOENIX_GLOBAL_CONFIG = address("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ");
export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");

const enc = getAddressEncoder();
const disc = (kind: "instructions" | "events" | "accounts", name: string): Buffer => {
  const item = (idl as any)[kind]?.find((x: any) => x.name === name);
  if (!item?.discriminator) throw new Error(`IDL has no ${kind} ${name}`);
  return Buffer.from(item.discriminator);
};

/** Guard error codes from the IDL (6000 GuardPaused … 6017 NotImplemented). */
export const GUARD_ERRORS: Record<number, string> = Object.fromEntries(idl.errors.map((e: any) => [e.code, e.name]));
export const TIERS: RiskTier[] = ["Safe", "AtRisk", "Cancellable", "Liquidatable", "BackstopLiquidatable", "HighRisk"];

// ------------------------------------------------------------------------------------------------ PDAs
export async function configPda(): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: GUARD_PROGRAM_ID, seeds: [Buffer.from("config")] }))[0];
}
export async function protectionPda(owner: Address, trader: Address): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: GUARD_PROGRAM_ID, seeds: [Buffer.from("protection"), enc.encode(owner), enc.encode(trader)] }))[0];
}
export async function ata(owner: Address, mint: Address): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: ATA_PROGRAM, seeds: [enc.encode(owner), enc.encode(TOKEN_PROGRAM), enc.encode(mint)] }))[0];
}

// ------------------------------------------------------------------------------------------------ Borsh
class W {
  private parts: Buffer[] = [];
  u8(v: number) { this.parts.push(Buffer.from([v])); return this; }
  bool(v: boolean) { return this.u8(v ? 1 : 0); }
  u16(v: number) { const b = Buffer.alloc(2); b.writeUInt16LE(v); this.parts.push(b); return this; }
  u32(v: number) { const b = Buffer.alloc(4); b.writeUInt32LE(v); this.parts.push(b); return this; }
  u64(v: bigint | number | string) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); this.parts.push(b); return this; }
  bytes(v: Buffer) { this.parts.push(v); return this; }
  done() { return Buffer.concat(this.parts); }
}
class R {
  constructor(private b: Buffer, private o = 0) {}
  u8() { return this.b[this.o++]; }
  bool() { return this.u8() !== 0; }
  u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  u64() { const v = this.b.readBigUInt64LE(this.o); this.o += 8; return v; }
  key() { const v = this.b.subarray(this.o, this.o + 32); this.o += 32; return v; }
  sym() { const v = this.b.subarray(this.o, this.o + 16); this.o += 16; return Buffer.from(v).toString("ascii").replace(/\0+$/, ""); }
}
const symbolBytes = (s: string) => {
  if (Buffer.byteLength(s) > 16) throw new Error(`symbol too long: ${s}`);
  const b = Buffer.alloc(16);
  b.write(s, "ascii");
  return b;
};
const MODES = ["Auto", "Ladder", "Paused"] as const;

export function encodePolicy(p: Policy): Buffer {
  const w = new W().u8(MODES.indexOf(p.mode)).u16(p.triggerScore).u16(p.targetScore).u16(p.minImprovement).u16(p.maxStepBps).u16(p.maxTotalBps);
  w.u32(p.cooldownSlots).u16(p.maxSlippageBps).u64(p.bountyBase).u16(p.bountyBps).u64(p.bountyCap);
  for (let i = 0; i < 4; i++) {
    const r = p.ladder[i];
    w.bytes(symbolBytes(r?.symbol ?? "")).u64(BigInt(Math.round(r?.triggerPrice ?? 0))).u16(r?.reduceBps ?? 0).bool(r?.isLong ?? false);
  }
  return w.done();
}
function decodePolicy(r: R): Policy {
  const p: Policy = {
    mode: MODES[r.u8()] ?? "Paused",
    triggerScore: r.u16(), targetScore: r.u16(), minImprovement: r.u16(), maxStepBps: r.u16(), maxTotalBps: r.u16(),
    cooldownSlots: r.u32(), maxSlippageBps: r.u16(), bountyBase: r.u64().toString(), bountyBps: r.u16(), bountyCap: r.u64().toString(),
    ladder: [],
  };
  for (let i = 0; i < 4; i++) {
    const symbol = r.sym(), triggerPrice = Number(r.u64()), reduceBps = r.u16(), isLong = r.bool();
    if (symbol) p.ladder.push({ symbol, triggerPrice, reduceBps, isLong });
  }
  return p;
}

export interface ProtectionAccount {
  owner: string; trader: string; pdaIndex: number; subaccountIndex: number; policy: Policy; active: boolean;
  lastRescueSlot: bigint; windowStartSlot: bigint; windowReducedBps: number; rescues: number;
  totalReducedNotional: bigint; totalBountyPaid: bigint;
}
const dec = getAddressDecoder();
const b58 = (k: Buffer): string => dec.decode(k);

export function decodeProtection(data: Buffer): ProtectionAccount {
  if (!data.subarray(0, 8).equals(disc("accounts", "Protection"))) throw new Error("not a Guard Protection account");
  const r = new R(data, 8);
  return {
    owner: b58(r.key()), trader: b58(r.key()), pdaIndex: r.u8(), subaccountIndex: r.u8(), policy: decodePolicy(r), active: r.bool(),
    lastRescueSlot: r.u64(), windowStartSlot: r.u64(), windowReducedBps: r.u16(), rescues: r.u32(),
    totalReducedNotional: r.u64(), totalBountyPaid: r.u64(),
  };
}

// ------------------------------------------------------------------------------------------------ instructions
const meta = (a: Address, role: AccountRole) => ({ address: a, role });
const ix = (accounts: ReturnType<typeof meta>[], data: Buffer): Instruction => ({ programAddress: GUARD_PROGRAM_ID, accounts, data: new Uint8Array(data) });

export async function initializeConfigIx(admin: Address, usdcMint: Address, minCooldownSlots: number, protocolFeeBps = 0) {
  return ix(
    // D-110 (A 4fb2c4d): program_data is 2nd; `admin` must be the Guard's upgrade authority (deploy-guard sets the fork admin).
    [meta(admin, AccountRole.WRITABLE_SIGNER), meta(await guardProgramDataPda(), AccountRole.READONLY), meta(await configPda(), AccountRole.WRITABLE), meta(usdcMint, AccountRole.READONLY), meta(SYSTEM_PROGRAM, AccountRole.READONLY)],
    new W().bytes(disc("instructions", "initialize_config")).u32(minCooldownSlots).u16(protocolFeeBps).done()
  );
}

export async function createProtectionIx(owner: Address, trader: Address, usdcMint: Address, policy: Policy, pdaIndex: number, subaccountIndex: number) {
  const protection = await protectionPda(owner, trader);
  return ix(
    [
      meta(owner, AccountRole.WRITABLE_SIGNER), meta(await configPda(), AccountRole.READONLY), meta(trader, AccountRole.READONLY),
      meta(protection, AccountRole.WRITABLE), meta(usdcMint, AccountRole.READONLY), meta(await ata(protection, usdcMint), AccountRole.WRITABLE),
      meta(TOKEN_PROGRAM, AccountRole.READONLY), meta(ATA_PROGRAM, AccountRole.READONLY), meta(SYSTEM_PROGRAM, AccountRole.READONLY),
    ],
    new W().bytes(disc("instructions", "create_protection")).bytes(encodePolicy(policy)).u8(pdaIndex).u8(subaccountIndex).done()
  );
}

export async function fundEscrowIx(owner: Address, trader: Address, usdcMint: Address, amountAtoms: bigint) {
  const protection = await protectionPda(owner, trader);
  return ix(
    [
      meta(owner, AccountRole.READONLY_SIGNER), meta(protection, AccountRole.READONLY), meta(usdcMint, AccountRole.READONLY),
      meta(await ata(owner, usdcMint), AccountRole.WRITABLE), meta(await ata(protection, usdcMint), AccountRole.WRITABLE), meta(TOKEN_PROGRAM, AccountRole.READONLY),
    ],
    new W().bytes(disc("instructions", "fund_escrow")).u64(amountAtoms).done()
  );
}

export type RescueKindName = "CancelRiskIncreasing" | "ReduceOnly";
export interface RescueParams {
  kind: RescueKindName;
  symbol: string; // Phoenix symbol ("SOL")
  sizeLots: bigint;
  limitPriceTicks: bigint;
}
export interface PhoenixMarketAccounts {
  perpAssetMap: Address;
  orderbook: Address;
  splineCollection: Address;
  globalTraderIndex: Address[];
  activeTraderBuffer: Address[];
}

/** `rescue`, accounts in IDL order (the contract), then GTI accounts then ATB accounts (all writable, D-105). */
export async function rescueIx(rescuer: Address, owner: Address, trader: Address, usdcMint: Address, m: PhoenixMarketAccounts, p: RescueParams) {
  const protection = await protectionPda(owner, trader);
  const accounts = [
    meta(rescuer, AccountRole.WRITABLE_SIGNER),
    meta(await configPda(), AccountRole.READONLY),
    meta(protection, AccountRole.WRITABLE),
    meta(trader, AccountRole.WRITABLE),
    meta(await ata(protection, usdcMint), AccountRole.WRITABLE),
    meta(await ata(rescuer, usdcMint), AccountRole.WRITABLE),
    meta(usdcMint, AccountRole.READONLY),
    meta(PHOENIX_PROGRAM, AccountRole.READONLY),
    meta(HAWKEYE_PROGRAM, AccountRole.READONLY),
    meta(PHOENIX_LOG_AUTHORITY, AccountRole.READONLY),
    meta(PHOENIX_GLOBAL_CONFIG, AccountRole.WRITABLE),
    meta(m.perpAssetMap, AccountRole.WRITABLE),
    meta(m.orderbook, AccountRole.WRITABLE),
    meta(m.splineCollection, AccountRole.WRITABLE),
    meta(TOKEN_PROGRAM, AccountRole.READONLY),
    ...m.globalTraderIndex.map((a) => meta(a, AccountRole.WRITABLE)),
    ...m.activeTraderBuffer.map((a) => meta(a, AccountRole.WRITABLE)),
  ];
  const data = new W()
    .bytes(disc("instructions", "rescue"))
    .u8(p.kind === "ReduceOnly" ? 1 : 0)
    .bytes(symbolBytes(p.symbol))
    .u64(p.sizeLots)
    .u64(p.limitPriceTicks)
    .u8(m.globalTraderIndex.length)
    .u8(m.activeTraderBuffer.length)
    .done();
  return { ix: ix(accounts, data), protection };
}

// ------------------------------------------------------------------------------------------------ events / errors
export interface RescueExecutedEvent {
  protection: string; trader: string; rescuer: string; kind: RescueKindName; symbol: string; sizeLots: bigint;
  preScore: number; postScore: number; preTier: RiskTier; postTier: RiskTier; bounty: bigint; slot: bigint;
}

/** Find `RescueExecuted` in transaction logs (Anchor emits `Program data: <base64>`). */
export function parseRescueExecuted(logs: readonly string[]): RescueExecutedEvent | null {
  const d = disc("events", "RescueExecuted");
  for (const l of logs) {
    if (!l.startsWith("Program data: ")) continue;
    const buf = Buffer.from(l.slice("Program data: ".length), "base64");
    if (!buf.subarray(0, 8).equals(d)) continue;
    const r = new R(buf, 8);
    return {
      protection: b58(r.key()), trader: b58(r.key()), rescuer: b58(r.key()),
      kind: r.u8() === 1 ? "ReduceOnly" : "CancelRiskIncreasing", symbol: r.sym(), sizeLots: r.u64(),
      preScore: r.u32(), postScore: r.u32(), preTier: TIERS[r.u8()] ?? "HighRisk", postTier: TIERS[r.u8()] ?? "HighRisk",
      bounty: r.u64(), slot: r.u64(),
    };
  }
  return null;
}

/** Guard error name from a simulate/send error (`{"Custom":6017}`) or Anchor log line, if any. */
export function guardErrorName(text: string): string | null {
  const m = text.match(/"Custom":\s*(\d+)/) ?? text.match(/Error Number: (\d+)/);
  if (!m) return null;
  return GUARD_ERRORS[Number(m[1])] ?? null;
}

/** Guard constants.rs WINDOW_SLOTS: the rolling window for max_total_bps. */
export const GUARD_WINDOW_SLOTS = 216_000n;

/** bps already reduced in the current window at `slot` (rules::apply_window resets it after WINDOW_SLOTS). */
export function windowUsedBps(slot: bigint, prot: Pick<ProtectionAccount, "windowStartSlot" | "windowReducedBps">): number {
  return slot - prot.windowStartSlot >= GUARD_WINDOW_SLOTS ? 0 : prot.windowReducedBps;
}

/** Largest size ≤ `size` whose step (rules::step_bps, rounded up) still fits max_total_bps − used. 0n = window spent. */
export function fitWindow(size: bigint, absLots: bigint, usedBps: number, maxTotalBps: number): bigint {
  if (absLots <= 0n) return 0n;
  const left = BigInt(Math.max(0, maxTotalBps - usedBps));
  const stepBps = (size * 10_000n + absLots - 1n) / absLots;
  return stepBps <= left ? size : (left * absLots) / 10_000n;
}

export const BPF_LOADER_UPGRADEABLE = "BPFLoaderUpgradeab1e11111111111111111111111" as Address;
/** The Guard's ProgramData account (upgradeable loader PDA [program id]). A's D-110 config init checks its upgrade authority. */
export async function guardProgramDataPda(): Promise<Address> {
  return (await getProgramDerivedAddress({ programAddress: BPF_LOADER_UPGRADEABLE, seeds: [enc.encode(GUARD_PROGRAM_ID)] }))[0];
}
