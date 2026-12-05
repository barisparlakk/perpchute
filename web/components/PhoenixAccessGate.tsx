"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { PhoenixAccess } from "@/app/api/phoenix/access/[wallet]/route";
import { Card } from "./ui/Card";

/** Phoenix invite status of a wallet (mainnet only). null while loading; errors become "unknown". */
export function usePhoenixAccess(wallet: string | null, enabled = true): PhoenixAccess | null {
  const [access, setAccess] = useState<PhoenixAccess | null>(null);
  useEffect(() => {
    setAccess(null);
    if (!wallet || !enabled) return;
    let alive = true;
    fetch(`/api/phoenix/access/${wallet}`)
      .then((r) => r.json() as Promise<PhoenixAccess>)
      .then((a) => alive && setAccess(a.status ? a : { status: "unknown" }))
      .catch(() => alive && setAccess({ status: "unknown" }));
    return () => {
      alive = false;
    };
  }, [wallet, enabled]);
  return access;
}

/** Shown instead of account data when Phoenix says the wallet has no invite yet. */
export function NoPhoenixAccess({ className = "" }: { className?: string }) {
  return (
    <Card className={`p-6 ${className}`}>
      <p className="text-lg">This wallet doesn&apos;t have Phoenix access yet.</p>
      <p className="text-mute mt-2 max-w-xl text-sm">
        Phoenix perps are invite-only for now, so there is no trader account to read or protect. Once the wallet has an invite and
        a deposit on Phoenix, PerpChute picks it up here automatically.
      </p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <a href="https://phoenix.trade" target="_blank" rel="noreferrer" className="border-line hover:border-mute rounded-full border px-4 py-1.5">
          Get access on Phoenix ↗
        </a>
        <Link href="/shadow" className="text-chute rounded-full px-4 py-1.5 hover:underline">
          See PerpChute on a live trader in shadow mode →
        </Link>
      </div>
    </Card>
  );
}
