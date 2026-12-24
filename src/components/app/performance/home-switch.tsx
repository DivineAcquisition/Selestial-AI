"use client";

/**
 * Home's two views, one click apart: Today (the work in front of the team) and Performance (how the business is
 * doing). Links, not buttons, so each view has an address to share, open in a new tab or come back to.
 */
import Link from "next/link";

import { focusRing, trayGroup, trayItem } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

export const TODAY_HREF = "/app?show=today";
export const PERFORMANCE_HREF = "/app/reports";

export function HomeSwitch({ current, className }: { current: "today" | "performance"; className?: string }) {
  return (
    <nav aria-label="Home view" className={cn("print:hidden", className)}>
      <ul data-tray="lead" className={trayGroup}>
        {(
          [
            ["today", "Today", TODAY_HREF],
            ["performance", "Performance", PERFORMANCE_HREF],
          ] as const
        ).map(([id, label, href]) => (
          <li key={id}>
            <Link href={href} aria-current={current === id ? "page" : undefined} className={cn(trayItem(current === id, "default"), focusRing)}>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
