"use client";

/**
 * Cleaners' own navigation: one row under the single "Cleaners" heading, the same on every Cleaners page. Team
 * Pay lives in Finance; its link is shown only to the Owner, the one role that may open it.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { useInSight } from "@/components/app/records/in-sight";
import { VIEW_TRAY, viewPill } from "@/components/app/glass";
import { Wallet } from "@/components/icons";
import { CLEANERS_PATH } from "@/lib/app/cleaners";
import { FINANCE_PATH } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

export const CLEANERS_NAV = [
  { id: "directory", label: "Directory", href: CLEANERS_PATH },
  { id: "onboarding", label: "Onboarding", href: `${CLEANERS_PATH}/onboarding` },
  { id: "crews", label: "Crews", href: `${CLEANERS_PATH}/crews` },
  { id: "subcontractors", label: "Subcontractors", href: `${CLEANERS_PATH}/subcontractors` },
] as const;

export type CleanersNavId = (typeof CLEANERS_NAV)[number]["id"];

/** Which entry an address belongs to. A profile and the import belong to the directory. */
export function navIdFor(pathname: string): CleanersNavId {
  const rest = pathname.startsWith(CLEANERS_PATH) ? pathname.slice(CLEANERS_PATH.length) : "";
  if (rest.startsWith("/onboarding")) return "onboarding";
  if (rest.startsWith("/crews")) return "crews";
  if (rest.startsWith("/subcontractors")) return "subcontractors";
  return "directory";
}

export function CleanersNav({ className }: { className?: string }) {
  const pathname = usePathname() ?? CLEANERS_PATH;
  const { role } = useCompany();
  const current = navIdFor(pathname);
  const strip = useInSight<HTMLDivElement>(current);
  return (
    <nav aria-label="Cleaners" className={cn("mb-5", className)}>
      <div ref={strip} className={VIEW_TRAY}>
      {CLEANERS_NAV.map((item) => {
        const on = item.id === current;
        return (
          <Link
            key={item.id}
            href={item.href}
            aria-current={on ? "page" : undefined}
            className={viewPill(on)}
          >
            {item.label}
          </Link>
        );
      })}
      {role === "owner" ? (
        <Link href={`${FINANCE_PATH}?tab=team-pay`} className={cn(viewPill(false), "gap-1.5")}>
          <Wallet className="size-4" aria-hidden />
          Team Pay
          <span className="sr-only">(in Finance)</span>
        </Link>
      ) : null}
      </div>
    </nav>
  );
}
