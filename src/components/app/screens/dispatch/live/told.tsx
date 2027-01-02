"use client";

/**
 * What the client and the crew know about the open visit (convex/lib/notices/visitBlock.ts): the next message, the last one
 * known to have arrived, what is in the way and whose move it is, then each person by name with what became of theirs.
 *
 * Every action is about the row on the screen. A draft is approved by the version that was read, so a newer one is never
 * sent by an old screen, and while one press is going another does nothing (useRun).
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useId, useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { TriangleAlert } from "@/components/icons";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../../../convex/_generated/api";
import type { VisitNotice, VisitNotices } from "../../../../../../convex/lib/notices/visitBlock";
import { escapeForm, useDraft } from "./drafts";
import { timeOf } from "./glance";

type Look = { words: string; variant: NonNullable<BadgeProps["variant"]> };
const STATE: Record<VisitNotice["state"], Look> = {
  awaiting_approval: { words: "Waiting for approval", variant: "warning" },
  pending: { words: "Going out", variant: "outline" },
  sent: { words: "Sent, not confirmed", variant: "info" },
  delivered: { words: "Delivered", variant: "success" },
  unknown: { words: "Not known if it went", variant: "warning" },
  blocked: { words: "Not sent", variant: "warning" },
  failed: { words: "Didn’t arrive", variant: "error" },
  met: { words: "Told another way", variant: "success" },
  superseded: { words: "Replaced", variant: "outline" },
  preview: { words: "Preview only", variant: "outline" },
};
const CREW: Record<NonNullable<VisitNotices["crew"][number]["state"]>, Look> = {
  planned: { words: "Going out", variant: "outline" },
  waiting: { words: "Waiting", variant: "warning" },
  sent: { words: "Sent, not confirmed", variant: "info" },
  delivered: { words: "Delivered", variant: "success" },
  not_sent: { words: "Not sent", variant: "warning" },
  failed: { words: "Didn’t arrive", variant: "error" },
  unknown: { words: "Not known if it went", variant: "warning" },
};
const lookOf = (row: VisitNotice): Look => (row.state === "pending" && row.why ? { words: "Waiting", variant: "warning" } : STATE[row.state]);

/** "2 of 3 cleaners have it": said only from what is known to have arrived. */
export function crewTold(crew: VisitNotices["crew"]): string | null {
  const written = crew.filter((member) => member.state !== null);
  if (crew.length < 2 || !written.length) return null;
  const have = written.filter((member) => member.state === "delivered").length;
  return have === crew.length ? `All ${crew.length} have their latest message` : `${have} of ${crew.length} are known to have their latest message`;
}

function Line({ label, children, warn }: { label: string; children: React.ReactNode; warn?: boolean }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 break-words tabular-nums", warn ? "font-medium text-warning-foreground" : "text-strong")}>{children}</dd>
    </>
  );
}

/** What was tried, and what a person can do about it now. */
function Actions({ row, conversation }: { row: VisitNotice; conversation: VisitNotices["conversation"] }) {
  const { companyId, role } = useCompany();
  const open = useDetail();
  const approve = useMutation(api.notices.approve);
  const mark = useMutation(api.notices.markContacted);
  const retry = useMutation(api.notices.retry);
  const { busy, error, run } = useRun();
  const [telling, setTelling] = useState(false);
  const [note, setNote] = useState("");
  const unsaved = telling && note.trim() !== "";
  useDraft(unsaved);
  const manager = canManage(role);
  if (!row.can.approve && !row.can.tell && !row.can.retry) return null;
  return (
    <div className="grid gap-2">
      {row.draft ? (
        <figure className="grid gap-1">
          <figcaption className="text-xs text-muted-foreground">{row.draft.channel === "sms" ? "The text, as it would go" : "The email, as it would go"}</figcaption>
          <blockquote className="rounded-lg border border-border bg-card px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-line text-strong">
            {row.draft.subject ? <span className="mb-1 block font-semibold">{row.draft.subject}</span> : null}
            {row.draft.body}
          </blockquote>
        </figure>
      ) : null}
      {telling ? (
        <form
          onKeyDown={escapeForm(unsaved, () => setTelling(false))}
          className="grid gap-2 rounded-xl border border-border bg-muted/40 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await mark({ companyId, obligationId: row.id, ...(note.trim() ? { note: note.trim() } : {}) });
              setTelling(false);
              setNote("");
            });
          }}
        >
          <Field label={`How did you tell ${row.name}? (optional)`} hint="Kept with your name and the time. Anything still waiting to go to them about this is dropped.">
            <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder="Called, spoke to them" autoFocus />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="primary" loading={busy}>
              They have been told
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setTelling(false)}>
              Never mind
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {row.can.approve && manager ? (
            <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => approve({ companyId, obligationId: row.id, seen: row.seen }))}>
              Approve and send
            </Button>
          ) : null}
          {row.can.retry ? (
            <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => retry({ companyId, obligationId: row.id }))}>
              Try again
            </Button>
          ) : null}
          {row.can.tell ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setTelling(true)}>
              Mark as told
            </Button>
          ) : null}
          {row.audience === "customer" && conversation ? (
            <Button size="sm" variant="ghost" asChild>
              <Link href={`/app/inbox?c=${conversation}`}>Open the conversation</Link>
            </Button>
          ) : null}
          {row.taskId ? (
            <Button size="sm" variant="ghost" onClick={() => open({ kind: "task", id: row.taskId! })}>
              Open the to-do
            </Button>
          ) : null}
        </div>
      )}
      {row.can.approve && !manager ? <p className="text-xs text-muted-foreground">An Owner or Manager can approve these words. You can call them and mark them as told.</p> : null}
      {row.state === "unknown" ? <p className="text-xs text-muted-foreground">It isn’t sent again while nobody knows, so they don’t get it twice. Check with them, then mark them as told.</p> : null}
      <FormError message={error} />
    </div>
  );
}

