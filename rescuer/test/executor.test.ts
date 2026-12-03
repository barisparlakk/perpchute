import { test } from "node:test";
import assert from "node:assert/strict";
import { AccountRole, address, getAddressDecoder, getAddressEncoder } from "@solana/kit";
import { PRESETS } from "@ripcord/shared";
import idl from "../../packages/shared/idl/ripcord_guard.json";
import { GUARD_WINDOW_SLOTS, configPda, guardProgramDataPda, initializeConfigIx, decodeProtection, encodePolicy, fitWindow, guardErrorName, parseRescueExecuted, protectionPda, rescueIx, windowUsedBps } from "../src/executor/guard";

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

test("window cap: steps are fitted into max_total_bps like rules::apply_window (D-208)", () => {
  // conservative: max_total 7500; three 20% steps used 6000 → a 20% step (192 of 960) is cut to 15% (144)
  assert.equal(fitWindow(192n, 960n, 6000, 7500), 144n);
  assert.equal(fitWindow(192n, 960n, 0, 7500), 192n);
  assert.equal(fitWindow(10n, 960n, 7500, 7500), 0n);
  // the fitted size never rounds up past the cap (step_bps rounds up)
  const s = fitWindow(300n, 1001n, 6000, 7500);
  assert.ok((s * 10_000n + 1001n - 1n) / 1001n <= 1500n);
  assert.equal(windowUsedBps(1000n, { windowStartSlot: 900n, windowReducedBps: 6000 }), 6000);
  assert.equal(windowUsedBps(900n + GUARD_WINDOW_SLOTS, { windowStartSlot: 900n, windowReducedBps: 6000 }), 0);
});

test("initialize_config accounts follow the IDL (D-110: program_data 2nd, upgrade-authority admin)", async () => {
  const def = (idl as any).instructions.find((i: any) => i.name === "initialize_config");
  assert.deepEqual(def.accounts.map((a: any) => a.name), ["admin", "program_data", "config", "usdc_mint", "system_program"]);
  const admin = address("Ckb3wJ6V9YjHgsVHyJw1zjL8QFmN3PUmkYF9wNj5Fm9E");
  const ixn: any = await initializeConfigIx(admin, address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), 5);
  assert.equal(ixn.accounts.length, def.accounts.length);
  assert.equal(ixn.accounts[1].address, await guardProgramDataPda());
  assert.equal(ixn.accounts[2].address, await configPda());
});

test("D-211: cancel kind encodes as 0 with size 0 / price 0; NothingToCancel (6022) is in the IDL error map", async () => {
  const [rescuer, owner, trader, mint, pam, ob, sp, gti, atb] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(A);
  const m = { perpAssetMap: pam, orderbook: ob, splineCollection: sp, globalTraderIndex: [gti], activeTraderBuffer: [atb] };
  const { ix } = await rescueIx(rescuer, owner, trader, mint, m, { kind: "CancelRiskIncreasing", symbol: "SOL", sizeLots: 0n, limitPriceTicks: 0n });
  const red = await rescueIx(rescuer, owner, trader, mint, m, { kind: "ReduceOnly", symbol: "SOL", sizeLots: 0n, limitPriceTicks: 0n });
  const d = Buffer.from(ix.data!);
  assert.equal(d[8], 0, "CancelRiskIncreasing = enum 0");
  assert.equal(Buffer.from(red.ix.data!)[8], 1);
  assert.deepEqual(ix.accounts, red.ix.accounts, "same accounts as ReduceOnly");
  assert.ok(d.subarray(8 + 1 + 16, 8 + 1 + 16 + 16).equals(Buffer.alloc(16)), "size and limit price are 0");
  assert.equal(guardErrorName('rescue failed: {"InstructionError":[1,{"Custom":6022}]}'), "NothingToCancel");
});

test("D-211: steps to try = plan cancels (or a probe cancel), minus the NothingToCancel memo, then the reduce", async () => {
  const { stepsToTry } = await import("../src/executor/index");
  const reduce = { kind: "ReduceOnly" as const, symbol: "SOL", sizeLots: "225", reduceFraction: 0.25, limitPrice: 0, expectedScoreAfter: 600, expectedSlippageBps: 0 };
  const cancel = { ...reduce, kind: "CancelRiskIncreasing" as const, sizeLots: "0", reduceFraction: 0, symbol: "BTC" };
  const plan = (steps: any[]) => ({ trader: { authority: "x", pdaIndex: 0, subaccountIndex: 0 }, ts: 0, needed: true, preScore: 850, steps, expectedScoreAfter: 600, pLiqAfter: { h1h: 0 }, reason: "" });
  const kinds = (xs: any[]) => xs.map((s) => `${s.kind}:${s.symbol}`);
  assert.deepEqual(kinds(stepsToTry(plan([reduce]), true, () => false)), ["CancelRiskIncreasing:SOL", "ReduceOnly:SOL"]);
  assert.deepEqual(kinds(stepsToTry(plan([reduce]), false, () => false)), ["ReduceOnly:SOL"]);
  assert.deepEqual(kinds(stepsToTry(plan([reduce]), true, (s) => s === "SOL")), ["ReduceOnly:SOL"]);
  assert.deepEqual(kinds(stepsToTry(plan([cancel, reduce]), true, () => false)), ["CancelRiskIncreasing:BTC", "ReduceOnly:SOL"], "Risk API plan cancels win, no extra probe");
  assert.deepEqual(kinds(stepsToTry(plan([cancel]), true, () => true)), []);
});

test("D-211 am. 1: a cancel that does not land never blocks the reduce; only deterministic refusals are memoed", async () => {
  const { runSteps, memoCancel } = await import("../src/executor/index");
  const cancel = { kind: "CancelRiskIncreasing" as const, symbol: "SOL", sizeLots: "0", reduceFraction: 0, limitPrice: 0, expectedScoreAfter: 0, expectedSlippageBps: 0 };
  const reduce = { ...cancel, kind: "ReduceOnly" as const, sizeLots: "300" };
  const landed = { status: "rescued" as const, event: {} as any, signature: "sig" };
  const fail = (guardError: string | null) => ({ status: "failed" as const, reason: "x", guardError });
  const cases: [any, string[], boolean][] = [
    [fail("NothingToCancel"), ["CancelRiskIncreasing", "ReduceOnly"], true],
    [fail("UnsupportedKind"), ["CancelRiskIncreasing", "ReduceOnly"], true], // a Guard without D-111
    [fail(null), ["CancelRiskIncreasing", "ReduceOnly"], false], // transport / unknown: try again next tick
    [{ status: "skipped", reason: "no BTC position" }, ["CancelRiskIncreasing", "ReduceOnly"], false],
    [landed, ["CancelRiskIncreasing"], false], // a landed cancel is the answer (cooldown runs)
  ];
  for (const [cancelOut, tried, memo] of cases) {
    const seen: string[] = [];
    const missed: boolean[] = [];
    const out = await runSteps([cancel, reduce], async (s) => (seen.push(s.kind), s.kind === "ReduceOnly" ? landed : cancelOut), (_, o) => missed.push(memoCancel(o)));
    assert.deepEqual(seen, tried);
    assert.equal(out.status, "rescued");
    assert.deepEqual(missed, cancelOut === landed ? [] : [memo]);
  }
});
