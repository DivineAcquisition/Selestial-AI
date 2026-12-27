"use client";

/**
 * What agents noticed in the Jobber records. Each card says what was seen, why it matters, the records it
 * rests on, what Jobber can't tell us, the agent whose work it is, and the next step. A finding never sends
 * anything by itself. Where an action fits (a quote follow-up, a change to a visit), the card offers to
 * prepare it when Agent permissions allow it, or says why not; what is prepared is listed under Actions.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { ArrowRight, CheckCircle2, CircleHelp, Eye, Info, Sparkles, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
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

type Offers = { available: boolean; why: string | null };
type FindingAction = { kind: "quote_follow_up" | "assign_visit" | "reschedule_visit"; recordId: string; preparedId: string | null; preparedStatus: string | null } | null;

const PREPARE_WORDS: Record<string, string> = { quote_follow_up: "Prepare a follow-up", assign_visit: "Assign in Jobber", reschedule_visit: "Set a time in Jobber" };
const OFFER_WORDS: Record<string, string> = { quote_follow_up: "A follow-up", assign_visit: "Assigning it in Jobber", reschedule_visit: "Scheduling it in Jobber" };

/** What a finding can lead to: prepare it, or why it can't be prepared now, or where the prepared one is. */
function ActionLine({ action, offers, canPrepare, findingKey, onError }: { action: FindingAction; offers: Record<string, Offers> | undefined; canPrepare: boolean; findingKey: string; onError: (words: string | null) => void }) {
  const { companyId } = useCompany();
  const prepare = useMutation(api.jobberActions.prepare);
  const team = useQuery(api.jobberReview.review, action?.kind === "assign_visit" && offers?.assign_visit?.available ? { companyId } : "skip");
  const [userId, setUserId] = useState("");
  const [when, setWhen] = useState({ start: "", end: "" });
  if (!action || !offers) return null;
  if (action.preparedId)
    return (
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Sparkles className="size-3.5 text-brand-500 dark:text-brand-300" aria-hidden />
        Prepared. <Link href="/app/settings/jobber?tab=actions" className="font-medium text-brand-500 dark:text-brand-300 hover:underline">See it under Actions</Link>
      </p>
    );
  const offer = offers[action.kind];
  if (!offer?.available || !canPrepare)
    return <p className="mt-3 text-xs text-muted-foreground">{OFFER_WORDS[action.kind]}: {offer?.available ? "an Owner or Manager can prepare it." : offer?.why}</p>;
  const go = (extra: Record<string, unknown> = {}) => {
    onError(null);
    void prepare({ companyId, recordId: action.recordId as Id<"jobberRecords">, kind: action.kind, findingKey, ...extra }).catch((caught: unknown) => onError(messageOf(caught)));
  };
  if (action.kind === "assign_visit") {
    const linked = (team?.team ?? []).filter((m) => m.linked);
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted-foreground" htmlFor={`assign-${findingKey}`}>Team member</label>
        <Select id={`assign-${findingKey}`} density="compact" className="min-w-40" value={userId} onValueChange={(next) => setUserId(next ?? "")} options={linked.map((m) => ({ value: m.jobberId, label: m.name }))} />
        <Button size="xs" variant="outline" disabled={!userId} onClick={() => go({ userIds: [userId] })}>{PREPARE_WORDS.assign_visit}</Button>
      </div>
    );
  }
  if (action.kind === "reschedule_visit")
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <label>From <input type="datetime-local" value={when.start} onChange={(e) => setWhen({ ...when, start: e.target.value })} className="h-8 rounded-lg border border-field bg-(--field-bg) px-2 text-base sm:text-sm text-strong placeholder:text-placeholder" /></label>
        <label>to <input type="datetime-local" value={when.end} onChange={(e) => setWhen({ ...when, end: e.target.value })} className="h-8 rounded-lg border border-field bg-(--field-bg) px-2 text-base sm:text-sm text-strong placeholder:text-placeholder" /></label>
        <Button size="xs" variant="outline" disabled={!when.start || !when.end} onClick={() => go({ startAt: new Date(when.start).getTime(), endAt: new Date(when.end).getTime() })}>{PREPARE_WORDS.reschedule_visit}</Button>
      </div>
    );
  return (
    <div className="mt-3">
      <Button size="xs" variant="outline" onClick={() => go()}>
        <Sparkles className="size-3.5" aria-hidden />
        {PREPARE_WORDS.quote_follow_up}
      </Button>
      <span className="ml-2 text-xs text-muted-foreground">Selestial writes it; Agent permissions decide whether it waits for approval.</span>
    </div>
  );
}

const FILTERS = ["all", "sales", "dispatch", "retention", "care", "you"] as const;
type Filter = (typeof FILTERS)[number];

export function FindingsPanel() {
  const { companyId } = useCompany();
  const data = useQuery(api.jobberFindings.list, { companyId });
  const dismiss = useMutation(api.jobberFindings.dismiss);
  const actions = useQuery(api.jobberActions.list, { companyId });
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);

  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  const shown = data.findings.filter((f) => filter === "all" || (filter === "you" ? f.agent === null : f.agent === filter));
  const count = (id: Filter) => (id === "all" ? data.findings.length : id === "you" ? data.findings.filter((f) => f.agent === null).length : (data.byAgent as Record<string, number>)[id] ?? 0);

  return (
    <div className="grid gap-4">
      <p className="flex items-start gap-2 rounded-xl border border-border bg-[#f8f9fc] p-3 text-xs text-muted-foreground dark:bg-muted/30">
        <Info className="mt-0.5 size-3.5 shrink-0 text-brand-500 dark:text-brand-300" aria-hidden />
        Agents point things out from your Jobber records. A finding never contacts anyone by itself: anything an agent prepares is listed under Actions, within your Agent permissions. Jobber doesn&rsquo;t share its messages with Selestial, so each card says what it can&rsquo;t know.
      </p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show findings for">
        {FILTERS.filter((id) => id === "all" || id === "you" || data.agents.includes(id as never)).map((id) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={cn("rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", filter === id ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-card text-strong hover:bg-muted")}>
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
                {finding.agent ? <AgentAvatar agent={AGENT[finding.agent].avatar} size="sm" /> : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground"><CircleHelp className="size-4" aria-hidden /></span>}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-muted-foreground">
                    {finding.agent ? AGENT[finding.agent].name : "For you"} · {NEEDS[finding.needs]}
                  </p>
                  <h3 className="mt-0.5 font-medium text-strong">{finding.headline}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{finding.why}</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-xs font-semibold text-brand-300">What the records show</p>
                      <ul className="mt-1 grid gap-0.5 text-sm text-strong">
                        {finding.evidence.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground">What isn&rsquo;t known</p>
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
                  <ActionLine action={finding.action} offers={actions?.offers} canPrepare={actions?.canPrepare ?? false} findingKey={`${finding.kind}:${finding.records[0]?.jobberId ?? ""}`} onError={setError} />
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {finding.next.href ? (
                      <Link href={finding.next.href} className="inline-flex h-8 items-center gap-1.5 ui-btn-primary rounded-lg bg-brand-500 px-3 text-xs font-semibold text-white shadow-[var(--primary-shadow,0_1px_2px_rgba(33,26,53,0.12))] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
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
