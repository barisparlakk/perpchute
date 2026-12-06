import Link from "next/link";
import { MobileNav } from "./MobileNav";
import { NavLinks } from "./NavLinks";
import { NetworkSwitch } from "./NetworkSwitch";
import { Logo } from "./ParachuteMark";
import { WalletButton } from "./WalletButton";

/**
 * Floating glass bar with the logo centred (issue #28): links on the left, network, wallet and the main action on the
 * right. Below xl the links move into the menu; on phones the wallet and network go there too, so the logo stays centred.
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 px-3 pt-3 sm:px-4">
      <div className="bg-ink/65 mx-auto grid h-14 max-w-6xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 rounded-full border border-white/[0.1] px-2 shadow-[0_10px_40px_-12px_rgba(0,0,0,0.7)] backdrop-blur-xl backdrop-saturate-150">
        <nav aria-label="Main" className="min-w-0">
          <NavLinks className="hidden gap-0.5 xl:flex" />
        </nav>
        <Link href="/" aria-label="PerpChute home" className="rounded-full px-2 text-[19px]">
          <Logo />
        </Link>
        <div className="flex min-w-0 items-center justify-end gap-2">
          <NetworkSwitch />
          <div className="hidden md:block">
            <WalletButton />
          </div>
          <Link href="/protect" className="btn btn-primary hidden h-[38px] min-h-0 px-4 text-[13px] xl:inline-flex">
            Protect an account
          </Link>
          <MobileNav />
        </div>
      </div>
    </header>
  );
}
