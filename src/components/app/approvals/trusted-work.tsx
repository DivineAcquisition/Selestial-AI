"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { Line } from "@/components/app/agreements/look";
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
    <section aria-labelledby="trusted-work" className="mb-6">
      <h2 id="trusted-work" className="text-base font-semibold text-strong">
        Ready to work without asking
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {owner ? "Let the agent go ahead, and you get one recap a day instead." : "The Owner can let the agent go ahead without asking."}
      </p>
      <FormError message={error} />
      <ul className="mt-3 grid gap-2">
        {rows.map((row) => (
          <li key={row.action}>
            <Line title={`${row.agentName}: ${row.label}`} detail={`Last ${row.approvedInARow} approved with no changes`}>
              {owner ? (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => set({ companyId, action: row.action, level: "execute_and_report" }))}>
                  Let {row.agentName} do this
                </Button>
              ) : null}
            </Line>
          </li>
        ))}
      </ul>
    </section>
  );
}
