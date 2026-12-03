import Link from "next/link";
import { DEFAULT_NETWORK } from "@/lib/env";
import { ParachuteMark } from "./ParachuteMark";
import { WalletButton } from "./WalletButton";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/protect", label: "Protect" },
  { href: "/shadow", label: "Shadow" },
  { href: "/replay", label: "Replay lab" },
];

export function SiteHeader() {
  return (
    <header className="border-line/60 sticky top-0 z-20 border-b bg-ink/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <ParachuteMark className="text-chute h-7 w-7" />
          Ripcord
        </Link>
        <nav className="text-mute hidden gap-5 text-sm md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="hover:text-text transition-colors">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <span className="border-line text-mute hidden rounded-full border px-3 py-1 text-xs sm:inline">
            {DEFAULT_NETWORK === "fork" ? "Fork · local demo" : "Mainnet · read-only"}
          </span>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
