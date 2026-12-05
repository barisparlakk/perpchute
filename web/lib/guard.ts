// Ripcord Guard client for the web (server-side: used by the /api/protect routes).
// Built from the IDL in packages/shared/idl/ripcord_guard.json: program ID, discriminators and the
// account order of every instruction are read from it by name. Policy encoding is Anchor's Borsh layout,
// byte-for-byte the same as Agent B's fork-tested rescuer/src/executor/guard.ts (see scripts/guard-conformance.ts).
import {
  AccountRole,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type AccountMeta,
  type Address,
  type Instruction,
} from "@solana/kit";
import type { Policy } from "@ripcord/shared";
import { POLICY_BOUNDS, USDC_MINT as SHARED_USDC_MINT } from "@ripcord/shared";
import idl from "../../packages/shared/idl/ripcord_guard.json";

/** Native USDC (bounty escrow mint). Shared constant, fixed in D-103. Never taken from Rise's exchange snapshot. */
export const USDC_MINT = address(SHARED_USDC_MINT);
export const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM = address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const SYSTEM_PROGRAM = address("11111111111111111111111111111111");

/** Guard program ID: the IDL's address (local fork deploy), overridable with GUARD_PROGRAM_ID. */
export function guardProgramId(): Address {
  return address(process.env.GUARD_PROGRAM_ID || idl.address);
}

const enc = getAddressEncoder();
const utf8 = (s: string) => new TextEncoder().encode(s);

export async function configPda(program: Address) {
  return (await getProgramDerivedAddress({ programAddress: program, seeds: [utf8("config")] }))[0];
}

/** Protection PDA ["protection", owner, trader]. */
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
  bytes(b: Uint8Array | readonly number[]) { b.forEach((x) => this.u8(x)); return this; }
  out() { return Uint8Array.from(this.parts); }
}

const MODES = ["Auto", "Ladder", "Paused"] as const;

function symbolBytes(s: string) {
  const b = utf8(s);
  if (b.length > 16) throw new Error(`symbol too long: ${s}`);
  const out = new Uint8Array(16);
  out.set(b);
  return out;
}

export function encodePolicy(w: W, p: Policy) {
  w.u8(MODES.indexOf(p.mode)).u16(p.triggerScore).u16(p.targetScore).u16(p.minImprovement).u16(p.maxStepBps).u16(p.maxTotalBps)
    .u32(p.cooldownSlots).u16(p.maxSlippageBps).u64(BigInt(p.bountyBase)).u16(p.bountyBps).u64(BigInt(p.bountyCap));
  for (let i = 0; i < 4; i++) {
    const r = p.ladder[i];
    w.bytes(symbolBytes(r?.symbol ?? "")).u64(BigInt(Math.round(r?.triggerPrice ?? 0))).u16(r?.reduceBps ?? 0).bool(r?.isLong ?? false);
  }
}

// ---------- IDL-driven instruction builder ----------
type IdlIx = { name: string; discriminator: number[]; accounts: { name: string; writable?: boolean; signer?: boolean }[] };

function idlIx(name: string): IdlIx {
  const ix = (idl.instructions as IdlIx[]).find((x) => x.name === name);
  if (!ix) throw new Error(`Guard IDL has no instruction ${name}`);
  return ix;
}

function role(a: { writable?: boolean; signer?: boolean }): AccountRole {
  if (a.signer) return a.writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER;
  return a.writable ? AccountRole.WRITABLE : AccountRole.READONLY;
}

/** Accounts in the IDL's order and with the IDL's flags, filled by name. Throws on a missing name. */
function buildIx(program: Address, name: string, byName: Record<string, Address>, args: (w: W) => void): Instruction {
  const def = idlIx(name);
  const accounts: AccountMeta[] = def.accounts.map((a) => {
    const addr = byName[a.name];
    if (!addr) throw new Error(`${name}: no address for account ${a.name}`);
    return { address: addr, role: role(a) };
  });
  const w = new W().bytes(def.discriminator);
  args(w);
  return { programAddress: program, accounts, data: w.out() };
}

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
  const program = guardProgramId();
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

function names(a: GuardAccounts): Record<string, Address> {
  return {
    owner: a.owner,
    config: a.config,
    trader: a.trader,
    protection: a.protection,
    usdc_mint: USDC_MINT,
    escrow: a.escrow,
    owner_usdc: a.ownerUsdc,
    token_program: TOKEN_PROGRAM,
    associated_token_program: ATA_PROGRAM,
    system_program: SYSTEM_PROGRAM,
  };
}

export function createProtectionIx(a: GuardAccounts, policy: Policy, pdaIndex: number, subaccountIndex: number): Instruction {
  return buildIx(a.program, "create_protection", names(a), (w) => {
    encodePolicy(w, policy);
    w.u8(pdaIndex).u8(subaccountIndex);
  });
}

export function fundEscrowIx(a: GuardAccounts, amountAtoms: bigint): Instruction {
  return buildIx(a.program, "fund_escrow", names(a), (w) => w.u64(amountAtoms));
}

export function closeProtectionIx(a: GuardAccounts): Instruction {
  return buildIx(a.program, "close_protection", names(a), () => {});
}

/**
 * SPL Associated Token Account `CreateIdempotent` (instruction 1): makes sure the owner's USDC account exists.
 * close_protection (and fund_escrow) need `owner_usdc` to be an existing token account; a no-op if it already is.
 */
export function createOwnerUsdcAtaIx(a: GuardAccounts): Instruction {
  return {
    programAddress: ATA_PROGRAM,
    accounts: [
      { address: a.owner, role: AccountRole.WRITABLE_SIGNER },
      { address: a.ownerUsdc, role: AccountRole.WRITABLE },
      { address: a.owner, role: AccountRole.READONLY },
      { address: USDC_MINT, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
    ],
    data: Uint8Array.from([1]),
  };
}

/** Guard error codes from the IDL, e.g. 6003 → "PolicyOutOfBounds". */
export const GUARD_ERRORS: Record<number, { name: string; msg?: string }> = Object.fromEntries(
  (idl.errors as { code: number; name: string; msg?: string }[]).map((e) => [e.code, { name: e.name, msg: e.msg }]),
);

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
  if (!MODES.includes(p.mode)) errs.push("unknown mode");
  return errs;
}
