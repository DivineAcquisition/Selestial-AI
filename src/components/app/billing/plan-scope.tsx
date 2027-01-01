"use client";

/**
 * On a full-platform page, a company on the Recruiter plan alone is told plainly that these records are view and
 * export only, and how to change that. The server refuses the writes either way (convex/lib/builders.ts fullPlan);
 * this only says so before anyone tries.
 */
import Link from "next/link";

import { AURA_BUTTON, AuraStrip } from "@/components/app/billing/paywall-art";
import { useCompany } from "@/components/app/company";
import { useFrameRead } from "@/lib/app/frame-read";

import { api } from "../../../../convex/_generated/api";

/** The pages whose records need a full plan (Launch or higher) to add or change. Recruiter, team, settings and billing are never listed. */
export const FULL_PLAN_PAGES = [
  "/app/clients",
  "/app/customers",
  "/app/records",
  "/app/schedule",
  "/app/finance",
  "/app/services",
  "/app/migration",
  "/app/agents/sales",
  "/app/agents/dispatch",
  "/app/agents/retention",
  "/app/agents/customer-care",
  "/app/agents/quality",
] as const;

export function onFullPlanPage(pathname: string): boolean {
  return FULL_PLAN_PAGES.some(
    (page) => pathname === page || pathname.startsWith(`${page}/`),
  );
}

export function PlanScopeNotice({ pathname }: { pathname: string }) {
  const { companyId, role } = useCompany();
  const scope = useFrameRead(
    api.billing.planScope,
    onFullPlanPage(pathname) ? { companyId } : "skip",
  );
  if (!scope?.recruiterOnly) return null;
  return (
    <div className="px-4 pt-3 sm:px-6">
      <AuraStrip role="status" className="py-3 pr-12 pl-4 sm:pl-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">You&apos;re on the Recruiter plan.</span>{" "}
            <span className="text-white/75">
              You can view and export these records; adding or changing them needs {scope.upgradeTo ?? "a full plan"}.
              {role === "owner" ? "" : " Ask the Owner about upgrading."}
            </span>
          </p>
          {role === "owner" ? (
            <Link href="/app/settings/billing?tab=plan" className={AURA_BUTTON}>
              {scope.upgradeTo ? `Explore ${scope.upgradeTo}` : "See plans"}
            </Link>
          ) : null}
        </div>
      </AuraStrip>
    </div>
  );
}
