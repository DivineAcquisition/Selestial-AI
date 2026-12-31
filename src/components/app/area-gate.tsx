"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { mayChangeWork, mayUse, useCompany } from "@/components/app/company";
import { LANDING_PATH } from "@/lib/app/navigation";
import { areaOfPath, isWorkPath } from "@/lib/app/navigation-helpers";

import { LOOK_ONLY_WORDS, outsideAreaWords } from "../../../convex/lib/areas";

/**
 * A page in an area the Owner hasn't given this person says so, instead of asking for what Convex refuses. On a page of
 * day-to-day work that they may only look at, one line says that before they try to change something.
 */
export function AreaGate({ children }: { children: React.ReactNode }) {
  const company = useCompany();
  const pathname = usePathname() ?? "";
  const area = areaOfPath(pathname);
  if (area && !mayUse(company, area)) {
    return (
      <div className="mx-auto mt-10 max-w-md text-center">
        <h1 className="text-lg font-semibold text-strong">This page isn&rsquo;t part of your work here</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{outsideAreaWords(area)}</p>
        <Link href={LANDING_PATH} className="mt-4 inline-block text-sm font-medium text-brand-300 underline-offset-4 hover:underline">
          Go to Home
        </Link>
      </div>
    );
  }
  return (
    <>
      {isWorkPath(pathname) && !mayChangeWork(company) ? <p className="mb-4 text-xs text-muted-foreground">{LOOK_ONLY_WORDS}</p> : null}
      {children}
    </>
  );
}
