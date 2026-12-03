/**
 * First end-to-end rescue on the fork, with evidence: health, position, position value and escrow/rescuer USDC
 * before and after one Guard `rescue` sent by the real ForkExecutor (same code path as `fork` mode).
 * Needs: fork:up, fork:seed, fork:guard (A's .so), fork:protect, and the protected twin at risk (fork:crash).
 *
 * Usage (repo root):  pnpm --filter @ripcord/rescuer fork:rescue -- [--preset conservative]
 */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  ForkExecutor, HawkeyeHealthSource, PRESETS, USDC_MINT, ata, readyForkClient, loadOrCreateWallet, localPlan, localRpc, protectionPda, traderAccountOf,
  type PresetName,
} from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    preset: { type: "string", default: "conservative" },
    symbol: { type: "string", default: "SOL" },
    tag: { type: "string", default: "" }, // twin key suffix (seed-position --tag)
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
const rpc = localRpc(values.rpc!);
const client = await readyForkClient(values.rpc!, { log: (m) => console.error(m) }); // D-208
const symbol = values.symbol!;
const health = new HawkeyeHealthSource(client, [symbol]);
const owner = await loadOrCreateWallet(join(ROOT, ".keys", `fork-protected${values.tag ? `-${values.tag}` : ""}.json`));
const rescuer = await loadOrCreateWallet(join(ROOT, ".keys", "fork-rescuer.json"));
const ref = { authority: owner.address, pdaIndex: 0, subaccountIndex: 0 };
const trader = (await traderAccountOf(client, owner.address)) as any;
const escrow = await ata(await protectionPda(owner.address, trader), USDC_MINT as any);
const rescuerUsdc = await ata(rescuer.address, USDC_MINT as any);

const usdc = async (a: string) => BigInt((await rpc<any>("getTokenAccountBalance", [a]).catch(() => null))?.value?.amount ?? "0");
async function snapshot(label: string) {
  const h = (await health.read(ref))!;
  const a = await client.rpc.hawkeye.viewMarginForAsset({ authority: owner.address as any, traderPdaIndex: 0, traderSubaccountIndex: 0, symbol: symbol as any });
  const d: any = a.returnData?.decoded ?? {};
  const s = { tier: h.tier, score: h.score, ec: h.effectiveCollateralUsd, mm: h.maintenanceMarginUsd, lots: d.baseLots ?? 0n, positionValueQuoteLots: d.positionValueQuoteLots ?? null, escrow: await usdc(escrow), rescuerUsdc: await usdc(rescuerUsdc) };
  console.log(`${label.padEnd(6)} ${s.tier.padEnd(12)} score ${s.score.toFixed(1).padStart(7)}  EC $${s.ec.toFixed(2)}  MM $${s.mm.toFixed(2)}  ${symbol} ${s.lots} lots  positionValue ${s.positionValueQuoteLots} quote lots  escrow ${s.escrow}  rescuerUSDC ${s.rescuerUsdc} atoms`);
  return { h, s };
}

const before = await snapshot("before");
const policy = PRESETS[values.preset as PresetName];
const plan = localPlan(before.h, policy);
console.log(`plan: ${plan.reason}`);
const exec = new ForkExecutor({ rpc, client, rescuer, usdcMint: USDC_MINT as any, keeperPauseFile: join(ROOT, "rescuer", "data", "fork", "keeper.pause"), log: (m, x) => console.log(`  ${m} ${JSON.stringify(x ?? {})}`) });
const out = await exec.rescue(before.h, plan);
if (out.status !== "rescued") {
  console.log(`RESULT ${out.status}: ${"guardError" in out ? `${out.guardError} ` : ""}${out.reason}`);
  process.exit(1);
}
const after = await snapshot("after");
const e = out.event;
console.log(`RESULT rescued  sig ${out.signature}`);
console.log(`RescueExecuted: ${e.kind} ${e.sizeLots} lots ${e.symbol}, score ${e.preScore} → ${e.postScore}, tier ${e.preTier} → ${e.postTier}, bounty ${e.bountyUsdcAtoms} atoms, slot ${e.slot}`);
console.log(`checks: position ${before.s.lots} → ${after.s.lots} (Δ ${BigInt(after.s.lots) - BigInt(before.s.lots)}), escrow Δ ${after.s.escrow - before.s.escrow}, rescuer Δ ${after.s.rescuerUsdc - before.s.rescuerUsdc}, positionValue ${before.s.positionValueQuoteLots} → ${after.s.positionValueQuoteLots}`);
