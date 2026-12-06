"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { NavLinks } from "./NavLinks";

/** Phone navigation: one menu button in the header pill instead of a second sticky row. */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="mobile-nav"
        aria-label={open ? "Close menu" : "Open menu"}
        onClick={() => setOpen((o) => !o)}
        className="text-text flex h-[38px] w-[38px] items-center justify-center rounded-full border border-white/10 bg-white/[0.06]"
      >
        <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          {open ? <path d="M4 4l8 8M12 4l-8 8" /> : <path d="M2.5 5.5h11M2.5 10.5h11" />}
        </svg>
      </button>
      {open && (
        <nav
          id="mobile-nav"
          aria-label="Main"
          className="bg-panel absolute inset-x-3 top-[4.5rem] rounded-3xl border border-white/[0.08] p-2 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.8)] backdrop-blur-xl"
        >
          <NavLinks className="flex flex-col gap-0.5 [&_a]:h-11" />
        </nav>
      )}
    </div>
  );
}
