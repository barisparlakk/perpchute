/**
 * Load Agent A's Guard program into the local fork at its fixed program ID (no keypair needed):
 * the ELF becomes an executable account owned by BPF Loader 2 (non-upgradeable), via surfnet_setAccount.
 * Fork only. The .so path changes with every A rebuild, so it is passed in, never copied into git.
 *
 * Usage (repo root):  GUARD_SO=/path/to/ripcord_guard.so pnpm --filter @ripcord/rescuer fork:guard
 */
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { GUARD_PROGRAM_ID, isLocal, localRpc } from "../rescuer/src/fork/index";

const BPF_LOADER_2 = "BPFLoader2111111111111111111111111111111111";
const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    so: { type: "string", default: process.env.GUARD_SO },
    program: { type: "string", default: process.env.GUARD_PROGRAM_ID ?? GUARD_PROGRAM_ID },
    rpc: { type: "string", default: process.env.RPC_URL_FORK ?? "http://127.0.0.1:8899" },
  },
});
if (!values.so) throw new Error("set GUARD_SO (path to A's ripcord_guard.so) or pass --so");
if (!isLocal(values.rpc!)) throw new Error("deploy-guard runs on a local fork only");
const rpc = localRpc(values.rpc!);
const elf = await readFile(values.so);
if (elf.subarray(0, 4).toString("latin1") !== "\x7fELF") throw new Error(`${values.so} is not an ELF file`);
const lamports = await rpc<number>("getMinimumBalanceForRentExemption", [elf.length]);
await rpc("surfnet_setAccount", [values.program, { data: elf.toString("hex"), lamports, owner: BPF_LOADER_2, executable: true }]);
const info = await rpc<any>("getAccountInfo", [values.program, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }]);
if (!info?.value?.executable) throw new Error("guard account is not executable after deploy");
console.log(`guard deployed: ${values.program} (${elf.length} bytes, owner ${info.value.owner})`);
