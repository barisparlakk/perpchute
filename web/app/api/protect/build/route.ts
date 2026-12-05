import { NextResponse } from "next/server";
import {
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  isAddress,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
} from "@solana/kit";
import {
  buildDelegateTraderIx,
  getPhoenixTraderSubaccountAddress,
  PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
  PHOENIX_LOG_AUTHORITY_ADDRESS,
  PHOENIX_PROGRAM_ADDRESS,
} from "@ellipsis-labs/rise";
import type { Policy } from "@ripcord/shared";
import {
  ATA_PROGRAM,
  closeProtectionIx,
  createOwnerUsdcAtaIx,
  createProtectionIx,
  fundEscrowIx,
  GUARD_ERRORS,
  guardAccounts,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  USDC_MINT,
  validatePolicy,
} from "@/lib/guard";
import { getMultipleAccounts, rpcCall } from "@/lib/rpc";
import type { Network } from "@/lib/env";

export const dynamic = "force-dynamic";

interface BuildRequest {
  network: Network;
  action: "protect" | "revoke";
  owner: string;
  pdaIndex?: number;
  subaccountIndex: number;
  policy?: Policy;
  escrowUsdc?: number;
}

export interface IxPreview {
  program: string;
  programLabel: string;
  name: string;
  summary: string;
  accounts: { address: string; label: string; writable: boolean; signer: boolean }[];
}

export interface BuildResponse {
  network: Network;
  action: BuildRequest["action"];
  signable: boolean;
  /** Why the transaction cannot be signed here (mainnet, Guard not deployed, …). */
  blockers: string[];
  instructions: IxPreview[];
  /** Unsigned v0 transaction, base64. Only present when signable (fork). Never for mainnet. */
  txBase64: string | null;
  simulation: { err: unknown; logs: string[] } | null;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as BuildRequest | null;
  if (!body || !isAddress(body.owner)) return NextResponse.json({ error: "invalid request" }, { status: 400 });
  const network: Network = body.network === "fork" ? "fork" : "mainnet";
  const owner = address(body.owner);
  const pdaIndex = body.pdaIndex ?? 0;
  const sub = Number(body.subaccountIndex);
  if (!Number.isInteger(sub) || sub < 0 || sub > 255) return NextResponse.json({ error: "invalid subaccount" }, { status: 400 });

  if (body.action === "protect") {
    if (!body.policy) return NextResponse.json({ error: "policy required" }, { status: 400 });
    const problems = validatePolicy(body.policy);
    if (problems.length) return NextResponse.json({ error: problems.join("; ") }, { status: 400 });
  }

  const trader = await getPhoenixTraderSubaccountAddress({ authority: owner as never, traderPdaIndex: pdaIndex, subaccountIndex: sub });
  const g = await guardAccounts(owner, trader);

