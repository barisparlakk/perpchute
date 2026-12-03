// Ripcord Guard client — MOCK built from SPEC §5 until Agent A publishes the IDL.
// INTEGRATION: replace with the Anchor client generated from packages/shared/idl/ripcord_guard.json
// (account order, arg encoding and program ID below are our best reading of the spec, not the program).
import {
  AccountRole,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Address,
  type Instruction,
} from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";
import type { Policy } from "@ripcord/shared";
import { POLICY_BOUNDS, RIPCORD_GUARD_PROGRAM_ID } from "@ripcord/shared";

/** Native USDC (from the Rise SDK; packages/shared USDC_MINT is invalid, reported in STATUS). */
export const USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");

/** Placeholder until `anchor keys list` (Agent A). Clearly not a real program. */
export const MOCK_GUARD_PROGRAM_ID = address("RipcordGuardMock111111111111111111111111111");

export function guardProgramId(): { id: Address; mock: boolean } {
  const configured = process.env.GUARD_PROGRAM_ID || (RIPCORD_GUARD_PROGRAM_ID !== "TODO" ? RIPCORD_GUARD_PROGRAM_ID : "");
  return configured ? { id: address(configured), mock: false } : { id: MOCK_GUARD_PROGRAM_ID, mock: true };
}

const enc = getAddressEncoder();
const utf8 = (s: string) => new TextEncoder().encode(s);

export async function configPda(program: Address) {
  return (await getProgramDerivedAddress({ programAddress: program, seeds: [utf8("config")] }))[0];
}

/** SPEC §5.1: Protection PDA ["protection", owner, trader]. */
export async function protectionPda(program: Address, owner: Address, trader: Address) {
  return (await getProgramDerivedAddress({ programAddress: program, seeds: [utf8("protection"), enc.encode(owner), enc.encode(trader)] }))[0];
}

export async function associatedTokenAddress(owner: Address, mint: Address = USDC_MINT) {
  return (
    await getProgramDerivedAddress({
      programAddress: ATA_PROGRAM,
      seeds: [enc.encode(owner), enc.encode(TOKEN_PROGRAM), enc.encode(mint)],
    })
  )[0];
}

// ---------- Borsh encoding ----------
class W {
  private parts: number[] = [];
  u8(v: number) { this.parts.push(v & 0xff); return this; }
  bool(v: boolean) { return this.u8(v ? 1 : 0); }
  u16(v: number) { return this.u8(v).u8(v >> 8); }
  u32(v: number) { for (let i = 0; i < 4; i++) this.u8(Math.floor(v / 2 ** (8 * i))); return this; }
  u64(v: bigint) { for (let i = 0n; i < 8n; i++) this.u8(Number((v >> (8n * i)) & 0xffn)); return this; }
  bytes(b: Uint8Array) { b.forEach((x) => this.u8(x)); return this; }
  out() { return Uint8Array.from(this.parts); }
}

const MODE = { Auto: 0, Ladder: 1, Paused: 2 } as const;

export function encodePolicy(w: W, p: Policy) {
  w.u8(MODE[p.mode]).u16(p.triggerScore).u16(p.targetScore).u16(p.minImprovement).u16(p.maxStepBps).u16(p.maxTotalBps)
    .u32(p.cooldownSlots).u16(p.maxSlippageBps).u64(BigInt(p.bountyBase)).u16(p.bountyBps).u64(BigInt(p.bountyCap));
  for (let i = 0; i < 4; i++) {
    const r = p.ladder[i];
    const sym = new Uint8Array(16);
    if (r) sym.set(utf8(r.symbol).slice(0, 16));
    w.bytes(sym).u64(BigInt(Math.round(r?.triggerPrice ?? 0))).u16(r?.reduceBps ?? 0).bool(r?.isLong ?? false);
  }
}

const disc = (name: string) => sha256(utf8(`global:${name}`)).slice(0, 8);

const ro = (a: Address) => ({ address: a, role: AccountRole.READONLY });
const w = (a: Address) => ({ address: a, role: AccountRole.WRITABLE });
const ws = (a: Address) => ({ address: a, role: AccountRole.WRITABLE_SIGNER });

export interface GuardAccounts {
  program: Address;
  owner: Address;
  trader: Address;
  protection: Address;
  escrow: Address;
  ownerUsdc: Address;
  config: Address;
}

export async function guardAccounts(owner: Address, trader: Address): Promise<GuardAccounts> {
  const { id: program } = guardProgramId();
  const protection = await protectionPda(program, owner, trader);
  return {
    program,
    owner,
    trader,
    protection,
    escrow: await associatedTokenAddress(protection),
    ownerUsdc: await associatedTokenAddress(owner),
    config: await configPda(program),
  };
}

export function createProtectionIx(a: GuardAccounts, policy: Policy, pdaIndex: number, subaccountIndex: number): Instruction {
  const data = new W().bytes(disc("create_protection"));
  encodePolicy(data, policy);
  data.u8(pdaIndex).u8(subaccountIndex);
  return {
    programAddress: a.program,
    accounts: [ws(a.owner), ro(a.config), ro(a.trader), w(a.protection), w(a.escrow), ro(USDC_MINT), ro(TOKEN_PROGRAM), ro(ATA_PROGRAM), ro(SYSTEM_PROGRAM)],
    data: data.out(),
  };
}

export function fundEscrowIx(a: GuardAccounts, amountAtoms: bigint): Instruction {
  return {
    programAddress: a.program,
    accounts: [ws(a.owner), ro(a.protection), w(a.ownerUsdc), w(a.escrow), ro(TOKEN_PROGRAM)],
    data: new W().bytes(disc("fund_escrow")).u64(amountAtoms).out(),
  };
}

export function closeProtectionIx(a: GuardAccounts): Instruction {
  return {
    programAddress: a.program,
    accounts: [ws(a.owner), w(a.protection), w(a.escrow), w(a.ownerUsdc), ro(TOKEN_PROGRAM), ro(SYSTEM_PROGRAM)],
    data: new W().bytes(disc("close_protection")).out(),
  };
}

/** Same bounds the Guard enforces (packages/shared/src/policy.ts). Returns human-readable problems. */
export function validatePolicy(p: Policy): string[] {
  const errs: string[] = [];
  for (const [k, [lo, hi]] of Object.entries(POLICY_BOUNDS) as [keyof typeof POLICY_BOUNDS, readonly [number, number]][]) {
    const v = p[k] as number;
    if (!(v >= lo && v <= hi)) errs.push(`${k} must be between ${lo} and ${hi}`);
  }
  if (p.targetScore >= p.triggerScore) errs.push("target score must be below the trigger score");
  if (BigInt(p.bountyCap) < BigInt(p.bountyBase)) errs.push("bounty cap must be at least the base bounty");
  if (p.ladder.length > 4) errs.push("at most 4 ladder rungs");
  return errs;
}
