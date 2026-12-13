"use client";

/**
 * Selestial Workflows › "Follow up a sent quote" (docs/workflows/04-quote-follow-up.md), in the Sales Playbook. What
 * is live, a draft and what it changes on the map, the Test run with every step and the reminder a customer would
 * read, the Owner's review and publish, the revisions and the latest reminders that ran under a published revision.
 * Everything here reads and writes through convex/workflowsSales.ts; the screen decides nothing the backend does not
 * check again.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { ChangeReview, StatusPill, WorkflowView, type StatusTone } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { MessageDesigner, MessageInspector, type MessageFacts } from "@/components/app/workflows/message-designer";
import { RevisionList, RunResults, RunningControls, type Outcomes } from "@/components/app/workflows/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { quoteFlow } from "@/lib/app/quote-flow";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { QUOTE_RULE_LIMITS, stepsProblem, type QuoteStep, type WaitUnit } from "../../../../../convex/lib/sales/quoteSteps";
import type { ServiceKind } from "../../../../../convex/lib/sales/serviceKinds";
import { cleanDesign, designProblem, QUOTE_REMINDER_SPEC, sameDesign, STANDARD, type MessageDesign } from "../../../../../convex/lib/workflows/messageDesign";
import { KIND_WORDS, QUOTE_FIELD_STEPS, quoteChanges, stepsSummary, type QuoteFollowUpSettings } from "../../../../../convex/lib/workflows/quoteWords";

type Data = FunctionReturnType<typeof api.workflowsSales.quoteFollowUp>;
type TestResult = FunctionReturnType<typeof api.workflowsSales.testRun>;

const KINDS: ServiceKind[] = ["residential", "short_term_rental", "commercial"];
const ORDINAL = ["First", "Second", "Third", "Fourth"];
const UNITS: { value: WaitUnit; label: string }[] = [
  { value: "business_days", label: "business days" },
  { value: "days", label: "days" },
  { value: "hours", label: "hours" },
];

type Form = { kinds: ServiceKind[]; steps: { wait: string; unit: WaitUnit }[]; message: MessageDesign };

const toForm = (settings: QuoteFollowUpSettings): Form => ({ kinds: [...settings.kinds], steps: settings.steps.map((step) => ({ wait: String(step.wait), unit: step.unit })), message: cleanDesign(settings.message ?? STANDARD) });

/** The settings the form describes, or what is wrong with it, in the words a person reads. */
export function readQuoteForm(form: Form): { settings: QuoteFollowUpSettings | null; problems: string[]; wording: string | null } {
  const problems: string[] = [];
  const kinds = KINDS.filter((kind) => form.kinds.includes(kind));
  if (kinds.length === 0) problems.push("Choose at least one kind of work.");
  const steps: QuoteStep[] = form.steps.map((step) => ({ wait: step.wait.trim() === "" ? Number.NaN : Number(step.wait), unit: step.unit }));
  const problem = stepsProblem(steps);
  if (problem) problems.push(problem);
  // No reminders, no wording to check: what was written is kept for when a reminder is added back.
  const wording = steps.length ? designProblem(cleanDesign(form.message), QUOTE_REMINDER_SPEC) : null;
  if (wording) problems.push(wording);
  return problems.length ? { settings: null, problems, wording } : { settings: { kinds, steps, message: cleanDesign(form.message) }, problems, wording: null };
}

const same = (a: QuoteFollowUpSettings, b: QuoteFollowUpSettings) => JSON.stringify([[...a.kinds].sort(), a.steps]) === JSON.stringify([[...b.kinds].sort(), b.steps]) && sameDesign(a.message, b.message);

const PERMISSION: Record<string, string> = {
  execute: "Goes by itself: Follow up is on in Permissions.",
  execute_and_report: "Goes by itself, and you’re told: Follow up is on in Permissions.",
  propose: "Waits for your approval: Follow up is set to Ask first. You see the exact words first.",
  off: "Comes to you to send yourself: Follow up is Off in Permissions.",
};

