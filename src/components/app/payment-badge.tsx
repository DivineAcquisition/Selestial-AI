"use client";

/**
 * One badge for a visit's payment, the same words on every staff screen (convex/lib/finance/holdRules.ts badgeOf). It has no
 * amount and no card in it. It is read live, so it can't go on saying "protected" after the hold ended, and while it is being
 * read it says nothing rather than the last thing it knew.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo } from "react";

import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export type VisitPayment = NonNullable<FunctionReturnType<typeof api.visitPayment.forJob>>;
const TONE: Record<VisitPayment["tone"], StatusTone> = { muted: "neutral", info: "info", warning: "attention", danger: "failed", success: "done", progress: "working" };

export function StatusBadge({ label, tone, title }: { label: string; tone: VisitPayment["tone"]; title?: string }) {
  return <StatusPill tone={TONE[tone]} label={label} title={title} />;
}

/** The payments of the visits on a screen that have a hold, by visit. */
export function usePayments(jobIds: readonly string[]): ReadonlyMap<string, VisitPayment> {
  const { companyId } = useCompany();
  // By what is in the list, not by the list: screens make a new one on every draw.
  const key = [...new Set(jobIds)].sort().slice(0, 200).join(" ");
  const ids = useMemo(() => (key ? key.split(" ") : []) as Id<"jobs">[], [key]);
  const rows = useQuery(api.visitPayment.forJobs, ids.length ? { companyId, jobIds: ids } : "skip");
  return useMemo(() => new Map((rows ?? []).map((row) => [row.jobId as string, row.payment])), [rows]);
}

/** On one visit's record: the badge, what happens next, and whether the Owner still has to decide. */
export function VisitPaymentNote({ jobId }: { jobId: string }) {
  const { companyId } = useCompany();
  const payment = useQuery(api.visitPayment.forJob, { companyId, jobId: jobId as Id<"jobs"> });
  if (!payment) return null;
  return (
    <section aria-label="Payment" className="mx-5 my-3 grid gap-1 rounded-xl border border-border px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">Payment</span>
        <StatusBadge label={payment.label} tone={payment.tone} />
      </div>
      <p className="text-muted-foreground">{payment.next}</p>
      {payment.needsDecision ? <p className="font-medium text-strong">The Owner decides whether this visit goes ahead. The crew stays on it until then.</p> : null}
      {payment.goAhead ? <p className="text-muted-foreground">It goes ahead without a hold: {payment.goAhead.reason}</p> : null}
    </section>
  );
}
