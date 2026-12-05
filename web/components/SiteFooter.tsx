import { ParachuteMark } from "./ParachuteMark";

export function SiteFooter() {
  return (
    <footer className="border-line/60 mt-24 border-t">
      <div className="text-mute mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-center gap-2">
          <ParachuteMark className="h-4 w-4" /> PerpChute · liquidation rescue for Phoenix perps
        </span>
        <span>Hackathon build. Not deployed to mainnet; the public site is read-only.</span>
      </div>
    </footer>
  );
}
