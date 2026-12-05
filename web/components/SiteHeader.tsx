import Link from "next/link";
import { NetworkSwitch } from "./NetworkSwitch";
import { ParachuteMark } from "./ParachuteMark";
import { WalletButton } from "./WalletButton";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/protect", label: "Protect" },
  { href: "/shadow", label: "Shadow" },
  { href: "/replay", label: "Replay lab" },
  { href: "/rescuers", label: "Rescuers" },
];

export function SiteHeader() {
  return (
    <header className="border-line/60 sticky top-0 z-20 border-b bg-ink/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <ParachuteMark className="text-chute h-7 w-7" />
          PerpChute
        </Link>
        <nav className="text-mute hidden gap-5 text-sm md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="hover:text-text transition-colors">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <NetworkSwitch />
          <WalletButton />
        </div>
      </div>
      <nav aria-label="Main" className="text-mute -mt-1 flex gap-5 overflow-x-auto px-4 pb-3 text-sm whitespace-nowrap md:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="hover:text-text transition-colors">
            {n.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
