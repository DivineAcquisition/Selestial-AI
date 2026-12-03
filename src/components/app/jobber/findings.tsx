"use client";

/**
 * What agents noticed in the Jobber records. Each card says what was seen, why it matters, the records it
 * rests on, what Jobber can't tell us, the agent whose work it is, and the next step. Nothing here sends
 * anything: the next step is a person's.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { ArrowRight, CheckCircle2, CircleHelp, Eye, Info, X } from "@/components/icons";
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

const NEEDS: Record<string, string> = {
  nothing: "Nothing needed",
  decision: "Needs your decision",
  information: "Needs more information",
  permission: "Needs your permission",
};

const FILTERS = ["all", "sales", "dispatch", "retention", "care", "you"] as const;
type Filter = (typeof FILTERS)[number];

export function FindingsPanel() {
  const { companyId } = useCompany();
  const data = useQuery(api.jobberFindings.list, { companyId });
  const dismiss = useMutation(api.jobberFindings.dismiss);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);

  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  const shown = data.findings.filter((f) => filter === "all" || (filter === "you" ? f.agent === null : f.agent === filter));
  const count = (id: Filter) => (id === "all" ? data.findings.length : id === "you" ? data.findings.filter((f) => f.agent === null).length : (data.byAgent as Record<string, number>)[id] ?? 0);

  return (
    <div className="grid gap-4">
      <p className="flex items-start gap-2 rounded-xl border border-border bg-[#f8f9fc] p-3 text-xs text-muted-foreground dark:bg-muted/30">
        <Info className="mt-0.5 size-3.5 shrink-0 text-brand-500" aria-hidden />
        Agents point things out from your Jobber records. They haven&rsquo;t contacted anyone. Jobber doesn&rsquo;t share its messages with Selestial, so each card says what it can&rsquo;t know.
      </p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show findings for">
        {FILTERS.filter((id) => id === "all" || id === "you" || data.agents.includes(id as never)).map((id) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", filter === id ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-card text-strong hover:bg-muted")}>
            {id === "all" ? "Everything" : id === "you" ? "For you" : AGENT[id].name} <span className="tabular-nums opacity-80">{count(id)}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <CheckCircle2 className="mx-auto size-6 text-success" aria-hidden />
          <p className="mt-2 font-medium text-strong">Nothing needs you here right now</p>
          <p className="mt-1 text-sm text-muted-foreground">{data.resolvedRecently ? `${data.resolvedRecently} settled in the last week as Jobber changed.` : "New findings appear as your Jobber records change."}</p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {shown.map((finding) => (
            <li key={finding.id} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
              <div className="flex items-start gap-3">
                {finding.agent ? <AgentAvatar agent={AGENT[finding.agent].avatar} size="sm" /> : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#eee8ff] text-[#5126c7]"><CircleHelp className="size-4" aria-hidden /></span>}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    {finding.agent ? AGENT[finding.agent].name : "For you"} · {NEEDS[finding.needs]}
                  </p>
                  <h3 className="mt-0.5 font-medium text-strong">{finding.headline}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{finding.why}</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5126c7]">What the records show</p>
                      <ul className="mt-1 grid gap-0.5 text-sm text-strong">
                        {finding.evidence.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">What isn&rsquo;t known</p>
                      <ul className="mt-1 grid gap-0.5 text-sm text-muted-foreground">
                        {finding.missing.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  {finding.records.length ? (
                    <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Eye className="size-3.5" aria-hidden />
                      From Jobber:
                      {finding.records.map((r) => (
                        <span key={r.jobberId} className="rounded-md bg-muted px-1.5 py-0.5 text-strong">
                          {r.label}
                        </span>
                      ))}
                    </p>
                  ) : null}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {finding.next.href ? (
                      <Link href={finding.next.href} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-500 px-3 text-xs font-semibold text-white shadow-sm hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                        {finding.next.words}
                        <ArrowRight className="size-3.5" aria-hidden />
                      </Link>
                    ) : (
                      <span className="text-sm font-medium text-strong">Next: {finding.next.words}</span>
                    )}
                    {data.canDismiss ? (
                      <Button variant="ghost" size="xs" onClick={() => void dismiss({ companyId, findingId: finding.id as Id<"jobberFindings"> }).catch((caught: unknown) => setError(messageOf(caught)))}>
                        <X className="size-3.5" aria-hidden />
                        Not needed
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            </li>
          ))}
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
