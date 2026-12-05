"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ProtectAccount } from "@/app/api/protect/accounts/route";
import { useWallet } from "@solana/wallet-adapter-react";
import { RescueTimeline } from "@/components/RescueTimeline";
import { TraderRiskPanel } from "@/components/TraderRiskPanel";
import { NoPhoenixAccess, usePhoenixAccess } from "@/components/PhoenixAccessGate";
import { Card } from "@/components/ui/Card";
import { WalletButton } from "@/components/WalletButton";
import { useNetwork } from "@/components/NetworkProvider";

export function DashboardClient() {
  const { publicKey, connecting } = useWallet();
  const { network } = useNetwork();
  // Invite gate on mainnet only: fork demo wallets are fresh keys without an invite.
  const access = usePhoenixAccess(publicKey?.toBase58() ?? null, network === "mainnet");

  if (!publicKey) {
    return (
      <div className="mt-8 space-y-6">
        <Card className="flex flex-col items-center gap-4 p-10 text-center">
          <p className="text-lg">Connect the wallet you trade with on Phoenix.</p>
          <p className="text-mute max-w-md text-sm">
            PerpChute reads your Phoenix margin and shows what it would do if your account got close to liquidation. Connecting
            doesn&apos;t sign anything.
          </p>
          {connecting ? <p className="text-mute text-sm">Connecting…</p> : <WalletButton />}
          <Link href="/shadow" className="text-chute text-sm hover:underline">
            Or look up any trader in shadow mode →
          </Link>
        </Card>
        <RescueTimeline />
      </div>
    );
  }

  const authority = publicKey.toBase58();
  return <ConnectedDashboard authority={authority} network={network} noInvite={access?.status === "no-invite"} />;
}

function ConnectedDashboard({ authority, network, noInvite }: { authority: string; network: "fork" | "mainnet"; noInvite: boolean }) {
  // Which of this wallet's Phoenix accounts are delegated to a PerpChute Protection (read from chain).
  const [protectedSubs, setProtectedSubs] = useState<number[] | "unknown" | null>(null);
  useEffect(() => {
    setProtectedSubs(null);
    if (noInvite) return;
    let alive = true;
    fetch(`/api/protect/accounts?network=${network}&owner=${authority}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { accounts?: ProtectAccount[] } | null) => {
        if (alive) setProtectedSubs(b?.accounts ? b.accounts.filter((a) => a.delegation === "ripcord").map((a) => a.subaccountIndex) : "unknown");
      })
      .catch(() => alive && setProtectedSubs("unknown"));
    return () => {
      alive = false;
    };
  }, [authority, network, noInvite]);
  const active = Array.isArray(protectedSubs) && protectedSubs.length > 0;

  if (noInvite) {
    return (
      <div className="mt-6 space-y-6">
        <NoPhoenixAccess />
        <RescueTimeline />
      </div>
    );
  }
  return (
    <div className="mt-6 space-y-6">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <p className="text-mute text-xs">Protection</p>
          {active ? (
            <p className="text-safe mt-1 text-sm">
              Active on {(protectedSubs as number[]).map((i) => (i === 0 ? "cross margin" : `isolated #${i}`)).join(", ")}.{" "}
              <span className="text-mute">The Guard can step in when your score passes your trigger.</span>
            </p>
          ) : (
            <p className="mt-1 text-sm">
              {protectedSubs === null ? "Checking…" : protectedSubs === "unknown" ? "Couldn't read your protection status." : "Not active."}{" "}
              <span className="text-mute">Your positions are read-only here until you enable a PerpChute Guard.</span>
            </p>
          )}
        </div>
        <Link href="/protect" className={active ? "border-line hover:border-mute rounded-full border px-4 py-2 text-sm" : "bg-chute rounded-full px-4 py-2 text-sm font-medium text-black hover:brightness-110"}>
          {active ? "Manage protection" : "Protect this account"}
        </Link>
      </Card>
      <RescueTimeline highlight={authority} />
      <TraderRiskPanel authority={authority} />
    </div>
  );
}
