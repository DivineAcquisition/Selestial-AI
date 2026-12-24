"use client";

/**
 * One record inside a workflow Selestial built. What a person can do about it is the agent's own control, checked again
 * by the agent when it is used: take a visit or an application over, hand it back, change the words of one waiting
 * reminder, skip it, or cancel a quote reminder.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useId, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { recordHref } from "@/lib/app/record-link";
import type { Overview } from "@/lib/app/studio/hub";

import { api } from "../../../../../convex/_generated/api";

type Running = Overview["workflows"][number]["running"][number];

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

const WHEN_WORDS: Record<Running["kind"], string> = { cover: "Visit", quote_reminder: "Due", applicant: "Invited", complaint: "Reported", return_offer: "Prepared" };

/**
 * The words of one waiting reminder, for a person to change before it goes. Saving sends nothing: the reminder still
 * goes at its time, under the Owner's permission, and the agent checks the words again first.
 */
function ReminderWords({ subject, body, hint, onSave, onReset, onClose }: { subject: string; body: string; hint: string; onSave: (subject: string, body: string) => Promise<unknown>; onReset?: () => Promise<unknown>; onClose: () => void }) {
  const id = useId();
  const [draft, setDraft] = useState({ subject, body });
  const saving = useRun();
  const save = async () => {
    const done = await saving.run(async () => {
      await onSave(draft.subject, draft.body);
      return true;
    });
    if (done) onClose();
  };
  const reset = async () => {
    if (!onReset) return;
    const done = await saving.run(async () => {
      await onReset();
      return true;
    });
    if (done) onClose();
  };
  return (
    <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 sm:col-span-2" role="group" aria-label="Change this reminder's words">
      <Label htmlFor={`${id}-subject`}>Subject</Label>
      <Input id={`${id}-subject`} value={draft.subject} maxLength={200} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} />
      <Label htmlFor={`${id}-body`}>Message</Label>
      <Textarea id={`${id}-body`} value={draft.body} rows={5} maxLength={3000} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
      <p className="text-xs text-muted-foreground">{hint}</p>
      <FormError message={saving.error} />
      <div className="flex flex-wrap gap-2">
        <Button size="xs" loading={saving.busy} disabled={!draft.subject.trim() || !draft.body.trim()} onClick={() => void save()}>
          Save these words
        </Button>
        {onReset ? (
          <Button size="xs" variant="outline" disabled={saving.busy} onClick={() => void reset()}>
            Use the workflow&apos;s words
          </Button>
        ) : null}
        <Button size="xs" variant="ghost" disabled={saving.busy} onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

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
  const editQuoteWords = useMutation(api.salesFollowUps.editWording);
  const skipQuoteReminder = useMutation(api.salesFollowUps.skip);
  const editApplicantWords = useMutation(api.recruiterFindings.saveDraft);
  const skipApplicantReminder = useMutation(api.applications.skipReminder);
  const [editing, setEditing] = useState(false);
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
            <>
              {row.reminder ? (
                <Button size="xs" variant="outline" disabled={acting.busy} aria-expanded={editing} onClick={() => setEditing(!editing)}>
                  Edit reminder {row.reminder.attempt}
                </Button>
              ) : null}
              {row.reminder?.canSkip ? (
                <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => skipApplicantReminder({ companyId, applicationId: row.id, attempt: row.reminder!.attempt }))}>
                  Skip reminder {row.reminder.attempt}
                </Button>
              ) : null}
              <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => takeApplication({ companyId, applicationId: row.id }))}>
                Take over
              </Button>
            </>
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
          <>
            {!row.withPerson ? (
              <Button size="xs" variant="outline" disabled={acting.busy} aria-expanded={editing} onClick={() => setEditing(!editing)}>
                Edit the message
              </Button>
            ) : null}
            {row.canSkip ? (
              <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => skipQuoteReminder({ companyId, followUpId: row.id }))}>
                Skip this reminder
              </Button>
            ) : null}
            <Button size="xs" variant="outline" loading={acting.busy} onClick={() => act(() => cancelReminder({ companyId, followUpId: row.id }))}>
              Cancel this reminder
            </Button>
          </>
        )}
      </div>
      {editing && row.kind === "quote_reminder" ? (
        <ReminderWords
          subject={row.wording.subject}
          body={row.wording.body}
          hint="Only this reminder changes. Keep {link}; use {first_name}, {service}, {price}, {valid_until} and {company} and Sales fills them in from the quote. Nothing goes now: it is sent at its time, as your follow-up permission says."
          onSave={(subject, body) => editQuoteWords({ companyId, followUpId: row.id, subject, body })}
          onReset={row.wording.edited ? () => editQuoteWords({ companyId, followUpId: row.id, body: null }) : undefined}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {editing && row.kind === "applicant" && row.reminder ? (
        // One editor per reminder: when this one goes or is skipped, its unsaved words must not land on the next.
        <ReminderWords
          key={row.reminder.findingId}
          subject={row.reminder.subject}
          body={row.reminder.body}
          hint="Only this reminder changes. {link} is where their own application link goes. Nothing goes now: it is sent at its time, as your reminder setting says."
          onSave={(subject, body) => editApplicantWords({ companyId, findingId: row.reminder!.findingId, subject, body })}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </li>
  );
}
