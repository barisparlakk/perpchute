/**
 * Load Agent A's Guard into the local fork at its fixed program ID (no deploy keypair needed), as an UPGRADEABLE
 * program whose upgrade authority is the fork admin (.keys/fork-admin.json): A's D-110 lets only the upgrade
 * authority initialize the Config. Two accounts are written with surfnet_setAccount:
 *   program      (owner BPFLoaderUpgradeable, executable): UpgradeableLoaderState::Program { programdata }
 *   programdata  (PDA [program id]): UpgradeableLoaderState::ProgramData { slot, Some(admin) } ++ ELF
 * Fork only. The .so path changes with every A rebuild, so it is passed in, never copied into git; its sha256 is printed.
 *
 * Usage (repo root):  GUARD_SO=/path/to/ripcord_guard.so pnpm --filter @ripcord/rescuer fork:guard
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BPF_LOADER_UPGRADEABLE, GUARD_PROGRAM_ID, getAddressEncoder, guardProgramDataPda, isLocal, loadOrCreateWallet, localRpc } from "../rescuer/src/fork/index";

const ROOT = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    so: { type: "string", default: process.env.GUARD_SO },
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
if (!values.so) throw new Error("set GUARD_SO (path to A's ripcord_guard.so) or pass --so");
if (!isLocal(values.rpc!)) throw new Error("deploy-guard runs on a local fork only");
const rpc = localRpc(values.rpc!);
const elf = await readFile(values.so);
if (elf.subarray(0, 4).toString("latin1") !== "\x7fELF") throw new Error(`${values.so} is not an ELF file`);
const sha = createHash("sha256").update(elf).digest("hex");

const enc = getAddressEncoder();
const admin = await loadOrCreateWallet(join(ROOT, ".keys", "fork-admin.json"));
const programData = await guardProgramDataPda();
const slot = BigInt(await rpc<number>("getSlot", []));

const pd = Buffer.alloc(45 + elf.length);
pd.writeUInt32LE(3, 0); // ProgramData
pd.writeBigUInt64LE(slot, 4);
pd.writeUInt8(1, 12); // Some(upgrade authority)
Buffer.from(enc.encode(admin.address)).copy(pd, 13);
elf.copy(pd, 45);
const prog = Buffer.alloc(36);
prog.writeUInt32LE(2, 0); // Program
Buffer.from(enc.encode(programData)).copy(prog, 4);

const rent = (n: number) => rpc<number>("getMinimumBalanceForRentExemption", [n]);
await rpc("surfnet_setAccount", [programData, { data: pd.toString("hex"), lamports: await rent(pd.length), owner: BPF_LOADER_UPGRADEABLE, executable: false }]);
await rpc("surfnet_setAccount", [GUARD_PROGRAM_ID, { data: prog.toString("hex"), lamports: await rent(prog.length), owner: BPF_LOADER_UPGRADEABLE, executable: true }]);
const info = await rpc<any>("getAccountInfo", [GUARD_PROGRAM_ID, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
if (!info?.value?.executable) throw new Error("guard account is not executable after deploy");
console.log(`guard deployed: ${GUARD_PROGRAM_ID} (${elf.length} bytes, sha256 ${sha.slice(0, 8)}…${sha.slice(-4)}, upgradeable, upgrade authority = fork admin ${admin.address.slice(0, 4)}…)`);
