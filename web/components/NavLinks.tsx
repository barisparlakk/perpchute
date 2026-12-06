"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/protect", label: "Protect" },
  { href: "/shadow", label: "Shadow" },
  { href: "/replay", label: "Replay lab" },
  { href: "/rescuers", label: "Rescuers" },
];

/** Header nav: soft pills; the current section is lifted with a frosted fill and an amber dot. */
export function NavLinks({ className = "" }: { className?: string }) {
  const path = usePathname();
  return (
    <ul className={className}>
      {NAV.map((n) => {
        const current = path === n.href || path.startsWith(`${n.href}/`);
        return (
          <li key={n.href}>
            <Link
              href={n.href}
              aria-current={current ? "page" : undefined}
              className={`flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors duration-150 ${
                current ? "text-text bg-white/[0.08]" : "text-mute hover:text-text hover:bg-white/[0.04]"
              }`}
            >
              {current && <span aria-hidden className="bg-chute h-1.5 w-1.5 rounded-full" />}
              {n.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
