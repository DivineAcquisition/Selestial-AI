"use client";

import { useMutation, useQuery } from "convex/react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";

/**
 * Work the Owner keeps approving as written: one tap lets the agent stop asking (convex/lib/controls/earned.ts).
 * Nothing changes until the Owner chooses, and it can be changed back in Agent controls.
 */
export function EarnedOffers() {
  const { companyId, role } = useCompany();
  const offers = useQuery(api.approvalRules.earned, role === "owner" ? { companyId } : "skip");
  const letAct = useMutation(api.approvalRules.letAct);
  const keepAsking = useMutation(api.approvalRules.keepAsking);
  const { busy, error, run } = useRun();
  if (role !== "owner" || !offers || offers.length === 0) return null;
  return (
    <section id="earned" aria-labelledby="earned-title" className="mb-6 max-w-3xl scroll-mt-24 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 id="earned-title" className="text-base font-semibold text-strong">
        Ready to stop asking you
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">You keep approving these without changes. Unusual prices, opt-outs and send limits still stop for you.</p>
      <FormError message={error} />
      <ul className="mt-3 grid gap-2">
        {offers.map((offer) => (
          <li key={offer.action} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background px-3 py-3">
            <span className="flex min-w-0 flex-1 basis-64 items-center gap-3">
              <AgentAvatar agent={offer.agent} size="sm" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-strong">{offer.label}</span>
                <span className="block text-xs text-muted-foreground">
                  Last {offer.approvals} approved as written. Changes to “{offer.levelWords}”.
                </span>
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(() => keepAsking({ companyId, action: offer.action }))}>
                Keep asking me
              </Button>
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void run(() => letAct({ companyId, action: offer.action }))}>
                Let it act
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
