"use client";

/**
 * On a full-platform page, a company on the Recruiter plan alone is told plainly that these records are view and
 * export only, and how to change that. The server refuses the writes either way (convex/lib/builders.ts fullPlan);
 * this only says so before anyone tries.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";

import { api } from "../../../../convex/_generated/api";

/** The pages whose records need a full plan (Launch or higher) to add or change. Recruiter, team, settings and billing are never listed. */
export const FULL_PLAN_PAGES = ["/app/clients", "/app/customers", "/app/records", "/app/schedule", "/app/finance", "/app/services", "/app/migration", "/app/agents/sales", "/app/agents/dispatch", "/app/agents/retention", "/app/agents/customer-care", "/app/agents/quality"] as const;

export function onFullPlanPage(pathname: string): boolean {
  return FULL_PLAN_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));
}

export function PlanScopeNotice({ pathname }: { pathname: string }) {
  const { companyId, role } = useCompany();
  const scope = useQuery(api.billing.planScope, onFullPlanPage(pathname) ? { companyId } : "skip");
  if (!scope?.recruiterOnly) return null;
  return (
    <div role="status" className="border-b border-[#e2d9ff] bg-[#eee8ff] px-4 py-2.5 text-sm text-strong sm:px-6">
      <span className="font-medium">You&apos;re on the Recruiter plan.</span> You can view and export these records; adding or changing them needs {scope.upgradeTo ?? "a full plan"}.{" "}
      {role === "owner" ? (
        <Link href="/app/settings/billing?tab=plan" className="font-medium text-[#5126c7] underline underline-offset-2 hover:text-[#6838ef]">
          {scope.upgradeTo ? `Explore ${scope.upgradeTo}` : "See plans"}
        </Link>
      ) : (
        <span className="text-muted-foreground">Ask the Owner about upgrading.</span>
      )}
    </div>
  );
}