/** What the workflow always does, whatever the owner sets. */
const ALWAYS = [
  "Stops the moment the customer replies, accepts, books, declines or opts out, or a person takes over.",
  "Never reminds about a quote that was revised, withdrawn or has expired.",
  "Follows up on the channel the customer used, never by text and email for the same quote.",
  "Holds reminders during your quiet hours, and sends each reminder once even if its wake-up repeats.",
  "After the last reminder, it comes to you. Sales never starts the sequence over by itself.",
];

const OUTCOME: Outcomes = {
  stopped: { label: "Stopped", tone: "done" },
  with_person: { label: "Comes to you", tone: "attention" },
  approval: { label: "Waits for approval", tone: "attention" },
};

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  scheduled: { label: "Planned", tone: "working" },
  sent: { label: "Sent", tone: "done" },
  stopped: { label: "Stopped", tone: "neutral" },
  skipped: { label: "Not sent", tone: "neutral" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  failed: { label: "Failed", tone: "failed" },
};

export function QuoteWorkflow() {
  const { companyId } = useCompany();
  const data = useQuery(api.workflowsSales.quoteFollowUp, { companyId });
  const [published, setPublished] = useState<number | null>(null);
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  return <Workflow key={`${data.draft?.version ?? "live"}-${data.live.fingerprint}`} data={data} published={data.draft ? null : published} onPublished={setPublished} />;
}

/**
 * The reminder as one real customer with an open quote would read it, under the wording being edited: their name,
 * service, price and date, the link as "secure link", and what their record is missing. Nothing is sent, saved or charged.
 */
function RecordPreview({ options, message }: { options: Data["previewable"]; message: MessageDesign | null }) {
  const { companyId } = useCompany();
  const [chosen, setChosen] = useState<string>("");
  const preview = useQuery(api.workflowsSales.reminderPreview, chosen && message ? { companyId, opportunityId: chosen as Id<"salesOpportunities">, message } : "skip");
  return (
    <div className="grid gap-2 rounded-xl border border-dashed border-border p-3">
      <Field label="Preview with a real customer" hint="Uses their open quote to show the words. Nothing is sent.">
        <Select value={chosen || null} onValueChange={(next) => setChosen(next ?? "")} options={options.map((row) => ({ value: row.id as string, label: row.label }))} placeholder="Choose a customer…" />
      </Field>
      {!message && chosen ? <p className="text-xs text-muted-foreground">Fix the wording above to preview it.</p> : null}
      {preview ? (
        <figure className="grid gap-1.5 text-sm">
          {preview.to ? <figcaption className="text-xs text-muted-foreground">To {preview.to}, by {preview.channel === "email" ? "email" : "text"}</figcaption> : null}
          {preview.subject ? <p className="font-semibold text-strong">{preview.subject}</p> : null}
          {preview.body ? <p className="whitespace-pre-line text-strong">{preview.body}</p> : null}
          {preview.note ? <p className="text-xs text-muted-foreground">{preview.note}</p> : null}
          {preview.missing.length ? (
            <ul className="grid gap-0.5 text-xs text-warning-foreground">
              {preview.missing.map((row) => (
                <li key={row.token}>
                  Their record has no {row.label.toLowerCase()}: {row.used ? `“${row.used}” is used instead` : "that part is left out"}.
                </li>
              ))}
            </ul>
          ) : null}
        </figure>
      ) : null}
    </div>
  );
}

