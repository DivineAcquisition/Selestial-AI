"use client";

/**
 * All workflows (docs/workflows/10-all-workflows.md): every workflow in one place, where each stands, and the work
 * running under a published revision, record by record. Each workflow is still built in its agent's Playbook; this
 * page finds it and links there. What a person can do about one record is the agent's own control, checked again by
 * the agent when it is used: take a visit or an application over, hand it back, or cancel a quote reminder.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";

import { mayDo, useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { recordHref } from "@/lib/app/record-link";

import { api } from "../../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

type Overview = FunctionReturnType<typeof api.workflowsActivity.overview>;
type Workflow = Overview["workflows"][number];
type Running = Workflow["running"][number];

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

/** Where a workflow stands, in a word or two. */
function stateOf(row: Workflow): { words: string; variant: "success" | "warning" | "outline" | "info" } {
  if (row.liveRevision === 0) return row.draftVersion ? { words: "Draft", variant: "info" } : { words: "Follows the Playbook", variant: "outline" };
  if (row.paused) return { words: `Paused · revision ${row.liveRevision}`, variant: "warning" };
  return { words: `Revision ${row.liveRevision} running`, variant: "success" };
}

const WHEN_WORDS: Record<Running["kind"], string> = { cover: "Visit", quote_reminder: "Due", applicant: "Invited", complaint: "Reported", return_offer: "Prepared" };

function RunningRow({ row, timezone }: { row: Running; timezone: string }) {
  const { companyId } = useCompany();
  const takeVisit = useMutation(api.dispatch.takeOver);
  const giveVisit = useMutation(api.dispatch.handBack);
  const takeApplication = useMutation(api.applications.takeOver);
  const giveApplication = useMutation(api.applications.handBack);
  const cancelReminder = useMutation(api.salesFollowUps.cancel);
  const takeRequest = useMutation(api.clientCare.takeOver);
  const giveRequest = useMutation(api.clientCare.handBack);
  const takeCase = useMutation(api.retentionAgent.takeOver);
  const giveCase = useMutation(api.retentionAgent.handBack);
  const acting = useRun();
  const href = row.kind === "cover" ? recordHref("job", row.id) : row.kind === "quote_reminder" ? recordHref("opportunity", row.record) : row.kind === "complaint" ? recordHref("careRequest", row.id) : row.kind === "return_offer" ? `/app/agents/retention/re-engagement?case=${encodeURIComponent(row.id)}` : recordHref("applicant", row.id);
  const act = (work: () => Promise<unknown>) => void acting.run(work);
  return (
    <li className="grid gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="grid min-w-0 gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <Link href={href} className="font-medium break-words text-strong underline-offset-2 hover:underline">
            {row.who}
          </Link>
          <span className="text-xs text-muted-foreground">
            {WHEN_WORDS[row.kind]} {when(row.when, timezone)} · revision {row.revision}
          </span>
          {row.withPerson ? <Badge variant="warning">With you</Badge> : null}
        </span>
        <span className="text-muted-foreground">{row.next}</span>
        <FormError message={acting.error} />
      </div>
      <div className="flex flex-wrap gap-2">
        {row.kind === "cover" ? (
          row.withPerson ? (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => giveVisit({ companyId, jobId: row.id }))}>
              Hand back to Dispatch
            </Button>
          ) : (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => takeVisit({ companyId, jobId: row.id }))}>
              Take over
            </Button>
          )
        ) : row.kind === "applicant" ? (
          row.withPerson ? (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => giveApplication({ companyId, applicationId: row.id }))}>
              Hand back to Recruiter
            </Button>
          ) : (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => takeApplication({ companyId, applicationId: row.id }))}>
              Take over
            </Button>
          )
        ) : row.kind === "complaint" ? (
          row.withPerson ? (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => giveRequest({ companyId, requestId: row.id }))}>
              Hand back to Care
            </Button>
          ) : (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => takeRequest({ companyId, requestId: row.id }))}>
              Take over
            </Button>
          )
        ) : row.kind === "return_offer" ? (
          row.withPerson ? (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => giveCase({ companyId, caseId: row.id }))}>
              Hand back to Retention
            </Button>
          ) : (
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => takeCase({ companyId, caseId: row.id }))}>
              Take over
            </Button>
          )
        ) : (
          <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => cancelReminder({ companyId, followUpId: row.id }))}>
            Cancel this reminder
          </Button>
        )}
      </div>
    </li>
  );
}

function WorkflowCard({ row, timezone }: { row: Workflow; timezone: string }) {
  const state = stateOf(row);
  return (
    <section aria-labelledby={`wf-${row.name}`} className="grid gap-3 rounded-2xl border border-border bg-muted/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-0.5">
          <h2 id={`wf-${row.name}`} className="flex flex-wrap items-center gap-2 font-medium text-strong">
            {row.title} <Badge variant={state.variant}>{state.words}</Badge>
          </h2>
          <p className="text-xs text-muted-foreground">
            {row.agent} · {row.reaches}
          </p>
        </div>
        <Link href={row.href} className="shrink-0 text-sm font-medium text-brand-600 underline-offset-2 hover:underline">
          Open in {row.agent}’s Playbook
        </Link>
      </div>
      {row.liveRevision > 0 || row.inFlight.count > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">{row.inFlight.words}</p>
          {row.running.length ? (
            <ul aria-label={`Running under “${row.title}”`} className="grid gap-2">
              {row.running.map((one) => (
                <RunningRow key={one.id} row={one} timezone={timezone} />
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing is published, so {row.agent} follows its Playbook.{row.draftVersion ? ` Draft version ${row.draftVersion} is waiting to be tested and published.` : ""}</p>
      )}
    </section>
  );
}

export function AllWorkflows() {
  const company = useCompany();
  const { companyId, timezone } = company;
  const allowed = mayDo(company, "view");
  const data = useQuery(api.workflowsActivity.overview, allowed ? { companyId } : "skip");
  if (!allowed) return <p className="p-6 text-sm text-muted-foreground">You don’t have access to Workflows. Ask the Owner if you need it.</p>;
  return (
    <main className="mx-auto grid w-full max-w-4xl gap-4 px-4 py-6 sm:px-6">
      <div className="grid gap-1">
        <h1 className="font-heading text-2xl tracking-tight text-strong">Workflows</h1>
        <p className="text-sm text-muted-foreground">Every workflow, where it stands, and the work running under it. Each one is built in its agent’s Playbook.</p>
      </div>
      {data === undefined ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          {!data.enabled ? <p className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">Workflows aren’t switched on for this company yet. Drafts and Test runs work; Selestial switches publishing on when the rollout starts.</p> : null}
          {data.workflows.map((row) => (
            <WorkflowCard key={row.name} row={row} timezone={timezone} />
          ))}
          {data.playbookOnly.length ? (
            <section aria-labelledby="playbook-only" className="grid gap-2">
              <h2 id="playbook-only" className="font-medium text-strong">
                Follow their Playbook
              </h2>
              <ul className="grid gap-2">
                {data.playbookOnly.map((row) => (
                  <li key={row.agent} className="grid gap-0.5 rounded-xl border border-border bg-card px-4 py-3 text-sm">
                    <Link href={row.href} className="font-medium text-strong underline-offset-2 hover:underline">
                      {row.name}
                    </Link>
                    <span className="text-muted-foreground">{row.words}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}
