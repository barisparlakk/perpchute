import { test } from "node:test";
import assert from "node:assert/strict";
import { AccountRole, address, getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { PRESETS } from "@ripcord/shared";
import idl from "../src/executor/ripcord_guard.idl.json";
import { decodeProtection, encodePolicy, guardErrorName, parseRescueExecuted, protectionPda, rescueIx } from "../src/executor/guard";

/** Deterministic test keys: 32 bytes of n. */
const A = (n: number) => address(getAddressDecoder().decode(new Uint8Array(32).fill(n)));
const disc = (kind: string, name: string) => Buffer.from((idl as any)[kind].find((x: any) => x.name === name).discriminator);

test("guard: rescue ix follows the IDL account order and RescueParams layout (D-105)", async () => {
  const [rescuer, owner, trader, mint, pam, ob, sp, gti, atb] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(A);
  const { ix, protection } = await rescueIx(rescuer, owner, trader, mint, { perpAssetMap: pam, orderbook: ob, splineCollection: sp, globalTraderIndex: [gti], activeTraderBuffer: [atb] }, { kind: "ReduceOnly", symbol: "SOL", sizeLots: 225n, limitPriceTicks: 5635n });
  const idlNames = (idl as any).instructions.find((i: any) => i.name === "rescue").accounts.map((a: any) => a.name);
  assert.equal(ix.accounts!.length, idlNames.length + 2, "IDL accounts + 1 GTI + 1 ATB");
  assert.equal(ix.accounts![0].address, rescuer);
  assert.equal(ix.accounts![0].role, AccountRole.WRITABLE_SIGNER);
  assert.equal(ix.accounts![2].address, protection);
  assert.equal(ix.accounts![2].role, AccountRole.WRITABLE, "protection must be writable (D-101)");
  assert.equal(ix.accounts![3].address, trader);
  assert.deepEqual(ix.accounts!.slice(-2).map((a) => [a.address, a.role]), [[gti, AccountRole.WRITABLE], [atb, AccountRole.WRITABLE]]);
  const d = Buffer.from(ix.data!);
  assert.equal(d.length, 8 + 1 + 16 + 8 + 8 + 1 + 1);
  assert.deepEqual(d.subarray(0, 8), disc("instructions", "rescue"));
  assert.equal(d[8], 1, "RescueKind::ReduceOnly");
  assert.equal(d.subarray(9, 25).toString("ascii").replace(/\0+$/, ""), "SOL");
  assert.equal(d.readBigUInt64LE(25), 225n);
  assert.equal(d.readBigUInt64LE(33), 5635n);
  assert.deepEqual([d[41], d[42]], [1, 1]);
});

test("guard: RescueExecuted log decodes into tiers/scores/bounty", () => {
  const enc = getAddressEncoder();
  const b = Buffer.concat([
    disc("events", "RescueExecuted"),
    Buffer.from(enc.encode(A(1))), Buffer.from(enc.encode(A(2))), Buffer.from(enc.encode(A(3))),
    Buffer.from([1]), Buffer.from("SOL".padEnd(16, "\0")),
    u64(225n), u32(1335), u32(1068), Buffer.from([3, 2]), u64(275_000n), u64(476_980_000n),
  ]);
  const ev = parseRescueExecuted(["Program log: x", `Program data: ${b.toString("base64")}`])!;
  assert.equal(ev.kind, "ReduceOnly");
  assert.equal(ev.symbol, "SOL");
  assert.equal(ev.sizeLots, 225n);
  assert.deepEqual([ev.preScore, ev.postScore, ev.preTier, ev.postTier], [1335, 1068, "Liquidatable", "Cancellable"]);
  assert.equal(ev.bounty, 275_000n);
  assert.equal(parseRescueExecuted(["Program data: AAAA"]), null);
});

test("guard: policy round-trips through a Protection account; error codes map to IDL names", async () => {
  const p = PRESETS.conservative;
  const enc = getAddressEncoder();
  const acct = Buffer.concat([
    disc("accounts", "Protection"), Buffer.from(enc.encode(A(2))), Buffer.from(enc.encode(A(3))), Buffer.from([0, 0]),
    encodePolicy(p), Buffer.from([1]), u64(10n), u64(5n), Buffer.from([0x10, 0x27]), u32(2), u64(1n), u64(2n), Buffer.from([254]),
  ]);
  const d = decodeProtection(acct);
  assert.deepEqual({ ...d.policy, ladder: [] }, { ...p, ladder: [] });
  assert.equal(d.active, true);
  assert.equal(d.lastRescueSlot, 10n);
  assert.equal(d.rescues, 2);
  assert.equal(d.owner, A(2));
  assert.notEqual(await protectionPda(A(2), A(3)), await protectionPda(A(3), A(2)));
  assert.equal(guardErrorName('{"InstructionError":[1,{"Custom":6017}]}'), "NotImplemented");
  assert.equal(guardErrorName("Error Number: 6006."), "CooldownActive");
  assert.equal(guardErrorName("no code here"), null);
});

function u64(v: bigint) { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b; }
function u32(v: number) { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }
