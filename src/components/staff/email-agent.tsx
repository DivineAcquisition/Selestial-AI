"use client";

/**
 * The email support agent on one request, for Selestial's support staff (docs/support/00-architecture.md, "Email support
 * agent"): what it checked and when, what the customer was really sent, how that went, what happens next and who has it. A
 * draft, a cancelled reply and a refused one are never shown as something the customer received. Every button is checked
 * again on the server (convex/supportEmailAgent.ts) and goes in the request's history.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Clock, Sparkles } from "@/components/icons";
import { Detail, ago, formatWhen } from "@/components/staff/ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

export type Automation = NonNullable<FunctionReturnType<typeof api.supportDesk.request>["automation"]>;
type Row = NonNullable<FunctionReturnType<typeof api.supportDesk.queue>[number]["automation"]>;
type Turn = Automation["turns"][number];

const PHASE: Record<Automation["phase"], string> = { investigating: "Checking the account", replying: "Reply on its way", waiting_user: "Waiting on the customer", waiting_provider: "Waiting on a provider", staff: "With staff", paused: "Paused", closed: "Finished" };
const DELIVERY: Record<NonNullable<Automation["delivery"]>, string> = { queued: "Queued, not sent yet", sent: "Sent; not confirmed as delivered", delivered: "Delivered", failed: "Not delivered", cancelled: "Cancelled before it was sent", unconfirmed: "Not known whether it was sent" };
const NEXT: Record<NonNullable<Automation["next"]>["kind"], string> = { run: "Checks the account", reminder: "Sends a check-in", give_up: "Passes it to staff if there's no reply", outbox: "Checks the email went", review: "Looked at again" };
const KIND: Record<Turn["kind"], string> = { answer: "Answer", reminder: "Check-in", confirm: "Asked if it's solved", handoff: "Passed to a person" };
const STATE: Partial<Record<Turn["state"], string>> = { running: "Being written", proposed: "Draft, not sent", stale: "Not used", cancelled: "Not sent", discarded: "Draft discarded", used: "Draft sent by staff", failed: "Refused or failed" };

/** Where a draft has got to. Never a word about sending: nothing goes unless staff send it. */
function draftWords(automation: Automation): string {
  if (automation.draft) return "Draft ready, not sent";
  return automation.phase === "investigating" ? "Preparing a draft" : "With staff";
}

/** The few words beside a request in the queue. */
export function automationWords(row: Row): string {
  if (row.deliveryFailed) return "AI email didn't arrive";
  if (row.overdue) return "overdue";
  if (row.mode === "draft") return row.phase === "staff" || row.phase === "paused" ? "with staff" : "AI draft";
  return row.phase === "staff" || row.phase === "paused" ? "passed to staff" : `AI: ${PHASE[row.phase].toLowerCase()}`;
}

export function EmailAgentPanel({ requestId, automation, assignee, resolved, now }: { requestId: Id<"supportRequests">; automation: Automation; assignee: string | null; resolved: boolean; now: number }) {
  const takeOver = useMutation(api.supportEmailAgent.takeOver);
  const pause = useMutation(api.supportEmailAgent.pause);
  const resume = useMutation(api.supportEmailAgent.resume);
  const { busy, error, run } = useRun();
  const drafting = automation.mode === "draft";
  return (
    <Panel title={drafting ? "AI drafts for staff" : "Email answered by AI"} action={<span className="text-xs text-muted-foreground">{automation.overdue ? "Overdue" : drafting ? draftWords(automation) : PHASE[automation.phase]}</span>}>
      <div className="grid gap-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <Detail label="Who has it">{automation.active && !drafting ? "AI" : (assignee ?? "Staff, nobody assigned")}</Detail>
          {automation.reason ? <Detail label="Why it's with staff">{automation.reason}</Detail> : null}
          {drafting ? null : <Detail label="Last automatic email">{automation.delivery ? DELIVERY[automation.delivery] : "None yet"}</Detail>}
          {automation.next && !resolved ? (
            <Detail label="Next">
              {NEXT[automation.next.kind]}, {formatWhen(automation.next.at)}
            </Detail>
          ) : null}
          {drafting ? null : (
            <Detail label="Check-ins">
              {automation.reminders} of {automation.maxReminders} sent{automation.checkInsOff ? ". The customer turned them off." : ""}
            </Detail>
          )}
        </dl>

        {automation.draft ? <Draft key={automation.draft.id} requestId={requestId} draft={automation.draft} /> : null}

        {resolved || drafting ? null : (
          <div className="flex flex-wrap gap-2">
            {automation.active ? (
              <>
                <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => takeOver({ requestId }))}>
                  Take over
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => pause({ requestId }))}>
                  Pause automation
                </Button>
              </>
            ) : automation.canResume ? (
              <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => resume({ requestId }))}>
                Resume automation
              </Button>
            ) : null}
          </div>
        )}
        <FormError message={error} />

        <ol className="grid gap-3" aria-label="What the AI did, newest first">
          {automation.turns.map((turn) => (
            <TurnRow key={turn.id} turn={turn} now={now} />
          ))}
        </ol>
      </div>
    </Panel>
  );
}

