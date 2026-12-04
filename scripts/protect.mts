/**
 * Put the "protected" fork twin under the Guard (what the web app does on mainnet, SPEC §5.2), fork only:
 *   1. initialize_config once (admin = .keys/fork-admin.json, fork test key)
 *   2. create_protection(policy) + Phoenix DelegateTrader(newPositionAuthority = Protection PDA) in ONE tx
 *   3. fund_escrow (bounty budget; USDC is minted on the fork by cheat)
 *   4. rescuer key .keys/fork-rescuer.json gets SOL + a USDC account for bounties
 * Needs the Guard deployed (fork:guard) and the twins seeded (fork:seed).
 *
 * Usage (repo root):  pnpm --filter @ripcord/rescuer fork:protect -- [--preset conservative] [--escrow 5]
 */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  GUARD_PROGRAM_ID, PRESETS, USDC_MINT, buildDelegateTraderIx, configPda, createProtectionIx, decodeProtection, readyForkClient, fundEscrowIx, fundWallet,
  initializeConfigIx, loadOrCreateWallet, localRpc, protectionPda, send, traderAccountOf, type PresetName,
} from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    preset: { type: "string", default: "conservative" },
    escrow: { type: "string", default: "5" },
    "min-cooldown": { type: "string", default: "5" },
    tag: { type: "string", default: "" }, // twin key suffix (seed-position --tag)
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
const policy = PRESETS[values.preset as PresetName];
if (!policy) throw new Error(`--preset must be one of ${Object.keys(PRESETS).join(", ")}`);
const rpc = localRpc(values.rpc!);
const client = await readyForkClient(values.rpc!, { log: (m) => console.error(m) }); // D-208
const mint = USDC_MINT as any;

const prog = await rpc<any>("getAccountInfo", [GUARD_PROGRAM_ID, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
if (!prog?.value?.executable) throw new Error(`Guard ${GUARD_PROGRAM_ID} is not deployed on this fork: run fork:guard first`);

// 1. config
const admin = await loadOrCreateWallet(join(ROOT, ".keys", "fork-admin.json"));
await rpc("requestAirdrop", [admin.address, 2_000_000_000]);
if (!(await rpc<any>("getAccountInfo", [await configPda(), { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]))?.value) {
  await send(rpc, [await initializeConfigIx(admin.address, mint, Number(values["min-cooldown"]))], admin, "initialize_config");
  console.log(`✓ guard config initialized (min cooldown ${values["min-cooldown"]} slots)`);
}

// 2. protection + delegation, atomically
const owner = await loadOrCreateWallet(join(ROOT, ".keys", `fork-protected${values.tag ? `-${values.tag}` : ""}.json`));
const trader = (await traderAccountOf(client, owner.address)) as any;
const protection = await protectionPda(owner.address, trader);
const existing = await rpc<any>("getAccountInfo", [protection, { encoding: "base64" }]);
if (!existing?.value) {
  await fundWallet(rpc, owner.address, USDC_MINT, BigInt(values.escrow!)); // SOL for rent + USDC for the escrow
  const delegate = buildDelegateTraderIx({ traderWallet: owner.address as any, traderAccount: trader, newPositionAuthority: protection } as any);
  await send(rpc, [await createProtectionIx(owner.address, trader, mint, policy, 0, 0), delegate as any], owner, "create_protection + DelegateTrader");
  console.log(`✓ protection ${protection} (${values.preset}: trigger ${policy.triggerScore}, target ${policy.targetScore}, step ${policy.maxStepBps / 100}%)`);
  // 3. escrow
  await send(rpc, [await fundEscrowIx(owner.address, trader, mint, BigInt(values.escrow!) * 1_000_000n)], owner, "fund_escrow");
  console.log(`✓ escrow funded: ${values.escrow} USDC`);
} else {
  const p = decodeProtection(Buffer.from(existing.value.data[0], "base64"));
  console.log(`✓ protection exists ${protection} (trigger ${p.policy.triggerScore}, rescues ${p.rescues}, active ${p.active})`);
}

// 4. rescuer
const rescuer = await loadOrCreateWallet(join(ROOT, ".keys", "fork-rescuer.json"));
await fundWallet(rpc, rescuer.address, USDC_MINT, 0n);
console.log(`✓ rescuer ${rescuer.address} funded with SOL (fork), USDC account ready for bounties`);
if (!process.env.DEMO_QUIET) console.log(`next: pnpm --filter @ripcord/rescuer fork -- --preset ${values.preset}`);
