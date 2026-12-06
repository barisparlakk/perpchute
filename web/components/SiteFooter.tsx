import Link from "next/link";
import { ParachuteMark } from "./ParachuteMark";

export function SiteFooter() {
  return (
    <footer className="border-line mt-24 border-t">
      <div className="text-mute mx-auto grid max-w-6xl gap-6 px-4 py-10 text-sm sm:px-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p className="text-text flex items-center gap-2 font-medium">
            <ParachuteMark className="text-chute h-5 w-5" /> PerpChute
          </p>
          <p className="mt-2 max-w-md">
            Liquidation rescue for Phoenix perps on Solana. Hackathon build: the Guard is not deployed to mainnet, and this site
            never sends a transaction there.
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-1">
          <li>
            <Link href="/replay" className="hover:text-text inline-flex h-11 items-center transition-colors">
              Replay lab
            </Link>
          </li>
          <li>
            <Link href="/shadow" className="hover:text-text inline-flex h-11 items-center transition-colors">
              Shadow mode
            </Link>
          </li>
          <li>
            <Link href="/rescuers" className="hover:text-text inline-flex h-11 items-center transition-colors">
              Run a rescuer
            </Link>
          </li>
        </ul>
      </div>
    </footer>
  );
}
