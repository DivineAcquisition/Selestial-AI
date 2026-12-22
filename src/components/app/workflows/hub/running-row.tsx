"use client";

/**
 * One record inside a workflow Selestial built. What a person can do about it is the agent's own control, checked again
 * by the agent when it is used: take a visit or an application over, hand it back, or cancel a quote reminder.
 */
import { useMutation } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { recordHref } from "@/lib/app/record-link";
import type { Overview } from "@/lib/app/studio/hub";

import { api } from "../../../../../convex/_generated/api";

type Running = Overview["workflows"][number]["running"][number];

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

const WHEN_WORDS: Record<Running["kind"], string> = { cover: "Visit", quote_reminder: "Due", applicant: "Invited", complaint: "Reported", return_offer: "Prepared" };

export function RunningRow({ row, timezone }: { row: Running; timezone: string }) {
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
