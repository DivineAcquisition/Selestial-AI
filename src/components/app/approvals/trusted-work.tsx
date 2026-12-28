"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";

/**
 * Work people keep approving exactly as proposed (convex/lib/controls/trust.ts). The Owner can let the agent do it
 * without asking; an agent never does that for itself. One "no" and the offer goes away until it is earned again.
 */
export function TrustedWork() {
  const { companyId, role } = useCompany();
  const [asOf] = useState(() => Date.now());
  const rows = useQuery(api.approvals.trusted, canManage(role) ? { companyId, asOf } : "skip");
  const set = useMutation(api.permissions.set);
  const { busy, error, run } = useRun();
  if (!rows || rows.length === 0) return null;
  const owner = role === "owner";
  return (
    <section aria-labelledby="trusted-work" className="mb-6 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 id="trusted-work" className="text-sm font-semibold text-strong">
        Ready to work without asking
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        You keep approving these as written. {owner ? "Let the agent go ahead, and you get one recap a day instead." : "The Owner can let the agent go ahead without asking."}
      </p>
      <FormError message={error} />
      <ul className="mt-3 grid gap-2">
        {rows.map((row) => (
          <li key={row.action} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2.5">
            <span className="min-w-0 flex-1 basis-60">
              <span className="block text-sm font-medium text-strong">
                {row.agentName}: {row.label}
              </span>
              <span className="block text-xs text-muted-foreground">Last {row.approvedInARow} approved with no changes</span>
            </span>
            {owner ? (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => set({ companyId, action: row.action, level: "execute_and_report" }))}>
                Let {row.agentName} do this
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
