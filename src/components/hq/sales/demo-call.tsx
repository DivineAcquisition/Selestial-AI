"use client";

/**
 * HQ › Sales › Booked calls › one demo booking: what they told us, the messages planned and sent around the call, what the
 * company's own website says, their replies, and what to write down afterwards (convex/demoFollowUp.ts). Join links and
 * addresses arrive masked. A note goes only as the words shown when someone presses send.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { TEAM_BANDS, TOOL_CHOICES } from "../../../../convex/lib/demo/answers";
import { DEMO_FOCUS, DEMO_FOCUS_WORDS, type DemoFocus } from "../../../../convex/lib/demo/booking";
import { selectClass } from "./shared";

type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.demoFollowUp.detail>>>;
type Chain = NonNullable<Detail["chain"]>;
type Step = Chain["steps"][number];

export const STEP_WORDS: Record<Step["kind"], string> = {
  confirmation: "Confirmation",
  prep: "Prep note",
  reminder_day: "Day-before reminder",
  join: "15-minute reminder",
  rescheduled: "New time",
  canceled: "Cancellation",
  no_show: "Missed-call note",
  recap: "Recap",
  check_in: "Check-in",
  text_confirmation: "Confirmation text",
  text_rescheduled: "New-time text",
  text_canceled: "Cancellation text",
};
const STATE: Record<Step["state"], { label: string; variant: "success" | "info" | "warning" | "outline" | "error" }> = {
  scheduled: { label: "Scheduled", variant: "info" },
  review: { label: "Needs approval", variant: "warning" },
  sending: { label: "Sending", variant: "info" },
  sent: { label: "Sent", variant: "success" },
  delivered: { label: "Delivered", variant: "success" },
  unconfirmed: { label: "Not confirmed", variant: "warning" },
  failed: { label: "Failed", variant: "error" },
  suppressed: { label: "Not allowed", variant: "outline" },
  skipped: { label: "Skipped", variant: "outline" },
  canceled: { label: "Canceled", variant: "outline" },
  dry_run: { label: "Dry run, not sent", variant: "outline" },
};
const CHAIN_STATE: Record<Chain["state"], string> = { upcoming: "Ahead", waiting: "Waiting for the host", canceled: "Canceled", needs_outcome: "Outcome not recorded", attended: "Attended", no_show: "They didn’t come", host_missed: "Selestial missed it", closed: "Closed" };
const SOURCE = { booking: "booking form", page: "prep page", staff: "staff" } as const;
const REPLY = { reply: "Reply", cancel_request: "Asked to cancel", move_request: "Asked for another time", opt_out: "Opted out", unverified: "Sender not confirmed", unresolved: "Not matched" } as const;

export function whenIn(at: number, timeZone: string | null): string {
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, ...(timeZone ? { timeZone, timeZoneName: "short" } : {}) }).format(new Date(at));
  } catch {
    return new Intl.DateTimeFormat("en-US", options).format(new Date(at));
  }
}

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="text-sm font-semibold text-strong">{children}</h3>;

export function DemoCall({ bookingId }: { bookingId: Id<"demoBookings"> }) {
  const data = useQuery(api.demoFollowUp.detail, { bookingId });
  const prepare = useMutation(api.demoFollowUp.preparePersonalNote);
  const { run, busy, error } = useRun();
  if (data === undefined) return <Skeleton className="h-32 rounded-xl" />;
  if (!data) return <p className="text-sm text-muted-foreground">This booking is gone.</p>;
  return (
    <div className="grid gap-6 rounded-xl bg-muted/40 p-4 sm:p-5">
      <Answers key={`${data.bookingId}:${data.answers.focus}:${data.answers.company?.value}`} data={data} />
      {data.chain ? (
        <Followed chain={data.chain} can={data.can} />
      ) : (
        <section className="grid gap-2">
          <Heading>Messages</Heading>
          <p className="text-sm text-muted-foreground">{data.why ?? "No messages for this booking."}</p>
          {data.canPrepare ? (
            <div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => prepare({ bookingId: data.bookingId }))}>
                Prepare personal note
              </Button>
            </div>
          ) : null}
          <FormError message={error} />
        </section>
      )}
    </div>
  );
}

// ── What they told us ────────────────────────────────────────────────────────────────────────────

function Answers({ data }: { data: Detail }) {
  const correct = useMutation(api.demoFollowUp.correctAnswers);
  const { run, busy, error } = useRun();
  const [editing, setEditing] = useState(false);
  const a = data.answers;
  const [company, setCompany] = useState(a.company?.value ?? "");
  const [teamSize, setTeamSize] = useState(a.teamSize?.value ?? "");
  const [tools, setTools] = useState(a.tools?.value ?? "");
  const [focus, setFocus] = useState<DemoFocus | "">(a.focus ?? "");
  const [reason, setReason] = useState("");
  const rows = [
    { label: "Company", value: a.company?.value, source: a.company?.source },
    { label: "Team", value: a.teamSize?.value, source: a.teamSize?.source },
    { label: "Runs the business with", value: a.tools?.value, source: a.tools?.source },
    { label: "Wants help with", value: a.focus ? DEMO_FOCUS_WORDS[a.focus] : a.interest?.value, source: a.focusSource ?? a.interest?.source },
  ];
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading>What they told us</Heading>
        {data.can.edit && !editing ? (
          <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
            Correct an answer
          </Button>
        ) : null}
      </div>
      {editing ? (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await correct({ bookingId: data.bookingId, company: company || undefined, teamSize: teamSize || undefined, tools: tools || undefined, focus: focus || undefined, reason });
              setEditing(false);
            });
          }}
        >
          <Field label="Company">
            <TextInput value={company} maxLength={120} onChange={(e) => setCompany(e.target.value)} />
          </Field>
          <Field label="Team">
            <select className={selectClass} value={teamSize} onChange={(e) => setTeamSize(e.target.value)}>
              <option value="">Not known</option>
              {TEAM_BANDS.map((band) => (
                <option key={band}>{band}</option>
              ))}
            </select>
          </Field>
          <Field label="Runs the business with">
            <TextInput value={tools} maxLength={60} list="demo-tools" onChange={(e) => setTools(e.target.value)} />
          </Field>
          <datalist id="demo-tools">
            {TOOL_CHOICES.map((tool) => (
              <option key={tool} value={tool} />
            ))}
          </datalist>
          <Field label="Wants help with">
            <select className={selectClass} value={focus} onChange={(e) => setFocus(e.target.value as DemoFocus | "")}>
              <option value="">Not known</option>
              {DEMO_FOCUS.map((code) => (
                <option key={code} value={code}>
                  {DEMO_FOCUS_WORDS[code]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="How you know" className="sm:col-span-2" required>
            <TextInput value={reason} maxLength={200} placeholder="They told me by phone" onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button size="sm" type="submit" disabled={busy}>
              Save correction
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>
              Keep as it is
            </Button>
          </div>
          <div className="sm:col-span-2">
            <FormError message={error} />
          </div>
        </form>
      ) : (
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {rows.map((row) => (
            <div key={row.label}>
              <dt className="text-xs text-muted-foreground">{row.label}</dt>
              <dd className="break-words text-strong">
                {row.value ?? <span className="text-muted-foreground">Not answered</span>}
                {row.source ? <span className="block text-xs text-muted-foreground">From the {row.source === "staff" ? "team" : SOURCE[row.source]}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {a.conflicts.length ? <p className="text-sm text-warning-foreground">The booking form gave two different answers. Correct the right one before a note goes.</p> : null}
    </section>
  );
}

// ── The messages ─────────────────────────────────────────────────────────────────────────────────

function Followed({ chain, can }: { chain: Chain; can: Detail["can"] }) {
  const pause = useMutation(api.demoFollowUp.setPaused);
  const release = useMutation(api.demoFollowUp.releaseHold);
  const { run, busy, error } = useRun();
  return (
    <>
      <section className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Heading>Messages</Heading>
          {can.edit ? (
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => pause({ chainId: chain.id, paused: chain.paused === null }))}>
              {chain.paused === null ? "Pause Malik’s notes" : "Let Malik’s notes go again"}
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {CHAIN_STATE[chain.state]}
          {chain.moves ? ` · moved ${chain.moves === 1 ? "once" : `${chain.moves} times`}` : ""} · to {chain.email}
          {chain.test ? " · Selestial’s own test" : ""}
          {chain.priorContact ? " · heard from us before" : ""}
        </p>
        {chain.hold ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-sm text-strong">
            <span className="min-w-0 flex-1">{chain.hold}. Reminders are waiting.</span>
            {can.send ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => release({ chainId: chain.id }))}>
                The time stands
              </Button>
            ) : null}
          </div>
        ) : null}
        {chain.paused ? <p className="text-sm text-warning-foreground">Malik’s notes are paused: {chain.paused}. Appointment emails still go.</p> : null}
        {chain.suppressed.email ? <p className="text-sm text-warning-foreground">{chain.suppressed.email.everything ? "No email can go to this address" : "No more notes to this address"}: {chain.suppressed.email.reason}.</p> : null}
        {!chain.hasLink && chain.state === "upcoming" ? <p className="text-sm text-warning-foreground">This booking has no meeting link. Add it in Cal.com or the 15-minute reminder can’t go.</p> : null}
        <FormError message={error} />
        <ol className="grid gap-2">
          {chain.steps.map((step) => (
            <StepRow key={step.id} step={step} zone={chain.timeZone} can={can} />
          ))}
        </ol>
        <p className="text-xs text-muted-foreground">
          {chain.consent
            ? `Texts: ${chain.consent.standing ? "agreed" : `no longer agreed${chain.consent.revokedWhy ? ` (${chain.consent.revokedWhy.toLowerCase()})` : ""}`} for ${chain.consent.phone}, ${whenIn(chain.consent.at, chain.timeZone)}, on the ${chain.consent.source === "cal_form" ? "booking form" : "confirmation page"}, wording ${chain.consent.wordingVersion}.`
            : "Texts: they haven’t agreed to any, so everything goes by email."}
          {chain.suppressed.sms ? ` This number is blocked: ${chain.suppressed.sms}.` : ""}
        </p>
      </section>
      <Research chain={chain} can={can} />
      <Replies chain={chain} can={can} />
      {chain.state === "attended" ? <Notes key={chain.id} chain={chain} can={can} /> : null}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">History</summary>
        <ul className="mt-2 grid gap-1">
          {chain.history.map((row) => (
            <li key={row.id}>
              <span className="text-muted-foreground">{whenIn(row.at, chain.timeZone)}</span> {row.words}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

function StepRow({ step, zone, can }: { step: Step; zone: string | null; can: Detail["can"] }) {
  const approve = useMutation(api.demoFollowUp.approve);
  const saveDraft = useMutation(api.demoFollowUp.saveDraft);
  const skip = useMutation(api.demoFollowUp.skip);
  const retry = useMutation(api.demoFollowUp.retry);
  const { run, busy, error } = useRun();
  const [words, setWords] = useState<{ subject: string; body: string } | null>(null);
  const open = step.state === "scheduled" || step.state === "review";
  const state = STATE[step.state];
  const shown = words ?? { subject: step.preview?.subject ?? "", body: step.preview?.text ?? "" };
  return (
    <li className="rounded-lg border border-border bg-card">
      <details open={step.state === "review" || undefined}>
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
          <span className="font-medium text-strong">{STEP_WORDS[step.kind]}</span>
          <Badge size="sm" variant={state.variant}>
            {state.label}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {step.sender === "malik" ? "Malik" : "Selestial"} · {step.channel === "sms" ? "text" : "email"} · {whenIn(step.sentAt ?? step.dueAt, zone)}
          </span>
          {step.reason ? <span className="w-full text-xs text-muted-foreground">{step.reason}</span> : null}
        </summary>
        <div className="grid gap-3 border-t border-border px-3 py-3 text-sm">
          {step.next ? <p className="text-strong">Next: {step.next}</p> : null}
          {step.draft ? <p className="text-xs text-muted-foreground">{step.draft.source === "research" ? "Written around a fact from their website" : "Written by staff"}. {step.draft.stands ? (step.draft.approved ? "Approved." : "Not approved: the standard note goes if nobody approves it.") : "Their answers changed since, so it won’t be used."}</p> : null}
          {step.preview?.editable && open && can.send ? (
            <>
              <Field label="Subject">
                <TextInput value={shown.subject} maxLength={150} onChange={(e) => setWords({ ...shown, subject: e.target.value })} />
              </Field>
              <Field label="Message">
                <TextArea rows={10} value={shown.body} maxLength={4000} onChange={(e) => setWords({ ...shown, body: e.target.value })} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => void run(() => approve({ stepId: step.id, ...shown }))}>
                  {step.state === "review" ? "Approve and send" : "Use these words"}
                </Button>
                <Button size="sm" variant="outline" disabled={busy || !words} onClick={() => void run(() => saveDraft({ stepId: step.id, ...shown }))}>
                  Save for later
                </Button>
              </div>
            </>
          ) : step.preview ? (
            <div className="grid gap-1">
              {step.preview.subject ? <p className="font-medium text-strong">{step.preview.subject}</p> : null}
              {step.preview.html ? <iframe title={`${STEP_WORDS[step.kind]} preview`} sandbox="" srcDoc={step.preview.html} className="h-96 w-full rounded-lg border border-border bg-white" /> : <p className="whitespace-pre-wrap text-muted-foreground">{step.preview.text}</p>}
            </div>
          ) : null}
          {step.attempts.map((attempt) => (
            <p key={`${attempt.number}-${attempt.at}`} className="text-xs text-muted-foreground">
              Try {attempt.number}: {attempt.channel === "sms" ? "text" : "email"} to {attempt.to}, {attempt.state}
              {attempt.segments ? `, ${attempt.segments} ${attempt.segments === 1 ? "segment" : "segments"}` : ""}
              {attempt.cost !== null ? `, $${(attempt.cost / 10_000).toFixed(4)}` : ""}, {whenIn(attempt.updatedAt, zone)}
              {attempt.problem ? `. ${attempt.problem}` : ""}
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            {open && can.edit ? (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => skip({ stepId: step.id }))}>
                Skip it
              </Button>
            ) : null}
            {step.state === "failed" && can.send ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => retry({ stepId: step.id }))}>
                Try again
              </Button>
            ) : null}
          </div>
          <FormError message={error} />
        </div>
      </details>
    </li>
  );
}

// ── Their website ────────────────────────────────────────────────────────────────────────────────

function Research({ chain, can }: { chain: Chain; can: Detail["can"] }) {
  const again = useMutation(api.demoResearch.lookAgain);
  const discard = useMutation(api.demoResearch.discard);
  const { run, busy, error } = useRun();
  const [website, setWebsite] = useState("");
  const [location, setLocation] = useState("");
  const card = chain.research[0];
  if (!card && chain.state !== "upcoming") return null;
  return (
    <section className="grid gap-3">
      <Heading>Their website</Heading>
      {card ? (
        <div className="grid gap-2 rounded-lg border border-border bg-card p-3 text-sm">
          {card.observation ? (
            <>
              <p className="font-medium text-strong">{card.observation.sentence}</p>
              <p className="text-muted-foreground">Ask: {card.observation.question}</p>
              {card.unanswered ? <p className="text-muted-foreground">Still to find out: {card.unanswered}</p> : null}
              {card.scenario ? <p className="text-muted-foreground">Show: {card.scenario}</p> : null}
              {card.relevance ? <p className="text-muted-foreground">Why it matters: {card.relevance}</p> : null}
            </>
          ) : (
            <p className="text-muted-foreground">{card.state === "queued" || card.state === "running" ? "Reading it now." : "Nothing used from their website."}</p>
          )}
          {card.fallback ? <p className="text-warning-foreground">{card.fallback}.</p> : null}
          {card.evidence.length ? <p className="text-xs text-muted-foreground">Same business: {card.evidence.join(". ")}.</p> : null}
          {card.facts.map((fact) => (
            <blockquote key={`${fact.kind}-${fact.url}`} className="border-l-2 border-border pl-3 text-xs text-muted-foreground">
              “{fact.excerpt}”{" "}
              <a href={fact.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">
                {fact.url.replace(/^https?:\/\//, "").slice(0, 60)}
              </a>
              , checked {whenIn(fact.checkedAt, chain.timeZone)}
            </blockquote>
          ))}
          {card.candidates.map((candidate) => (
            <div key={candidate.domain} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="min-w-0 flex-1">
                {candidate.domain}: {candidate.why}
              </span>
              {can.edit && chain.state === "upcoming" ? (
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => again({ chainId: chain.id, website: candidate.domain }))}>
                  This is them
                </Button>
              ) : null}
            </div>
          ))}
          {can.edit && card.state !== "discarded" && (card.observation || card.facts.length) ? (
            <div>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => discard({ researchId: card.id }))}>
                Don’t use this
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Not looked up.</p>
      )}
      {can.edit && chain.state === "upcoming" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => again({ chainId: chain.id, website: website || undefined, location: location || undefined }));
          }}
        >
          <Field label="Their website" className="w-56">
            <TextInput value={website} placeholder="example.com" onChange={(e) => setWebsite(e.target.value)} />
          </Field>
          <Field label="Or the city and state they gave" className="w-60">
            <TextInput value={location} placeholder="Columbus, OH" onChange={(e) => setLocation(e.target.value)} />
          </Field>
          <Button size="sm" type="submit" variant="outline" disabled={busy || (!website && !location)}>
            Look it up
          </Button>
        </form>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

// ── What came back ───────────────────────────────────────────────────────────────────────────────

function Replies({ chain, can }: { chain: Chain; can: Detail["can"] }) {
  const handle = useMutation(api.demoFollowUp.handleReply);
  const { run, busy, error } = useRun();
  if (!chain.replies.length) return null;
  return (
    <section className="grid gap-2">
      <Heading>Replies</Heading>
      <ul className="grid gap-2">
        {chain.replies.map((reply) => (
          <li key={reply.id} className="grid gap-1 rounded-lg border border-border bg-card p-3 text-sm">
            <p className="text-xs text-muted-foreground">
              {REPLY[reply.kind]} by {reply.channel === "sms" ? "text" : "email"}, {whenIn(reply.at, chain.timeZone)}
            </p>
            <p className="whitespace-pre-wrap break-words text-strong">{reply.body}</p>
            {!reply.handled && can.edit ? (
              <div>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => handle({ replyId: reply.id }))}>
                  I’ve answered this
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </section>
  );
}

const NOTE_FIELDS = [
  { name: "topic", label: "What you talked about", placeholder: "Hiring cleaners", required: true },
  { name: "process", label: "How they do it today", placeholder: "Applications arrive by text and Maria calls each one", required: true },
  { name: "obstacle", label: "What gets in the way", placeholder: "Nobody knows who can work evenings until the call", required: true },
  { name: "recommendation", label: "What you suggested", placeholder: "Ask about evenings on the application", required: true },
  { name: "nextStep", label: "Agreed next step", placeholder: "Leave empty if there isn’t one", required: false },
  { name: "nextStepUrl", label: "Link for the next step", placeholder: "https://", required: false },
  { name: "sharedItem", label: "Something you sent them", placeholder: "the sample application", required: false },
  { name: "detail", label: "One more detail for the recap", placeholder: "", required: false },
] as const;

function Notes({ chain, can }: { chain: Chain; can: Detail["can"] }) {
  const save = useMutation(api.demoFollowUp.saveNotes);
  const { run, busy, error } = useRun();
  const [notes, setNotes] = useState<Record<(typeof NOTE_FIELDS)[number]["name"], string>>(() => ({ topic: "", process: "", obstacle: "", recommendation: "", nextStep: "", nextStepUrl: "", sharedItem: "", detail: "", ...chain.notes }));
  if (!can.edit) return null;
  return (
    <section className="grid gap-3">
      <Heading>What was agreed on the call</Heading>
      <p className="text-sm text-muted-foreground">The recap is written from these words only, and waits for your approval.</p>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => save({ chainId: chain.id, notes: { ...notes, nextStep: notes.nextStep || undefined, nextStepUrl: notes.nextStepUrl || undefined, sharedItem: notes.sharedItem || undefined, detail: notes.detail || undefined } }));
        }}
      >
        {NOTE_FIELDS.map((field) => (
          <Field key={field.name} label={field.label} required={field.required}>
            <TextInput value={notes[field.name]} placeholder={field.placeholder} onChange={(e) => setNotes({ ...notes, [field.name]: e.target.value })} />
          </Field>
        ))}
        <div className="sm:col-span-2">
          <Button size="sm" type="submit" disabled={busy}>
            Save and write the recap
          </Button>
        </div>
      </form>
      <FormError message={error} />
    </section>
  );
}
