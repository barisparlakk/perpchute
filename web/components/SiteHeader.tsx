import Link from "next/link";
import { MobileNav } from "./MobileNav";
import { NavLinks } from "./NavLinks";
import { NetworkSwitch } from "./NetworkSwitch";
import { ParachuteMark } from "./ParachuteMark";
import { WalletButton } from "./WalletButton";

/** Floating, frosted pill bar. Pages scroll underneath it. */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 px-3 pt-3 sm:px-4">
      <div className="bg-ink/65 mx-auto flex h-14 max-w-6xl items-center gap-6 rounded-full border border-white/[0.08] pr-2 pl-4 shadow-[0_10px_40px_-12px_rgba(0,0,0,0.7)] backdrop-blur-xl backdrop-saturate-150">
        <Link href="/" className="text-text flex items-center gap-2 rounded-full text-[15px] font-semibold tracking-[-0.02em]">
          <ParachuteMark className="text-chute h-6 w-6" />
          PerpChute
        </Link>
        <nav aria-label="Main" className="hidden md:block">
          <NavLinks className="flex gap-0.5" />
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <NetworkSwitch />
          <WalletButton />
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
