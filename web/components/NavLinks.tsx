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

/** Header nav. The current section gets a 2px amber rule under its word. */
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
              className={`relative flex h-11 items-center text-sm transition-colors duration-150 ${
                current ? "text-text" : "text-mute hover:text-text"
              }`}
            >
              {n.label}
              {current && <span aria-hidden className="bg-chute absolute inset-x-0 bottom-0 h-0.5" />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
