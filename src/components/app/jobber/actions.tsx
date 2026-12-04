"use client";

/**
 * What agents prepared from the Jobber records (docs/integrations/jobber/phase-4.md). Each card says what will
 * change, on which platform, whether a client is contacted, and where it stands. "Done" is shown only once
 * Jobber confirmed the change, or the provider accepted the message. Approving here is the same decision as in
 * the approvals queue, with every check run again.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { ArrowRight, Check, CheckCircle2, CircleHelp, Info, Loader2, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentId } from "@/lib/app/navigation";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const AGENT: Record<string, { avatar: AgentId; name: string }> = {
  sales: { avatar: "sales", name: "Sales" },
  dispatch: { avatar: "dispatch", name: "Dispatch" },
  retention: { avatar: "retention", name: "Retention" },
  care: { avatar: "customer-care", name: "Care" },
};

export const ACTION_WORDS: Record<string, { title: string; offer: string }> = {
  quote_follow_up: { title: "Follow up on a quote", offer: "Follow up on open quotes, by Selestial text or email" },
  assign_visit: { title: "Assign a visit in Jobber", offer: "Assign team members to visits in Jobber" },
  reschedule_visit: { title: "Move a visit in Jobber", offer: "Move visits to a new time in Jobber" },
};

const STATE: Record<string, { label: string; tone: string; icon: typeof Check }> = {
  waiting: { label: "Waiting for approval", tone: "bg-[#eee8ff] text-[#5126c7]", icon: CircleHelp },
  working: { label: "In progress", tone: "bg-[#eee8ff] text-[#5126c7]", icon: Loader2 },
  done: { label: "Done", tone: "bg-success/10 text-success", icon: CheckCircle2 },
  failed: { label: "Didn’t happen", tone: "bg-destructive/10 text-destructive-foreground", icon: TriangleAlert },
  cancelled: { label: "Stopped", tone: "bg-muted text-muted-foreground", icon: X },
  unknown: { label: "Being checked", tone: "bg-warning/10 text-warning-foreground", icon: TriangleAlert },
};

export function ActionsPanel() {
  const { companyId } = useCompany();
  const data = useQuery(api.jobberActions.list, { companyId });
  const decide = useMutation(api.approvals.decide);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!data) return <Skeleton className="h-64 rounded-2xl" />;

  const act = async (approvalId: string, decision: "approved" | "skipped") => {
    setBusy(approvalId);
    setError(null);
    try {
      const result = await decide({ companyId, approvalId: approvalId as Id<"approvals">, decision });
      if (result.carriedOut && !result.carriedOut.ok) setError(result.carriedOut.detail);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-4">
      <section aria-labelledby="jobber-allowed" className="rounded-2xl border border-border bg-[#f8f9fc] p-4 dark:bg-muted/30">
        <h3 id="jobber-allowed" className="text-sm font-medium text-strong">What agents may do with Jobber</h3>
        <ul className="mt-2 grid gap-1.5 text-sm">
          {Object.entries(data.offers).map(([kind, offer]) => (
            <li key={kind} className="flex flex-wrap items-baseline gap-x-2">
              <span className={cn("inline-flex items-center gap-1 font-medium", offer.available ? "text-strong" : "text-muted-foreground")}>
                {offer.available ? <Check className="size-3.5 text-success" aria-hidden /> : <X className="size-3.5" aria-hidden />}
                {ACTION_WORDS[kind].offer}
              </span>
              <span className="text-xs text-muted-foreground">{offer.available ? "On" : offer.why}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 text-brand-500" aria-hidden />
          <span>
            Each one is off until you turn it on in{" "}
            <Link href="/app/settings/agents" className="font-medium text-brand-500 underline-offset-2 hover:underline">
              Agent permissions
            </Link>
            . Messages go from Selestial&rsquo;s texting or email, never from Jobber. Invoices and payments are never changed.
          </span>
        </p>
      </section>

      {data.actions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <p className="font-medium text-strong">Nothing prepared yet</p>
          <p className="mt-1 text-sm text-muted-foreground">When an agent prepares something from your Jobber records, it appears here with exactly what it would do.</p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {data.actions.map((a) => {
            const state = STATE[a.status.state];
            const Icon = state.icon;
            return (
              <li key={a.id} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <AgentAvatar agent={AGENT[a.agent].avatar} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        {AGENT[a.agent].name} · {a.preparedBy === "agent" ? "Prepared by the agent" : "Asked for by your team"}
                      </p>
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", state.tone)}>
                        <Icon className={cn("size-3", a.status.state === "working" && "animate-spin")} aria-hidden />
                        {state.label}
                      </span>
                    </div>
                    <h3 className="mt-0.5 font-medium text-strong">
                      {ACTION_WORDS[a.kind].title}: {a.record}
                      {a.customer ? <span className="text-muted-foreground"> · {a.customer}</span> : null}
                    </h3>
                    <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-wider text-[#5126c7]">What will change</dt>
                        <dd className="mt-1 grid gap-1 text-strong">
                          {a.change.map((line) => (
                            <p key={line} className="whitespace-pre-line">
                              {line}
                            </p>
                          ))}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Where</dt>
                        <dd className="mt-1 text-strong">{a.platform}</dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Client contacted</dt>
                        <dd className="mt-1 text-strong">{a.contactsCustomer ? `Yes, by ${a.platform === "Selestial email" ? "email" : "text"}` : "No"}</dd>
                      </div>
                    </dl>
                    <p className="mt-3 text-sm text-muted-foreground">{a.status.words}</p>
                    {a.approvalId && data.canPrepare ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" disabled={busy !== null} onClick={() => void act(a.approvalId!, "approved")}>
                          {busy === a.approvalId ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
                          Approve
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(a.approvalId!, "skipped")}>
                          Skip
                        </Button>
                        <Link href="/app/approvals" className="inline-flex h-8 items-center gap-1 px-2 text-xs font-medium text-brand-500 hover:underline">
                          In approvals <ArrowRight className="size-3" aria-hidden />
                        </Link>
                      </div>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}