function Workflow({ data, published, onPublished }: { data: Data; published: number | null; onPublished: (revision: number | null) => void }) {
  const { companyId, timezone } = useCompany();
  const saveDraft = useMutation(api.workflowsSales.saveDraft);
  const discardDraft = useMutation(api.workflowsSales.discardDraft);
  const keepDraftOnLive = useMutation(api.workflowsSales.keepDraftOnLive);
  const restoreRevision = useMutation(api.workflowsSales.restoreRevision);
  const testRun = useMutation(api.workflowsSales.testRun);
  const publish = useMutation(api.workflowsSales.publish);
  const pauseWorkflow = useMutation(api.workflowsSales.pause);
  const resumeWorkflow = useMutation(api.workflowsSales.resume);
  const removeWorkflow = useMutation(api.workflowsSales.remove);
  const editing = useRun();
  const testing = useRun();
  const publishing = useRun();
  const running = useRun();
  const now = useNow();

  const base = data.draft?.settings ?? data.live.settings;
  const [form, setForm] = useState<Form>(() => toForm(base));
  const [result, setResult] = useState<(TestResult & { draftVersion: number | null }) | null>(null);
  const [note, setNote] = useState("");
  const read = readQuoteForm(form);
  const shown = read.settings ?? base;
  const dirty = read.settings === null || !same(read.settings, base);
  const leave = useUnsavedWarning(data.canEdit && dirty, undefined, "the quote follow-up draft");
  const changes = quoteChanges(data.live.settings, shown);
  const flow = quoteFlow({ settings: shown, level: data.level, allKinds: shown.kinds.length === KINDS.length });
  const changed = [...new Set(changes.flatMap((change) => QUOTE_FIELD_STEPS[change.field]))];
  const draftVersion = data.draft?.version ?? null;
  const freshRun = result && result.draftVersion === draftVersion ? result : null;
  const stored = data.lastRun && (data.draft ? data.lastRun.matchesDraft : data.lastRun.matchesLive && data.lastRun.draftVersion === null) ? data.lastRun : null;
  const testedOk = data.draft !== null && ((freshRun?.passed ?? false) || (stored?.passed ?? false));
  const setStep = (index: number, patch: Partial<Form["steps"][number]>) => setForm((current) => ({ ...current, steps: current.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)) }));
  const ai = data.message.ai;
  const usesAi = form.message.mode === "personalize" || form.message.mode === "instructions";
  const facts: MessageFacts = {
    channel: "either",
    sender: `Sales, as ${data.message.company}’s assistant`,
    replyTo: "This conversation in Sales",
    recipient: "The customer the quote went to, on the channel they used: by text, or by email. Never both for the same quote.",
    purpose: "Checks in on a quote they haven’t answered, with their own private quote link.",
    timing: stepsSummary(shown.steps),
    window: "Outside your quiet hours (Messaging). A reminder due in them waits for them to end.",
    permission: PERMISSION[data.level] ?? PERMISSION.off,
    replies: "Ends the reminders. Sales answers it as a conversation, or brings it to you.",
    stops: ["They reply, accept, book or decline", "They opt out", "A person takes over", "The quote is revised, withdrawn or expires", "The last reminder has gone"],
    cost: `One text or email each time, at your messaging rates${usesAi ? `, plus ${ai.credits ?? 1} AI credit each time AI’s words are used` : ""}. The Test run costs nothing.`,
  };
  const inspector = <MessageInspector facts={facts} spec={QUOTE_REMINDER_SPEC} design={form.message} company={data.message.company} />;

  const blockers = [
    ...(data.enabled ? [] : ["Workflows aren’t switched on for your company yet. Selestial switches them on when your rollout starts; until then you can draft and test."]),
    ...(dirty ? ["Save your edits first. What you publish is the saved draft."] : []),
    ...(data.draft?.stale ? ["What is live changed since this draft started. Keep your draft on top of it first."] : []),
    ...(!dirty && data.draft && !testedOk ? [(freshRun ?? stored) ? "The test of this draft didn’t pass. Fix what it found and test again." : "Run the test on this draft first."] : []),
    ...(data.draft && data.draft.changes.length === 0 ? ["This draft is the same as what is live, so there is nothing to publish."] : []),
  ];
  const typical = (freshRun?.runs ?? stored?.cases ?? []).find((run) => run.scenario === "dana_no_reply");
  const approvals = data.level === "propose" ? ["Each reminder still waits for your approval, because Follow up is set to Ask first."] : [];

  return (
    <div className="grid gap-5">
      {leave}
      <Panel
        title="Follow up a sent quote"
        action={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant={data.enabled ? "success" : "outline"} size="sm">
              {data.paused ? `Paused · revision ${data.paused.revision}` : data.enabled ? (data.live.revision > 0 ? `Live · revision ${data.live.revision}` : "Live · your Playbook timing") : "Not switched on yet"}
            </Badge>
            {data.draft ? (
              <Badge variant="info" size="sm">
                Draft · version {data.draft.version}
              </Badge>
            ) : null}
          </span>
        }
      >
        <div className="grid gap-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            After Sales sends a quote, it checks in if the customer goes quiet: when, how many times, and for which kinds of work is up to you. Sales stops the moment they answer, and after the last reminder it comes to you. It runs on Sales’ own reminders and permissions; this only sets when.
          </p>
          {!data.enabled ? <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">Selestial switches Workflows on for your company when your rollout starts. Until then you can draft and test here, and Sales keeps following up on your Playbook’s timing.</p> : null}
          {data.draft?.stale ? (
            <div role="status" className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm text-strong">
              <p>What is live changed since this draft started: it was published, or the quote timing changed in Follow-ups. Your draft keeps its own values; the changes below are measured against what is live now.</p>
              {data.canEdit ? (
                <div>
                  <Button size="xs" variant="outline" loading={editing.busy} disabled={dirty} onClick={() => void editing.run(() => keepDraftOnLive({ companyId, expectedVersion: data.draft!.version }))}>
                    Keep my draft on top of what is live
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!read.settings || !dirty) return;
              void editing.run(async () => {
                await saveDraft({ companyId, settings: read.settings!, expectedVersion: draftVersion });
              });
            }}
          >
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium text-strong">Which quotes</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {KINDS.map((kind) => (
                  <label key={kind} className="flex items-center gap-2 text-sm text-strong">
                    <Checkbox disabled={!data.canEdit} checked={form.kinds.includes(kind)} onCheckedChange={(checked) => setForm((current) => ({ ...current, kinds: checked ? [...current.kinds, kind] : current.kinds.filter((row) => row !== kind) }))} />
                    {KIND_WORDS[kind]}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Quotes for other kinds of work keep the timing in Follow-ups.</p>
            </fieldset>

            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium text-strong">Reminders</legend>
              {form.steps.length === 0 ? <p className="text-xs text-muted-foreground">No reminders: Sales waits for the customer, then it comes to you.</p> : null}
              <ol className="grid gap-2">
                {form.steps.map((step, index) => (
                  <li key={index}>
                    <Field label={index === 0 ? "First reminder, after the quote" : `${ORDINAL[index]} reminder, after the ${ORDINAL[index - 1].toLowerCase()}`}>
                      <span className="flex flex-wrap items-center gap-2">
                        <NumberField value={step.wait} onChange={(text) => setStep(index, { wait: text })} min={1} max={QUOTE_RULE_LIMITS[step.unit].max} disabled={!data.canEdit} className="w-24" aria-label={`Wait before reminder ${index + 1}`} />
                        <Select value={step.unit} onValueChange={(next) => setStep(index, { unit: (next ?? "days") as WaitUnit })} options={UNITS} disabled={!data.canEdit} className="w-44" aria-label={`Unit for reminder ${index + 1}`} />
                        {data.canEdit ? (
                          <Button type="button" size="xs" variant="ghost" aria-label={`Remove the ${ORDINAL[index].toLowerCase()} reminder`} onClick={() => setForm((current) => ({ ...current, steps: current.steps.filter((_, i) => i !== index) }))}>
                            Remove
                          </Button>
                        ) : null}
                      </span>
                    </Field>
                  </li>
                ))}
              </ol>
              {data.canEdit && form.steps.length < QUOTE_RULE_LIMITS.steps ? (
                <div>
                  <Button type="button" size="xs" variant="outline" onClick={() => setForm((current) => ({ ...current, steps: [...current.steps, { wait: "3", unit: "days" }] }))}>
                    Add a reminder
                  </Button>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {data.hoursListed ? "Business days are the days you list operating hours for; a business-day reminder goes when you open." : "Business days are Monday to Friday, and a business-day reminder goes at 9:00 AM, until you list operating hours in Business & hours."}
              </p>
            </fieldset>
            {form.steps.length ? (
              <MessageDesigner
                spec={QUOTE_REMINDER_SPEC}
                design={form.message}
                onChange={(message) => setForm((current) => ({ ...current, message }))}
                disabled={!data.canEdit}
                facts={facts}
                ai={ai}
                company={data.message.company}
                footer={data.message.signature ?? data.message.company}
                smsFooter={data.message.signature}
                problem={read.wording}
                recordPreview={data.previewable.length ? <RecordPreview options={data.previewable} message={read.wording ? null : form.message} /> : null}
              />
            ) : null}
            {read.problems.filter((line) => line !== read.wording).length ? (
              <ul className="grid gap-0.5 text-xs text-warning-foreground">
                {read.problems
                  .filter((line) => line !== read.wording)
                  .map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
              </ul>
            ) : null}
            <FormError message={editing.error} />
            {data.canEdit ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" size="sm" loading={editing.busy} disabled={!dirty || read.settings === null}>
                  {data.draft ? "Save draft" : "Start a draft"}
                </Button>
                {dirty ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setForm(toForm(base))}>
                    Undo edits
                  </Button>
                ) : null}
                {data.draft && !dirty ? (
                  <Button type="button" variant="ghost" size="sm" disabled={editing.busy} onClick={() => void editing.run(() => discardDraft({ companyId, expectedVersion: data.draft!.version }))}>
                    Discard draft
                  </Button>
                ) : null}
                <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
                  {editing.busy ? "Saving…" : dirty ? "You have unsaved edits. Saving changes the draft, not what is live." : data.draft ? `Draft saved${data.draft.updatedBy ? ` by ${data.draft.updatedBy}` : ""} ${whenLabel(data.draft.updatedAt, now || data.draft.updatedAt, timezone)}${data.draft.origin === "chat" ? " from chat" : ""}${data.draft.restoredFrom ? `, restored from revision ${data.draft.restoredFrom}` : ""}.` : ""}
                </span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Owners and Managers draft and test changes; only the Owner publishes.</p>
            )}
          </form>

          <div className="rounded-xl border border-border bg-background p-3">
            <p className="mb-2 flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
              {dirty || data.draft ? "How it works with this draft" : "How it works now"}
              {changed.length ? <span className="text-xs font-normal text-muted-foreground">Steps marked Changed differ from what is live.</span> : null}
            </p>
            <WorkflowView flow={flow} label="Quote follow-up" changed={changed} inspect={{ remind: inspector, approve: inspector }} />
          </div>

          <div>
            <p className="text-sm font-medium text-strong">Always, whatever you set</p>
            <ul className="mt-1 grid gap-1 text-xs leading-relaxed text-muted-foreground">
              {ALWAYS.map((line) => (
                <li key={line}>· {line}</li>
              ))}
            </ul>
          </div>
          {data.notes.length ? (
            <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5">
              <p className="text-sm font-medium text-strong">Good to know</p>
              <ul className="mt-1 grid gap-1 text-xs leading-relaxed text-muted-foreground">
                {data.notes.map((line) => (
                  <li key={line}>· {line}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel
        title="Test run"
        action={
          data.canEdit ? (
            <Button
              size="sm"
              variant="outline"
              loading={testing.busy}
              disabled={dirty}
              onClick={() =>
                void testing.run(async () => {
                  const out = await testRun({ companyId, draftVersion });
                  if (out) setResult({ ...out, draftVersion });
                })
              }
            >
              {data.draft ? "Test this draft" : "Test what is live"}
            </Button>
          ) : null
        }
      >
        <div className="grid gap-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Walks made-up quotes through the same rules Sales uses, on a pretend clock: no answer, a reply, a booking, STOP, you stepping in, a quote that closes early, a quote sent late at night, an office quote and a repeated wake-up. Nothing is sent, scheduled or charged, and no real customer is involved.
            {dirty && data.canEdit ? " Save your edits to test them." : ""}
          </p>
          <FormError message={testing.error} />
          {freshRun ? (
            <RunResults cases={freshRun.runs} passed={freshRun.passed} timezone={timezone} outcomes={OUTCOME} />
          ) : stored ? (
            <>
              <p className="text-xs text-muted-foreground">Last run {whenLabel(stored.at, now || stored.at, timezone)}. Run it again to see each step.</p>
              <RunResults cases={stored.cases} passed={stored.passed} timezone={timezone} outcomes={OUTCOME} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{data.draft ? "This draft version hasn’t been tested yet." : "Not tested yet."}</p>
          )}
        </div>
      </Panel>

      {data.draft ? (
        data.canPublish ? (
          <Panel title="Review and publish">
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (blockers.length) return;
                void publishing.run(async () => {
                  const out = await publish({ companyId, draftVersion: data.draft!.version, ...(note.trim() ? { note: note.trim() } : {}) });
                  setNote("");
                  onPublished(out?.revision ?? null);
                });
              }}
            >
              <ChangeReview
                title="What publishing changes"
                changes={data.draft.changes.map((line) => ({ key: line.field, label: line.label, before: line.before, after: line.after }))}
                affects={["Quotes Sales sends from now on"]}
                inFlight="Quotes already being followed up finish under the revision they started with."
                communication={[]}
                cost={{ label: "Texts for a quiet customer", cents: typical ? typical.costCents : null, note: typical ? `${typical.texts} ${typical.texts === 1 ? "text" : "texts"} when nobody answers, at today’s rates${typical.aiWrites ? `, plus up to ${typical.aiWrites * (ai.credits ?? 1)} AI ${typical.aiWrites * (ai.credits ?? 1) === 1 ? "credit" : "credits"} for AI’s words` : ""}. The test itself cost nothing.` : "Run the test to see an estimate." }}
                approvals={approvals}
              />
              <Field label="Note for the history" hint="Optional. Shown with this revision.">
                <TextArea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} />
              </Field>
              {blockers.length ? (
                <ul className="grid gap-0.5 text-xs text-warning-foreground">
                  {blockers.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
              <FormError message={publishing.error} />
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" variant="primary" size="sm" loading={publishing.busy} disabled={blockers.length > 0}>
                  Publish
                </Button>
                <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
                  {publishing.busy ? "Publishing…" : "Publishing sends nothing to anyone. Sales uses it from the next quote."}
                </span>
              </div>
            </form>
          </Panel>
        ) : (
          <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">Only the Owner publishes. Your saved and tested draft is waiting for them here.</p>
        )
      ) : published ? (
        <p role="status" className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-sm text-strong">
          Revision {published} is live. Sales uses it from the next quote.
        </p>
      ) : null}

      <Panel title="Recent reminders">
        {data.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No quote has been followed up under a published revision yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.recent.map((row) => {
              const status = STATUS[row.status] ?? { label: row.status, tone: "neutral" as const };
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <StatusPill tone={status.tone} label={status.label} />
                  <span className="text-strong">
                    {row.customer}: reminder {row.attempt} of {row.maxAttempts}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {whenLabel(row.dueAt, now || row.dueAt, timezone)} · revision {row.revision}
                    {row.stopReason ? ` · ${row.stopReason}` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <RunningControls
        agent="Sales"
        liveRevision={data.live.revision}
        paused={data.paused}
        inFlight={data.inFlight}
        enabled={data.enabled}
        canPause={data.canEdit}
        canOwn={data.canPublish}
        busy={running.busy}
        error={running.error}
        timezone={timezone}
        onPause={() => void running.run(() => pauseWorkflow({ companyId, expectedRevision: data.live.revision }))}
        onResume={() => void running.run(() => resumeWorkflow({ companyId, expectedRevision: data.live.revision }))}
        onDelete={() => void running.run(() => removeWorkflow({ companyId, expectedRevision: data.live.revision }))}
      />

      <Panel title="Revisions">
        <RevisionList
          revisions={data.revisions}
          liveRevision={data.live.revision}
          enabled={data.enabled}
          canRestore={data.canEdit}
          disabled={editing.busy || dirty}
          timezone={timezone}
          empty="Nothing published yet. Sales follows up every quote on your Playbook’s timing."
          onRestore={(revision) => void editing.run(() => restoreRevision({ companyId, revision, expectedVersion: draftVersion }))}
        />
      </Panel>
    </div>
  );
}