  const labels = new Map<string, string>([
    [owner, "Your wallet"],
    [trader, `Phoenix trader (${sub === 0 ? "cross margin" : `isolated #${sub}`})`],
    [g.protection, "PerpChute Protection PDA"],
    [g.escrow, "Bounty escrow (USDC)"],
    [g.ownerUsdc, "Your USDC account"],
    [g.config, "PerpChute Guard config"],
    [USDC_MINT, "USDC mint"],
    [g.program, "PerpChute Guard program"],
    [PHOENIX_PROGRAM_ADDRESS, "Phoenix program"],
    [PHOENIX_LOG_AUTHORITY_ADDRESS, "Phoenix log authority"],
    [PHOENIX_GLOBAL_CONFIGURATION_ADDRESS, "Phoenix global config"],
    [TOKEN_PROGRAM, "SPL Token program"],
    [ATA_PROGRAM, "Associated Token program"],
    [SYSTEM_PROGRAM, "System program"],
  ]);

  const ixs: { ix: Instruction; name: string; summary: string }[] = [];
  const delegate = (to: Address) =>
    buildDelegateTraderIx({ traderWallet: owner as never, traderAccount: trader, newPositionAuthority: to }) as unknown as Instruction;

  const escrowAtoms = body.action === "protect" ? BigInt(Math.round(Math.max(0, body.escrowUsdc ?? 0) * 1e6)) : 0n;
  if (body.action === "protect") {
    // Order as programs/ripcord-guard/README.md: create_protection → DelegateTrader → fund_escrow
    // (create-before-delegate is the order B's fork runs used; no instruction reads another's result).
    const policy = body.policy!;
    ixs.push({
      ix: createProtectionIx(g, policy, pdaIndex, sub),
      name: "create_protection",
      summary: `Create your Protection with trigger ${policy.triggerScore}, target ${policy.targetScore}, max ${policy.maxStepBps / 100}% per rescue, ${policy.maxTotalBps / 100}% per 24h.`,
    });
    ixs.push({
      ix: delegate(g.protection),
      name: "DelegateTrader",
      summary: "Phoenix: set the position authority to your Protection PDA. It can place and cancel orders, never withdraw, deposit or re-delegate.",
    });
    if (escrowAtoms > 0n)
      ixs.push({
        ix: fundEscrowIx(g, escrowAtoms),
        name: "fund_escrow",
        summary: `Move $${(Number(escrowAtoms) / 1e6).toFixed(2)} USDC into the bounty escrow. Only rescuers (per verified rescue) or you can take it out.`,
      });
  } else {
    ixs.push({
      ix: delegate(owner),
      name: "DelegateTrader",
      summary: "Phoenix: take the position authority back to your own wallet.",
    });
    ixs.push({
      ix: createOwnerUsdcAtaIx(g),
      name: "CreateIdempotent",
      summary: "Make sure your USDC account exists so the escrow can be returned to it (does nothing if it already exists).",
    });
    ixs.push({
      ix: closeProtectionIx(g),
      name: "close_protection",
      summary: "Close your Protection and return the remaining escrow and rent to you.",
    });
  }

  const instructions: IxPreview[] = ixs.map(({ ix, name, summary }) => ({
    program: ix.programAddress,
    programLabel: ix.programAddress === PHOENIX_PROGRAM_ADDRESS ? "Phoenix" : ix.programAddress === ATA_PROGRAM ? "Associated Token" : "PerpChute Guard",
    name,
    summary,
    accounts: (ix.accounts ?? []).map((a) => ({
      address: a.address,
      label: labels.get(a.address) ?? "account",
      writable: a.role === 1 || a.role === 3,
      signer: a.role === 2 || a.role === 3,
    })),
  }));

  // ----- signability: mainnet never; fork only when the fork is enabled for this deploy, the Guard is deployed
  // and configured, the trader exists, the owner can pay the escrow, and the simulation passes.
  const blockers: string[] = [];
  if (network === "mainnet") blockers.push("Mainnet is read-only: PerpChute is not deployed on mainnet, so this is a preview. Nothing will be signed.");
  if (network === "fork" && process.env.NEXT_PUBLIC_FORK_ENABLED !== "1") blockers.push("The local fork is not enabled on this deployment.");

  let txBase64: string | null = null;
  let simulation: BuildResponse["simulation"] = null;
  if (network === "fork" && blockers.length === 0) {
    try {
      const [prog, cfg, traderAcc] = await getMultipleAccounts("fork", [g.program, g.config, trader]);
      if (!prog?.executable) blockers.push("The PerpChute Guard is not deployed on the local fork.");
      else if (!cfg) blockers.push("The Guard config is not initialized on the local fork (run fork:guard).");
      if (!traderAcc) blockers.push("This Phoenix trader does not exist on the local fork (clone or seed it first).");
      if (escrowAtoms > 0n) {
        const bal = await rpcCall<{ value: { amount: string } }>("fork", "getTokenAccountBalance", [g.ownerUsdc, { commitment: "confirmed" }]).catch(() => null);
        const have = BigInt(bal?.value.amount ?? "0");
        if (have < escrowAtoms) blockers.push(`Your wallet has $${(Number(have) / 1e6).toFixed(2)} USDC on the fork; the escrow needs $${(Number(escrowAtoms) / 1e6).toFixed(2)}. Lower the escrow or fund the wallet on the fork.`);
      }
      if (blockers.length === 0) {
        const { value } = await rpcCall<{ value: { blockhash: string; lastValidBlockHeight: number } }>("fork", "getLatestBlockhash", [
          { commitment: "confirmed" },
        ]);
        const msg = appendTransactionMessageInstructions(
          ixs.map((x) => x.ix),
          setTransactionMessageLifetimeUsingBlockhash(
            { blockhash: value.blockhash as Blockhash, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) },
            setTransactionMessageFeePayer(owner, createTransactionMessage({ version: 0 })),
          ),
        );
        txBase64 = getBase64EncodedWireTransaction(compileTransaction(msg));
        const sim = await rpcCall<{ value: { err: unknown; logs: string[] | null } }>("fork", "simulateTransaction", [
          txBase64,
          { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" },
        ]);
        simulation = { err: sim.value.err, logs: sim.value.logs ?? [] };
        if (sim.value.err) blockers.push(`Fork simulation failed: ${explainSimError(sim.value.err, ixs.map((x) => x.name))}`);
      }
    } catch (err) {
      blockers.push(err instanceof Error ? err.message : String(err));
    }
  }

  const signable = network === "fork" && blockers.length === 0 && txBase64 !== null;
  const res: BuildResponse = {
    network,
    action: body.action,
    signable,
    blockers,
    instructions,
    txBase64: signable ? txBase64 : null,
    simulation,
  };
  return NextResponse.json(res);
}

/** `{"InstructionError":[i,{"Custom":6003}]}` → "create_protection: PolicyOutOfBounds (6003)". */
function explainSimError(err: unknown, names: string[]): string {
  const ie = (err as { InstructionError?: [number, unknown] })?.InstructionError;
  if (!ie) return JSON.stringify(err);
  const [i, e] = ie;
  const custom = (e as { Custom?: number })?.Custom;
  const where = names[i] ?? `instruction ${i + 1}`;
  if (typeof custom === "number" && names[i] !== "DelegateTrader" && GUARD_ERRORS[custom]) {
    const g = GUARD_ERRORS[custom];
    return `${where}: ${g.name} (${custom})${g.msg ? `, ${g.msg}` : ""}`;
  }
  return `${where}: ${JSON.stringify(e)}`;
}
