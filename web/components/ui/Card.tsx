import type { ReactNode } from "react";

/** Glass panel (theme A): translucent white over the navy ground, hairline edge, 18px corners. */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`glass ${className}`}>{children}</div>;
}