const CHANNEL = { sms: "Text", email: "Email" } as const;

function Recipient({ row, now, timezone, conversation, act }: { row: VisitNotice; now: number; timezone: string; conversation: VisitNotices["conversation"]; act: boolean }) {
  const look = lookOf(row);
  return (
    <li className="grid gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0">
          <span className="font-medium text-strong">
            {row.label} · {row.name}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums"> · {timeOf(row.at, now, timezone)}</span>
        </p>
        <Badge variant={look.variant} size="sm">
          {look.words}
        </Badge>
      </div>
      {row.told ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          {row.told.by} told them, {timeOf(row.told.at, now, timezone)}
          {row.told.note ? `: ${row.told.note}` : ""}
        </p>
      ) : row.owner ? (
        <p className="text-xs text-muted-foreground">{row.why ?? `${row.owner} has this.`}</p>
      ) : row.why && row.state !== "awaiting_approval" ? (
        <p className="text-xs text-warning-foreground">{row.why}</p>
      ) : null}
      {row.attempts.length ? (
        <ul className="grid gap-0.5 text-xs text-muted-foreground tabular-nums">
          {row.attempts.map((one, index) => (
            <li key={index}>
              {CHANNEL[one.channel]}, {timeOf(one.at, now, timezone)}: {CREW[one.state].words.toLowerCase()}
              {one.why && one.why !== row.why ? `. ${one.why}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {act ? <Actions row={row} conversation={conversation} /> : null}
    </li>
  );
}

export function ClientKnows({ notices, now, timezone }: { notices: VisitNotices; now: number; timezone: string }) {
  const heading = useId();
  const [all, setAll] = useState(false);
  const { next, lastConfirmed, blocker, responsible, rows, crew } = notices;
  const stuck = blocker ? rows.find((row) => row.id === blocker.id) : undefined;
  const shown = rows.filter((row) => row.id !== stuck?.id);
  const partly = crewTold(crew);
  const total = shown.length + crew.length;
  return (
    <section aria-labelledby={heading} className="grid gap-3 border-b border-line-subtle px-4 py-4">
      <h3 id={heading} className="text-sm font-semibold text-strong">
        What the client knows
      </h3>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        <Line label="Last confirmed">{lastConfirmed ? `${lastConfirmed.label}, ${lastConfirmed.how === "told" ? `told by ${lastConfirmed.by}` : "delivered"} ${timeOf(lastConfirmed.at, now, timezone)}` : "Nothing is known to have reached them"}</Line>
        <Line label="Next message">{next ? `${next.label}, ${next.at > now ? timeOf(next.at, now, timezone) : "on its way or waiting"}${next.owner ? `, by your workflow “${next.owner}”` : ""}` : notices.paused ? "Automatic notices are paused" : "None planned"}</Line>
        {blocker ? (
          <Line label="In the way" warn>
            {blocker.words}
          </Line>
        ) : null}
        {responsible ? <Line label="Whose move">{`${responsible.who}${responsible.dueAt ? `, by ${timeOf(responsible.dueAt, now, timezone)}` : ""}`}</Line> : null}
      </dl>
      {stuck ? (
        <div className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3">
          <p className="flex items-start gap-2 text-sm font-medium text-strong">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
            {stuck.label} · {stuck.name}
          </p>
          <Actions key={stuck.id} row={stuck} conversation={notices.conversation} />
        </div>
      ) : null}
      {total ? (
        <div className="grid gap-2">
          <button type="button" aria-expanded={all} onClick={() => setAll((now) => !now)} className="justify-self-start text-xs font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:min-h-11">
            {all ? "Hide who was told what" : `Who was told what${partly ? `: ${partly.charAt(0).toLowerCase()}${partly.slice(1)}` : ""}`}
          </button>
          {all ? (
            <ul className="grid gap-2">
              {shown.map((row) => (
                <Recipient key={row.id} row={row} now={now} timezone={timezone} conversation={notices.conversation} act />
              ))}
              {crew.map((member) => (
                <li key={member.assignmentId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border bg-background px-3 py-2 text-sm">
                  <p className="min-w-0">
                    <span className="font-medium text-strong">{member.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{member.what ? ` · ${member.what}, ${timeOf(member.at!, now, timezone)}` : " · Not texted about this visit"}</span>
                    {member.why ? <span className="block text-xs text-warning-foreground">{member.why}</span> : null}
                  </p>
                  {member.state ? (
                    <Badge variant={CREW[member.state].variant} size="sm">
                      {CREW[member.state].words}
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