function TurnRow({ turn, now }: { turn: Turn; now: number }) {
  const how = turn.sent ? (turn.delivery ? DELIVERY[turn.delivery] : "Sent") : (STATE[turn.state] ?? (turn.delivery ? DELIVERY[turn.delivery] : null));
  return (
    <li className="grid gap-1.5 rounded-xl border border-border bg-muted/30 p-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <Sparkles className="size-3.5 text-brand-300" aria-hidden />
        <span className="font-medium text-strong">{KIND[turn.kind]}</span>
        {how ? <span>{how}</span> : null}
        <span title={formatWhen(turn.at)}>{ago(turn.at, now)}</span>
      </p>
      {turn.decision ? <p className="break-words whitespace-pre-wrap text-strong">{turn.decision}</p> : null}
      {turn.evidence.length ? (
        <details className="group">
          <summary className="cursor-pointer text-xs font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">What it checked ({turn.evidence.length})</summary>
          <ul className="mt-1.5 grid gap-1.5 text-xs">
            {turn.evidence.map((item, at) => (
              <li key={at} className="grid gap-0.5">
                <span className="text-strong">
                  <span className="font-medium">{item.label}:</span> {item.say}
                </span>
                <span className="text-muted-foreground">
                  <Clock className="mr-1 inline size-3 align-[-2px]" aria-hidden />
                  {item.checkedAt ? `Confirmed ${formatWhen(item.checkedAt)}${item.stale ? ", older than usual" : ""}` : "No confirmation time recorded"}
                  {item.unknown ? ` · Not known: ${item.unknown}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {turn.sent ? (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">What the customer was sent</summary>
          <p className="mt-1.5 rounded-lg border border-border bg-card p-2.5 break-words whitespace-pre-wrap text-strong">{turn.sent}</p>
        </details>
      ) : null}
    </li>
  );
}

/** A proposed reply. It goes only as the staff member's own, in the words in the box when they press Send. */
function Draft({ requestId, draft }: { requestId: Id<"supportRequests">; draft: NonNullable<Automation["draft"]> }) {
  const send = useMutation(api.supportEmailAgent.useDraft);
  const discard = useMutation(api.supportEmailAgent.discardDraft);
  // Signed by the person who sends it, so the AI's own sign-off isn't in the box.
  const [body, setBody] = useState(() => draft.text.replace(/\n\nSelestial AI Support$/, ""));
  const [asks, setAsks] = useState(draft.asks);
  const { busy, error, run } = useRun();
  return (
    <form
      className="grid gap-2 rounded-xl border border-brand-500/30 bg-brand-500/[0.04] p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => send({ requestId, turnId: draft.id, body: body.trim(), asksForInfo: asks }));
      }}
    >
      <Field label="Draft reply, written by AI" hint="The customer can't see this. Check it against the facts below and change anything. It goes as your own reply, with your first name.">
        <TextArea value={body} onChange={(event) => setBody(event.target.value)} rows={8} maxLength={6000} />
      </Field>
      <label className="flex items-center gap-2 text-sm text-strong">
        <Checkbox checked={asks} onCheckedChange={setAsks} />
        We need something from them (status becomes &ldquo;Waiting on you&rdquo;)
      </label>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!body.trim()}>
          Send as my reply
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => discard({ requestId, turnId: draft.id }))}>
          Discard draft
        </Button>
      </div>
    </form>
  );
}
