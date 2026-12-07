"use client";

import { useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import type { BuildResponse } from "@/app/api/protect/build/route";
import { shortAddr } from "@/lib/format";
import { useNetwork } from "./NetworkProvider";
import { Card } from "./ui/Card";

type SendState = { status: "idle" } | { status: "signing" | "sending" } | { status: "done"; signature: string } | { status: "error"; message: string };

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export function ReviewPanel({ build, onDone }: { build: BuildResponse; onDone: () => void }) {
  const { network } = useNetwork();
  const { signTransaction } = useWallet();
  const { connection } = useConnection();
  const [send, setSend] = useState<SendState>({ status: "idle" });

  async function signAndSend() {
    // Defence in depth: the server never returns a tx for mainnet, and the client refuses too.
    if (!build.signable || !build.txBase64 || build.network !== "fork" || network !== "fork" || !signTransaction) return;
    try {
      setSend({ status: "signing" });
      const tx = VersionedTransaction.deserialize(b64ToBytes(build.txBase64));
      const signed = await signTransaction(tx); // sign only: the wallet must not broadcast to its own (mainnet) RPC
      setSend({ status: "sending" });
      const signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
      for (let i = 0; i < 30; i++) {
        const { value } = await connection.getSignatureStatuses([signature]);
        const st = value[0];
        if (st?.err) throw new Error(`Transaction failed: ${JSON.stringify(st.err)}`);
        if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      setSend({ status: "done", signature });
      onDone();
    } catch (err) {
      setSend({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{build.action === "protect" ? "Protect" : "Revoke"}: one transaction, {build.instructions.length} instructions</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs ${build.network === "fork" ? "bg-chute/15 text-chute" : "bg-line text-mute"}`}>
          {build.network === "fork" ? "Local fork" : "Mainnet preview"}
        </span>
      </div>

      <ol className="mt-4 space-y-3">
        {build.instructions.map((ix, i) => (
          <li key={i} className="border-line rounded-xl border p-4">
            <p className="text-sm">
              <span className="text-chute mr-2 font-mono text-xs">{i + 1}</span>
              <span className="font-medium">{ix.programLabel}</span> · <span className="font-mono text-xs">{ix.name}</span>
            </p>
            <p className="text-mute mt-1 text-sm">{ix.summary}</p>
            <details className="mt-2">
              <summary className="text-mute hover:text-text cursor-pointer text-xs">{ix.accounts.length} accounts</summary>
              <ul className="mt-2 space-y-1 text-xs">
                {ix.accounts.map((a, k) => (
                  <li key={k} className="flex justify-between gap-3">
                    <span className="text-mute">{a.label}</span>
                    <span className="font-mono">
                      {shortAddr(a.address)}
                      {a.signer ? " · signer" : ""}
                      {a.writable ? " · writable" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ol>

      {build.blockers.length > 0 && (
        <ul className="mt-4 space-y-1">
          {build.blockers.map((b) => (
            <li key={b} className="text-mute border-line rounded-xl border px-3 py-2 text-xs">{b}</li>
          ))}
        </ul>
      )}

      {build.simulation && (
        <p className={`mt-4 text-xs ${build.simulation.err ? "text-danger" : "text-safe"}`}>
          Fork simulation: {build.simulation.err ? `failed (${JSON.stringify(build.simulation.err)})` : "ok"}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {build.signable && !signTransaction ? (
          <span className="text-mute text-sm">Connect this wallet to sign on the fork.</span>
        ) : build.signable ? (
          <button
            onClick={() => void signAndSend()}
            disabled={send.status === "signing" || send.status === "sending"}
            className="bg-chute rounded-full px-5 py-2.5 text-sm font-medium text-black hover:brightness-110 disabled:opacity-50"
          >
            {send.status === "signing" ? "Waiting for wallet…" : send.status === "sending" ? "Sending to fork…" : "Sign with wallet (fork)"}
          </button>
        ) : (
          build.network === "mainnet" && <AlertsCta />
        )}
        {send.status === "done" && <span className="text-safe text-sm">Confirmed on the fork · {shortAddr(send.signature)}</span>}
        {send.status === "error" && <span className="text-danger text-sm">{send.message}</span>}
      </div>
    </Card>
  );
}

function AlertsCta() {
  const bot = process.env.NEXT_PUBLIC_TELEGRAM_BOT;
  if (!bot) return <span className="text-mute text-sm">Telegram alerts run in the rescuer bot today; in-app sign-up is coming soon.</span>;
  return (
    <a href={`https://t.me/${bot}`} target="_blank" rel="noreferrer" className="border-line hover:border-mute rounded-full border px-5 py-2.5 text-sm">
      Enable Telegram alerts
    </a>
  );
}
