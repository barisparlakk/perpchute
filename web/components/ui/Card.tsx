import type { ReactNode } from "react";

/** Instrument panel: one step lighter than the ground, hairline edge, machined corners. */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`border-line bg-panel rounded-lg border ${className}`}>{children}</div>;
}
