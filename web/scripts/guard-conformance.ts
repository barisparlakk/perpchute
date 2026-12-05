/**
 * Checks web/lib/guard.ts against (1) the Guard IDL and (2) Agent B's fork-tested encoder (rescuer/src/executor/guard.ts).
 * No RPC, no keys. Run from the repo root:
 *   rescuer/node_modules/.bin/tsx web/scripts/guard-conformance.ts
 */
import assert from "node:assert/strict";
import { address, generateKeyPairSigner, type Instruction } from "@solana/kit";
import { PRESETS, USDC_MINT } from "@ripcord/shared";
import idl from "../../packages/shared/idl/ripcord_guard.json";
import * as web from "../lib/guard";
import * as b from "../../rescuer/src/executor/guard";

const flags = (ix: Instruction) => (ix.accounts ?? []).map((a) => ({ a: a.address, role: a.role }));
const bytes = (ix: Instruction) => Buffer.from(ix.data ?? []).toString("hex");

function checkAgainstIdl(name: string, ix: Instruction) {
  const def = (idl.instructions as any[]).find((x) => x.name === name);
  assert.equal(ix.programAddress, idl.address, `${name}: program`);
  assert.equal(ix.accounts?.length, def.accounts.length, `${name}: account count`);
  def.accounts.forEach((a: any, i: number) => {
    const role = ix.accounts![i].role;
    assert.equal(!!(role & 1), !!a.writable, `${name}: ${a.name} writable`);
    assert.equal(!!(role & 2), !!a.signer, `${name}: ${a.name} signer`);
    if (a.address) assert.equal(ix.accounts![i].address, a.address, `${name}: ${a.name} fixed address`);
  });
  assert.deepEqual([...ix.data!.slice(0, 8)], def.discriminator, `${name}: discriminator`);
}

const owner = (await generateKeyPairSigner()).address;
const trader = (await generateKeyPairSigner()).address;
const mint = address(USDC_MINT);
const g = await web.guardAccounts(owner, trader);

assert.equal(g.program, b.GUARD_PROGRAM_ID);
assert.equal(g.protection, await b.protectionPda(owner, trader));
assert.equal(g.config, await b.configPda());
assert.equal(g.escrow, await b.ata(g.protection, mint));
assert.equal(g.ownerUsdc, await b.ata(owner, mint));

for (const [name, policy] of Object.entries(PRESETS)) {
  for (const [pda, sub] of [[0, 0], [1, 3]]) {
    const w = web.createProtectionIx(g, policy, pda, sub);
    const r = await b.createProtectionIx(owner, trader, mint, policy, pda, sub);
    checkAgainstIdl("create_protection", w);
    assert.deepEqual(flags(w), flags(r), `create_protection accounts (${name})`);
    assert.equal(bytes(w), bytes(r), `create_protection data (${name})`);
  }
}

for (const amt of [1n, 5_000_000n, 2n ** 63n]) {
  const w = web.fundEscrowIx(g, amt);
  const r = await b.fundEscrowIx(owner, trader, mint, amt);
  checkAgainstIdl("fund_escrow", w);
  assert.deepEqual(flags(w), flags(r), "fund_escrow accounts");
  assert.equal(bytes(w), bytes(r), "fund_escrow data");
}

// B has no close_protection: the IDL is the only reference. Check names → addresses by hand.
const c = web.closeProtectionIx(g);
checkAgainstIdl("close_protection", c);
assert.deepEqual(
  c.accounts!.map((a) => a.address),
  [owner, g.protection, mint, g.ownerUsdc, g.escrow, web.TOKEN_PROGRAM],
);
assert.equal(c.data!.length, 8);

console.log("guard conformance: create_protection, fund_escrow match the IDL and B's encoder; close_protection matches the IDL");
