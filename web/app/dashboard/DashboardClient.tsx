"use client";

import Link from "next/link";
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
  if (access?.status === "no-invite") {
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
          <p className="mt-1 text-sm">
            Not active. <span className="text-mute">Your positions are read-only here until you enable a PerpChute Guard.</span>
          </p>
        </div>
        {/* INTEGRATION: Guard Protection PDA + escrow balance (Agent A IDL) in M3. */}
        <Link href="/protect" className="bg-chute rounded-full px-4 py-2 text-sm font-medium text-black hover:brightness-110">
          Protect this account
        </Link>
      </Card>
      <RescueTimeline highlight={authority} />
      <TraderRiskPanel authority={authority} />
    </div>
  );
}
