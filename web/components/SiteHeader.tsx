import Link from "next/link";
import { NavLinks } from "./NavLinks";
import { NetworkSwitch } from "./NetworkSwitch";
import { ParachuteMark } from "./ParachuteMark";
import { WalletButton } from "./WalletButton";

export function SiteHeader() {
  return (
    <header className="border-line bg-ink sticky top-0 z-20 border-b">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-8 px-4 sm:px-6">
        <Link href="/" className="text-text flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <ParachuteMark className="text-chute h-6 w-6" />
          PerpChute
        </Link>
        <nav aria-label="Main" className="hidden md:block">
          <NavLinks className="flex gap-6" />
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <NetworkSwitch />
          <WalletButton />
        </div>
      </div>
      <nav aria-label="Main" className="border-line border-t md:hidden">
        <NavLinks className="flex gap-5 overflow-x-auto px-4 whitespace-nowrap" />
      </nav>
    </header>
  );
}
