"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { PRESETS, type Policy, type PresetName } from "@ripcord/shared";
import type { ProtectAccount } from "@/app/api/protect/accounts/route";
import type { BuildResponse } from "@/app/api/protect/build/route";
import { useNetwork } from "@/components/NetworkProvider";
import { PolicyEditor } from "@/components/PolicyEditor";
import { ReviewPanel } from "@/components/ReviewPanel";
import { Card } from "@/components/ui/Card";
import { TierPill } from "@/components/ui/TierPill";
import { WalletButton } from "@/components/WalletButton";
import { NoPhoenixAccess, usePhoenixAccess } from "@/components/PhoenixAccessGate";
import { shortAddr } from "@/lib/format";

type Accounts = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; accounts: ProtectAccount[] };

export function ProtectClient() {
  const { publicKey } = useWallet();
  const { network } = useNetwork();
  // Read-only preview for any address (?owner=…): no wallet, so nothing can ever be signed.
  const previewOwner = useSearchParams().get("owner");
  const viewOnly = !publicKey && !!previewOwner && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(previewOwner);
  const owner = publicKey?.toBase58() ?? (viewOnly ? previewOwner : null);

  // Invite gate on mainnet only: fork demo wallets are fresh keys without an invite.
  const access = usePhoenixAccess(owner, network === "mainnet");
  const [accounts, setAccounts] = useState<Accounts>({ status: "loading" });
  const [selected, setSelected] = useState(0);
  const [policy, setPolicy] = useState<{ preset: PresetName | "custom"; policy: Policy }>({ preset: "balanced", policy: { ...PRESETS.balanced, ladder: [] } });
  const [escrow, setEscrow] = useState(5);
  const [build, setBuild] = useState<BuildResponse | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    if (!owner) return;
    setAccounts({ status: "loading" });
    try {
      const res = await fetch(`/api/protect/accounts?network=${network}&owner=${owner}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setAccounts({ status: "ok", accounts: body.accounts });
    } catch (err) {
      setAccounts({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, [owner, network]);

  useEffect(() => {
    setBuild(null);
    void loadAccounts();
  }, [loadAccounts]);

  async function review(action: "protect" | "revoke", sub: number) {
    if (!owner) return;
    setBuilding(true);
    setBuildError(null);
    setBuild(null);
    try {
      const res = await fetch("/api/protect/build", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ network, action, owner, subaccountIndex: sub, policy: policy.policy, escrowUsdc: escrow }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setBuild(body as BuildResponse);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : String(err));
    } finally {
      setBuilding(false);
    }
  }

  if (!owner) {
    return (
      <Card className="mt-8 flex flex-col items-center gap-4 p-10 text-center">
        <p className="text-lg">Connect the wallet you trade with on Phoenix.</p>
        <WalletButton />
        <p className="text-mute text-sm">
          No Phoenix account? Preview the flow for any trader with <code className="text-text">/protect?owner=&lt;address&gt;</code>, or
          try <Link href="/shadow" className="text-chute hover:underline">shadow mode</Link>.
        </p>
      </Card>
    );
  }

  if (access?.status === "no-invite") {
    return (
      <div className="mt-8 space-y-4">
        {viewOnly && (
          <p className="border-warn/50 text-warn rounded-xl border px-4 py-3 text-sm">
            Read-only preview as <span className="font-mono">{shortAddr(owner)}</span>.
          </p>
        )}
        <NoPhoenixAccess />
      </div>
    );
  }

  const acct = accounts.status === "ok" ? accounts.accounts[Math.min(selected, accounts.accounts.length - 1)] : null;
  const invalid = policy.policy.targetScore >= policy.policy.triggerScore;

  return (
    <div className="mt-8 space-y-10">
      {viewOnly && (
        <p className="border-warn/50 text-warn rounded-xl border px-4 py-3 text-sm">
          Read-only preview as <span className="font-mono">{shortAddr(owner!)}</span>. Connect that wallet to sign.
        </p>
      )}
      {network === "mainnet" && (
        <p className="border-line text-mute rounded-xl border px-4 py-3 text-sm">
          Mainnet shadow mode: you can preview exactly what PerpChute would sign, but nothing is sent. The PerpChute Guard is not
          deployed on mainnet during the hackathon; the live demo runs on a local mainnet fork.
        </p>
      )}

      {/* 1. Account */}
      <section>
        <h2 className="text-lg font-medium"><span className="text-chute mr-2 font-mono text-sm">1</span>Phoenix account</h2>
        {accounts.status === "loading" && <div className="bg-panel border-line mt-4 h-24 animate-pulse rounded-2xl border" />}
        {accounts.status === "error" && (
          <Card className="mt-4 p-5 text-sm">
            <p className="text-danger">Couldn&apos;t read your Phoenix accounts on {network}: {accounts.message}</p>
            <button onClick={() => void loadAccounts()} className="border-line mt-3 rounded-full border px-4 py-1.5">Try again</button>
          </Card>
        )}
        {accounts.status === "ok" && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accounts.accounts.map((a, i) => (
              <button
                key={a.subaccountIndex}
                onClick={() => {
                  setSelected(i);
                  setBuild(null);
                }}
                className={`rounded-2xl border p-4 text-left ${i === selected ? "border-chute bg-chute/5" : "border-line bg-panel hover:border-mute"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{a.subaccountIndex === 0 ? "Cross margin" : `Isolated #${a.subaccountIndex}`}</span>
                  {a.tier && <TierPill tier={a.tier} />}
                </div>
                <p className="text-mute mt-1 font-mono text-xs">{shortAddr(a.trader)}</p>
                <p className="mt-3 text-xs">
                  {!a.exists ? (
                    <span className="text-mute">No trader account on {network}</span>
                  ) : a.delegation === "ripcord" ? (
                    <span className="text-safe">Protected by PerpChute</span>
                  ) : a.delegation === "other" ? (
                    <span className="text-warn">Delegated to {shortAddr(a.positionAuthority ?? "")}</span>
                  ) : (
                    <span className="text-mute">Not protected{a.score != null ? ` · score ${Math.round(a.score)}` : ""}</span>
                  )}
                </p>
              </button>
            ))}
          </div>
        )}
        {acct?.delegation === "other" && (
          <p className="text-warn mt-3 text-sm">
            This account already delegates its position authority to another program. Protecting it replaces that delegation.
          </p>
        )}
      </section>

      {acct?.delegation === "ripcord" ? (
        <section>
          <h2 className="text-lg font-medium">PerpChute is protecting this account</h2>
          <p className="text-mute mt-2 text-sm">
            Revoking gives the position authority back to your wallet and returns the unused escrow. You can always do this, in
            any state.
          </p>
          <button
            onClick={() => void review("revoke", acct.subaccountIndex)}
            disabled={building}
            className="border-line hover:border-mute mt-4 rounded-full border px-5 py-2.5 text-sm"
          >
            {building ? "Building…" : "Review revoke"}
          </button>
        </section>
      ) : (
        <>
          {/* 2. Policy */}
          <section>
            <h2 className="text-lg font-medium"><span className="text-chute mr-2 font-mono text-sm">2</span>How should PerpChute act?</h2>
            <div className="mt-4">
              <PolicyEditor value={policy} onChange={(v) => { setPolicy(v); setBuild(null); }} />
            </div>
          </section>

          {/* 3. Escrow */}
          <section>
            <h2 className="text-lg font-medium"><span className="text-chute mr-2 font-mono text-sm">3</span>Bounty budget</h2>
            <p className="text-mute mt-2 text-sm">
              Prepaid USDC that pays rescuers only after a verified rescue. A rescue costs cents to a few dollars. Withdraw the rest
              any time.
            </p>
            <label className="mt-4 flex max-w-xs items-center gap-2">
              <span className="text-mute">$</span>
              <input
                type="number"
                min={0}
                max={1000}
                step={1}
                value={escrow}
                onChange={(e) => { setEscrow(Math.max(0, Number(e.target.value))); setBuild(null); }}
                className="border-line bg-panel w-full rounded-full border px-4 py-2 tabular-nums"
                aria-label="Escrow amount in USDC"
              />
              <span className="text-mute">USDC</span>
            </label>
          </section>

          <GuardCan />

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => acct && void review("protect", acct.subaccountIndex)}
              disabled={!acct || building || invalid}
              className="bg-chute rounded-full px-6 py-3 text-sm font-medium text-black hover:brightness-110 disabled:opacity-40"
            >
              {building ? "Building…" : network === "fork" ? "Review transaction" : "Preview transaction"}
            </button>
          </div>
        </>
      )}

      {buildError && <p className="text-danger text-sm">{buildError}</p>}
      {build && <ReviewPanel build={build} onDone={() => void loadAccounts()} />}
    </div>
  );
}

function GuardCan() {
  return (
    <Card className="grid gap-4 p-5 text-sm sm:grid-cols-2">
      <div>
        <p className="text-safe font-medium">The Guard can</p>
        <ul className="text-mute mt-2 space-y-1">
          <li>Place reduce-only orders, only when you are past your trigger</li>
          <li>Cancel orders that increase your risk</li>
          <li>Pay a capped bounty from your escrow after a verified rescue</li>
        </ul>
      </div>
      <div>
        <p className="text-danger font-medium">It can never</p>
        <ul className="text-mute mt-2 space-y-1">
          <li>Withdraw or deposit funds on Phoenix</li>
          <li>Re-delegate your account or increase exposure</li>
          <li>Stop you from revoking, at any time</li>
        </ul>
      </div>
    </Card>
  );
}
