"use client";

/**
 * Recruiter › Staffing requests: what Dispatch asked for when nobody could cover a visit, who is already in the
 * hiring pipeline, what stands between each of them and work, and outreach for a person to approve.
 *
 * Nothing here sends, hires or makes anyone assignable. Choosing applicants puts one email each in the
 * Approvals queue; an applicant reached this way still goes through the same application, decision, offer and
 * onboarding as anyone, and only a person approving readiness lets Dispatch offer them work.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Check, MapPin, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { STAGE_WORDS } from "./shared";

const OUTREACH_WORDS: Record<string, { label: string; variant: "info" | "success" | "outline" | "warning" }> = {
  pending: { label: "Waiting for approval", variant: "info" },
  approved: { label: "Asked", variant: "success" },
  changed: { label: "Asked", variant: "success" },
  skipped: { label: "Skipped", variant: "outline" },
  expired: { label: "Expired, not sent", variant: "warning" },
};

export function StaffingRequestsScreen() {
  const { companyId, timezone, role } = useCompany();
  const now = useNow();
  const router = useRouter();
  const params = useSearchParams();
  const requests = useQuery(api.recruiter.staffingRequests, { companyId });
  const chosen = params.get("task");
  const header = <PageHeader title="Staffing requests" lead="When Dispatch can't cover a visit, it asks Recruiter. See who is already in your hiring pipeline, what each still needs, and ask them about their availability." crumbs={[{ label: "Recruiter", href: "/app/agents/recruiter" }, { label: "Staffing requests" }]} />;
  if (!requests || !now) {
    return (
      <>
        {header}
        <Skeleton className="h-80 rounded-2xl" />
      </>
    );
  }
  const selected = (chosen && requests.find((row) => row.taskId === chosen)?.taskId) ?? requests[0]?.taskId ?? null;
  return (
    <>
      {header}
      {requests.length === 0 ? (
        <Panel>
          <div className="grid justify-items-center gap-1 py-10 text-center">
            <p className="text-sm font-medium text-strong">No staffing requests right now</p>
            <p className="max-w-md text-sm text-muted-foreground">When Dispatch can&apos;t find anyone for a visit, its request shows up here with the applicants who could help.</p>
          </div>
        </Panel>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @4xl/main:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          <Panel title={`Open · ${requests.length}`} flush>
            <ul className="divide-y divide-border">
              {requests.map((row) => {
                const due = until(row.dueAt, now);
                const on = row.taskId === selected;
                return (
                  <li key={row.taskId}>
                    <button
                      type="button"
                      aria-current={on ? "true" : undefined}
                      onClick={() => router.replace(`/app/agents/recruiter/staffing?task=${row.taskId}`)}
                      className={cn("grid w-full gap-0.5 px-4 py-3 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500", on ? "bg-brand-500/10" : "hover:bg-muted/50")}
                    >
                      <span className="flex flex-wrap items-center gap-1.5 font-medium text-strong">
                        {row.title} {row.kind === "urgent_hire" ? <Badge variant="error" size="sm">Urgent</Badge> : <Badge variant="outline" size="sm">Staffing gap</Badge>}
                      </span>
                      <span className={cn("text-xs", due.late ? "font-medium text-destructive-foreground" : "text-muted-foreground")}>
                        Due {whenLabel(row.dueAt, now, timezone)} · {due.text}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
          {selected ? role === "office" ? <Panel><p className="text-sm text-muted-foreground">Owners and Managers answer staffing requests.</p></Panel> : <RequestDetail key={selected} taskId={selected as Id<"tasks">} /> : null}
        </div>
      )}
    </>
  );
}

function RequestDetail({ taskId }: { taskId: Id<"tasks"> }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const request = useQuery(api.recruiter.urgentRequest, { companyId, taskId });
  const prepare = useMutation(api.recruiter.prepareUrgentOutreach);
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState<string[]>([]);
  const [results, setResults] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  if (request === undefined || !now) return <Skeleton className="h-96 rounded-2xl" />;
  const candidates = request.candidates;
  // One request emails a person once (convex/lib/recruiter/urgent.ts), so whoever was asked, or is about to be, can't be picked again.
  const asked = (id: string) => ["pending", "approved", "changed"].includes(request.outreach[id] ?? "");
  const askable = candidates.filter((row) => !asked(row.applicationId));
  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  return (
    <Panel title={request.title}>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {request.kind === "urgent_hire" ? <Badge variant="error" size="sm">Urgent</Badge> : <Badge variant="outline" size="sm">Staffing gap</Badge>}
          <span className="text-muted-foreground">Due {whenLabel(request.dueAt, now, timezone)}</span>
          {request.postalCode ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <MapPin className="size-3.5" aria-hidden /> Visit in {request.postalCode}
            </span>
          ) : null}
        </div>
        {request.what ? <p className="text-sm text-strong">{request.what}</p> : null}
        <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Nobody here can take the visit yet: an applicant still needs a decision, an accepted offer and approved onboarding before Dispatch can offer them work. Asking them only checks whether they&apos;re still interested and when they&apos;re free. A staffing request never opens a role or changes pay.
        </p>

        {candidates.length === 0 ? (
          <div className="grid gap-2 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm">
            <p className="font-medium text-strong">No one in the hiring pipeline yet</p>
            <p className="text-muted-foreground">Open or share a role to start finding people. Dispatch keeps looking among your current team meanwhile.</p>
            <div>
              <Button size="sm" variant="outline" render={<Link href="/app/agents/recruiter/setup" />}>
                Talk to Recruiter about a role
              </Button>
            </div>
          </div>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">In your pipeline · furthest along first</legend>
            <ul className="grid gap-2">
              {candidates.map((row) => {
                const status = request.outreach[row.applicationId];
                const word = status ? OUTREACH_WORDS[status] : null;
                const disabled = asked(row.applicationId);
                const id = `pick-${row.applicationId}`;
                return (
                  <li key={row.applicationId} className={cn("grid gap-1.5 rounded-xl border px-3 py-2.5 text-sm", picked.includes(row.applicationId) ? "border-brand-500/50 bg-brand-500/5" : "border-border")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input id={id} type="checkbox" className="size-4 accent-[var(--brand)]" disabled={disabled} checked={picked.includes(row.applicationId)} onChange={() => toggle(row.applicationId)} />
                      <label htmlFor={id} className="min-w-0 flex-1 basis-48 font-medium text-strong">
                        {row.name} <span className="font-normal text-muted-foreground">· {row.role} · {STAGE_WORDS[row.stage]}</span>
                      </label>
                      {row.coversArea === true ? <Badge variant="success" size="sm">Works in {request.postalCode}</Badge> : row.coversArea === false ? <Badge variant="outline" size="sm">Not in {request.postalCode}</Badge> : null}
                      {word ? <Badge variant={word.variant} size="sm">{word.label}</Badge> : null}
                    </div>
                    {row.qualificationGaps.length || row.readinessGaps.length ? (
                      <ul className="grid gap-0.5 pl-6 text-xs text-muted-foreground">
                        {[...row.qualificationGaps, ...row.readinessGaps].map((gap) => (
                          <li key={gap} className="flex items-start gap-1.5">
                            <TriangleAlert className="mt-0.5 size-3 shrink-0 text-warning-foreground" aria-hidden /> {gap}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <Link href={`/app/agents/recruiter/applicants?open=${row.applicationId}`} className="pl-6 text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
                      Open their application
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Button
                size="sm"
                variant="primary"
                disabled={picked.length === 0}
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    const answer = await prepare({ companyId, taskId, applicationIds: picked as Id<"applications">[] });
                    setResults(answer.map((row) => ({ name: candidates.find((c) => c.applicationId === row.applicationId)?.name ?? "An applicant", ok: row.ok, detail: row.detail })));
                    setPicked([]);
                  })
                }
              >
                Ask {picked.length || ""} about availability
              </Button>
              {askable.length > 1 && picked.length < askable.length ? (
                <Button size="sm" variant="ghost" onClick={() => setPicked(askable.map((row) => row.applicationId))}>
                  Choose everyone
                </Button>
              ) : null}
              <span className="text-xs text-muted-foreground">Each email waits in Approvals. Nothing is sent until someone approves it.</span>
            </div>
          </fieldset>
        )}
        {results ? (
          <div role="status" className="grid gap-1 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
            {results.map((row) => (
              <p key={row.name + row.detail} className={cn("flex items-start gap-1.5", row.ok ? "text-strong" : "text-destructive-foreground")}>
                {row.ok ? <Check className="mt-0.5 size-3.5 shrink-0 text-success-foreground" aria-hidden /> : <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
                <span>
                  {row.name}: {row.detail}
                </span>
              </p>
            ))}
            <Link href="/app/approvals" className="text-xs font-medium text-brand-300 underline-offset-2 hover:underline">
              Review in Approvals
            </Link>
          </div>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}
