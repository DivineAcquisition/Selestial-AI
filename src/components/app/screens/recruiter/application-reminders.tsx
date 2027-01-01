"use client";

/**
 * Selestial Workflows › "Remind applicants to finish" (docs/workflows/05-application-reminders.md), in Recruiter's
 * Playbook. What is live, a draft and what it changes on the map, the Test run with every step and the email an
 * applicant would read, the Owner's review and publish, the revisions and the latest applicants invited under a
 * published revision. Everything here reads and writes through convex/workflowsRecruiter.ts; the screen decides
 * nothing the backend does not check again. Who advances is never part of it: that stays with a person.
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
import { WorkflowBuilder } from "@/components/app/workflows/builder/workflow-builder";
import { MessageDesigner, MessageInspector, type MessageFacts } from "@/components/app/workflows/message-designer";
import { RevisionList, RunResults, offLabel, RunningControls, type Outcomes } from "@/components/app/workflows/parts";
import { WorkflowResults } from "@/components/app/workflows/results";
import { WorkflowTests } from "@/components/app/workflows/tests";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { applicationFlow } from "@/lib/app/application-flow";
import { APPLICATION_SPEC } from "@/lib/app/builder/applications";
import type { BuilderGraph, BuilderNode, Config } from "@/lib/app/builder/model";
import { whenLabel } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { REMINDER_LIMITS } from "../../../../../convex/lib/recruiter/reminderRule";
import { APPLICATION_FIELD_STEPS, applicationChanges, reminderWordingProblem, remindersSummary, sendingWords, type ApplicationReminderSettings } from "../../../../../convex/lib/workflows/applicationReminders";
import { APPLICATION_REMINDER_SPEC, cleanDesign, sameDesign, STANDARD, type MessageDesign } from "../../../../../convex/lib/workflows/messageDesign";

type Data = FunctionReturnType<typeof api.workflowsRecruiter.applicationReminders>;
type TestResult = FunctionReturnType<typeof api.workflowsRecruiter.testRun>;

type Unit = "days" | "hours";
const UNITS: { value: Unit; label: string }[] = [
  { value: "days", label: "days" },
  { value: "hours", label: "hours" },
];

/** The builder's drawing of the steps, and the reminder's wording, which every reminder shares. */
type Form = { graph: BuilderGraph; message: MessageDesign };

const toForm = (settings: ApplicationReminderSettings): Form => ({ graph: APPLICATION_SPEC.toGraph({ hours: settings.hours }), message: cleanDesign(settings.message ?? STANDARD) });

/** The settings the builder describes, or what is wrong with it, in the words a person reads. */
export function readApplicationForm(form: Form): { settings: ApplicationReminderSettings | null; problems: string[]; wording: string | null } {
  const compiled = APPLICATION_SPEC.compile(form.graph);
  const reminders = form.graph.nodes.some((node) => node.type === "application_reminder");
  // No reminders, no wording to check: what was written is kept for when a reminder is added back.
  const wording = reminders ? reminderWordingProblem(form.message) : null;
  const problems = [...compiled.problems, ...(wording ? [wording] : [])];
  return problems.length || !compiled.value ? { settings: null, problems, wording } : { settings: { hours: compiled.value.hours, message: cleanDesign(form.message) }, problems: [], wording: null };
}

/** One step's own settings in the builder. Every reminder shares the wording, edited below the builder. */
function ApplicationStepFields({ node, set, title, canEdit }: { node: BuilderNode; set: (patch: Config) => void; title: string; canEdit: boolean }) {
  if (node.type === "wait") {
    const unit = (node.config.unit as Unit) ?? "days";
    return (
      <span className="flex flex-wrap items-center gap-2">
        <NumberField value={String(node.config.wait ?? "")} onChange={(text) => set({ wait: text })} min={1} max={unit === "days" ? REMINDER_LIMITS.maxHours / 24 : REMINDER_LIMITS.maxHours} disabled={!canEdit} className="w-24" aria-label={title} />
        <Select value={unit} onValueChange={(next) => set({ unit: (next ?? "days") as Unit })} options={UNITS} disabled={!canEdit} className="w-44" aria-label={title.replace(/^Wait before/, "Unit for")} />
      </span>
    );
  }
  if (node.type === "application_reminder") return <p className="text-xs text-muted-foreground">Every reminder uses the wording under the builder.</p>;
  return null;
}

const same = (a: ApplicationReminderSettings, b: ApplicationReminderSettings) => a.hours.join(",") === b.hours.join(",") && sameDesign(a.message, b.message);

/** What the workflow always does, whatever the owner sets. */
const ALWAYS = [
  "Stops reminding the moment they finish the form, withdraw, ask not to be contacted or book an interview, a person takes over, or the role closes.",
  "Pauses reminders while a question of theirs is unanswered.",
  "Sends only in your sending hours, checks each reminder again just before it goes, and sends each one once.",
  "Never decides who advances, and never treats silence as a no: those come to you.",
];

const OUTCOME: Outcomes = {
  finished: { label: "Finished: you decide", tone: "done" },
  stopped: { label: "Stopped", tone: "done" },
  with_person: { label: "Comes to you", tone: "attention" },
  approval: { label: "Waits for you to send", tone: "attention" },
};

const WAITING = new Set(["invited", "application_started"]);

export function ApplicationReminders() {
  const { companyId } = useCompany();
  const data = useQuery(api.workflowsRecruiter.applicationReminders, { companyId });
  const [published, setPublished] = useState<number | null>(null);
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  return <Workflow key={`${data.draft?.version ?? "live"}-${data.live.fingerprint}`} data={data} published={data.draft ? null : published} onPublished={setPublished} />;
}

/**
 * The reminder as one real applicant would read it, under the wording being edited: their name and role, the link as
 * "secure link", and what their record is missing. Nothing is sent, saved or charged.
 */
function RecordPreview({ options, message }: { options: Data["previewable"]; message: MessageDesign | null }) {
  const { companyId } = useCompany();
  const [chosen, setChosen] = useState<string>("");
  const preview = useQuery(api.workflowsRecruiter.reminderPreview, chosen && message ? { companyId, applicationId: chosen as Id<"applications">, message } : "skip");
  return (
    <div className="grid gap-2 rounded-xl border border-dashed border-border p-3">
      <Field label="Preview with a real applicant" hint="Uses their details to show the words. Nothing is sent.">
        <Select value={chosen || null} onValueChange={(next) => setChosen(next ?? "")} options={options.map((row) => ({ value: row.id as string, label: row.label }))} placeholder="Choose an applicant…" />
      </Field>
      {!message && chosen ? <p className="text-xs text-muted-foreground">Fix the wording above to preview it.</p> : null}
      {preview ? (
        <figure className="grid gap-1.5 text-sm">
          <figcaption className="text-xs text-muted-foreground">To {preview.to}</figcaption>
          <p className="font-semibold text-strong">{preview.subject}</p>
          <p className="whitespace-pre-line text-strong">{preview.body}</p>
          {preview.note ? <p className="text-xs text-muted-foreground">{preview.note}</p> : null}
          {preview.missing.length ? (
            <ul className="grid gap-0.5 text-xs text-warning-foreground">
              {preview.missing.map((row) => (
                <li key={row.token}>
                  Their record has no {row.label.toLowerCase()}: {row.used.startsWith("no name") ? "the greeting has no name" : `“${row.used}” is used instead`}.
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
  const saveDraft = useMutation(api.workflowsRecruiter.saveDraft);
  const discardDraft = useMutation(api.workflowsRecruiter.discardDraft);
  const keepDraftOnLive = useMutation(api.workflowsRecruiter.keepDraftOnLive);
  const restoreRevision = useMutation(api.workflowsRecruiter.restoreRevision);
  const testRun = useMutation(api.workflowsRecruiter.testRun);
  const publish = useMutation(api.workflowsRecruiter.publish);
  const pauseWorkflow = useMutation(api.workflowsRecruiter.pause);
  const holdWorkflow = useMutation(api.workflowsRecruiter.hold);
  const stopWorkflow = useMutation(api.workflowsRecruiter.stop);
  const resumeWorkflow = useMutation(api.workflowsRecruiter.resume);
  const removeWorkflow = useMutation(api.workflowsRecruiter.remove);
  const editing = useRun();
  const testing = useRun();
  const publishing = useRun();
  const running = useRun();
  const now = useNow();

  const base = data.draft?.settings ?? data.live.settings;
  const [form, setForm] = useState<Form>(() => toForm(base));
  const [result, setResult] = useState<(TestResult & { draftVersion: number | null }) | null>(null);
  const [note, setNote] = useState("");
  const read = readApplicationForm(form);
  const shown = read.settings ?? base;
  const dirty = read.settings === null || !same(read.settings, base);
  const leave = useUnsavedWarning(data.canEdit && dirty, undefined, "the application reminder draft");
  const changes = applicationChanges(data.live.settings, shown);
  const flow = applicationFlow({ settings: shown, linksAutomatic: data.facts.linksAutomatic, remindersAutomatic: data.facts.remindersAutomatic });
  const changed = [...new Set(changes.flatMap((change) => APPLICATION_FIELD_STEPS[change.field]))];
  const draftVersion = data.draft?.version ?? null;
  const freshRun = result && result.draftVersion === draftVersion ? result : null;
  const stored = data.lastRun && (data.draft ? data.lastRun.matchesDraft : data.lastRun.matchesLive && data.lastRun.draftVersion === null) ? data.lastRun : null;
  const testedOk = data.draft !== null && ((freshRun?.passed ?? false) || (stored?.passed ?? false));
  const company = data.message.company;
  const ai = data.message.ai;
  const usesAi = form.message.mode === "personalize" || form.message.mode === "instructions";
  const facts: MessageFacts = {
    channel: "email",
    sender: data.message.sender,
    replyTo: data.message.replyTo,
    recipient: "The applicant, at the email address on their application. A text goes too only to someone who agreed to texts, in Recruiter’s standard short words.",
    purpose: "Brings them back to the application they haven’t finished, with their own private link.",
    timing: shown.hours.length ? remindersSummary(shown.hours) : "No reminders",
    window: sendingWords(data.facts),
    permission: data.facts.remindersAutomatic ? "Goes by itself: Remind applicants is on (What Recruiter sends)." : "Waits for you to send it: Remind applicants asks you first.",
    replies: "Pauses reminders until it’s answered, and comes to you or your approved answers.",
    stops: ["They finish the form", "They withdraw or ask not to be contacted", "A person takes the application over", "The role or the link closes", "The last reminder has gone"],
    cost: `One email each time${usesAi ? `, plus ${ai.credits ?? 1} AI credit each time AI’s words are used` : ""}. The Test run costs nothing.`,
  };
  const inspector = <MessageInspector facts={facts} spec={APPLICATION_REMINDER_SPEC} design={form.message} company={company} />;

  const blockers = [
    ...(data.enabled ? [] : ["Workflows aren’t switched on for your company yet. Selestial switches them on when your rollout starts; until then you can draft and test."]),
    ...(dirty ? ["Save your edits first. What you publish is the saved draft."] : []),
    ...(data.draft?.stale ? ["What is live changed since this draft started. Keep your draft on top of it first."] : []),
    ...(!dirty && data.draft && !testedOk ? [(freshRun ?? stored) ? "The test of this draft didn’t pass. Fix what it found and test again." : "Run the test on this draft first."] : []),
    ...(data.draft && data.draft.changes.length === 0 ? ["This draft is the same as what is live, so there is nothing to publish."] : []),
  ];
  const typical = (freshRun?.runs ?? stored?.cases ?? []).find((run) => run.scenario === "maria_never_finishes");
  const approvals = [
    ...(data.facts.linksAutomatic ? [] : ["Each application link still waits for you to send it: automatic links are off in What Recruiter sends."]),
    ...(data.facts.remindersAutomatic ? [] : ["Each reminder still waits for you to send it, because Remind applicants is set to ask you first."]),
  ];

  return (
    <div className="grid gap-5">
      {leave}
      <Panel
        title="Remind applicants to finish"
        action={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant={data.enabled ? "success" : "outline"} size="sm">
              {data.paused ? offLabel(data.paused) : data.enabled ? (data.live.revision > 0 ? `Live · revision ${data.live.revision}` : "Live · your Playbook times") : "Not switched on yet"}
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
            When an applicant gets the link to your application form and hasn’t finished it, Recruiter reminds them: when, and how many times, is up to you. It stops the moment they finish, and who advances is always your decision. It runs on Recruiter’s own messages and switches; this only sets when.
          </p>
          {!data.enabled ? <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">Selestial switches Workflows on for your company when your rollout starts. Until then you can draft and test here, and Recruiter keeps reminding on the times in Application &amp; messages.</p> : null}
          {data.draft?.stale ? (
            <div role="status" className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2.5 text-sm text-strong">
              <p>What is live changed since this draft started: it was published, or the reminder times changed in Application &amp; messages. Your draft keeps its own values; the changes below are measured against what is live now.</p>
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
            <WorkflowBuilder
              spec={APPLICATION_SPEC}
              graph={form.graph}
              onChange={(graph) => setForm((current) => ({ ...current, graph }))}
              canEdit={data.canEdit}
              notes={data.facts.remindersAutomatic ? {} : { application_reminder: "Waits for you to send it: Remind applicants asks you first." }}
              problems={read.problems.filter((line) => line !== read.wording)}
              fields={(node, set, words) => <ApplicationStepFields node={node} set={set} title={words.title} canEdit={data.canEdit} />}
            />
            <p className="text-xs text-muted-foreground">Reminders go from 12 hours to 30 days after the link. A link works for {data.facts.linkTtlDays} days (Application &amp; messages).</p>
            {form.graph.nodes.some((node) => node.type === "application_reminder") ? (
              <MessageDesigner
                spec={APPLICATION_REMINDER_SPEC}
                design={form.message}
                onChange={(message) => setForm((current) => ({ ...current, message }))}
                disabled={!data.canEdit}
                facts={facts}
                ai={ai}
                company={company}
                footer={data.message.footer}
                problem={read.wording}
                recordPreview={data.previewable.length ? <RecordPreview options={data.previewable} message={read.wording ? null : form.message} /> : null}
              />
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
            <WorkflowView listOnly flow={flow} label="Application reminders" changed={changed} inspect={{ remind: inspector, send_reminder: inspector }} />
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
            Walks a made-up applicant through the same rules Recruiter uses, on a pretend clock: never finishing, finishing, finishing over the weekend while a reminder waits, a question, STOP, you taking over, the role closing, a late-night application, a short-lived link and a repeated wake-up. Nothing is sent, scheduled or charged, and no real applicant is involved.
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
                affects={["Applicants sent a link from now on"]}
                inFlight="Applicants already sent a link keep the reminder times they were sent under."
                communication={[]}
                audience="applicants"
                cost={{ label: "Emails for an applicant who never finishes", cents: typical ? typical.costCents : null, note: typical ? `${typical.emails ?? 0} ${typical.emails === 1 ? "email" : "emails"}, the link included, at today’s rates${typical.aiWrites ? `, plus up to ${typical.aiWrites * (ai.credits ?? 1)} AI ${typical.aiWrites * (ai.credits ?? 1) === 1 ? "credit" : "credits"} for AI’s words` : ""}. The test itself cost nothing.` : "Run the test to see an estimate." }}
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
                  {publishing.busy ? "Publishing…" : "Publishing sends nothing to anyone. Recruiter uses it from the next link it sends."}
                </span>
              </div>
            </form>
          </Panel>
        ) : (
          <p className="rounded-xl white-box px-4 py-3 text-sm text-muted-foreground">Only the Owner publishes. Your saved and tested draft is waiting for them here.</p>
        )
      ) : published ? (
        <p role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm text-strong">
          Revision {published} is live. Recruiter uses it from the next link it sends.
        </p>
      ) : null}

      <Panel title="Recent applicants">
        {data.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No applicant has been sent a link under a published revision yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.recent.map((row) => {
              const status: { label: string; tone: StatusTone } = row.submittedAt ? { label: "Finished", tone: "done" } : WAITING.has(row.stage) ? { label: "Not finished", tone: "working" } : { label: "Moved on", tone: "neutral" };
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <StatusPill tone={status.tone} label={status.label} />
                  <span className="text-strong">
                    {row.applicant}: {row.remindersSent} of {row.reminders} {row.reminders === 1 ? "reminder" : "reminders"} sent
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Link sent {whenLabel(row.invitedAt, now || row.invitedAt, timezone)} · revision {row.revision}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <RunningControls
        agent="Recruiter"
        liveRevision={data.live.revision}
        paused={data.paused}
        inFlight={data.inFlight}
        enabled={data.enabled}
        canPause={data.canControl}
        canResume={data.canResume}
        canDelete={data.canDelete}
        busy={running.busy}
        error={running.error}
        timezone={timezone}
        onPause={() => void running.run(() => pauseWorkflow({ companyId, expectedRevision: data.live.revision }))}
        onHold={() => void running.run(() => holdWorkflow({ companyId, expectedRevision: data.live.revision }))}
        onStop={() => void running.run(() => stopWorkflow({ companyId, expectedRevision: data.live.revision }))}
        onResume={() => void running.run(() => resumeWorkflow({ companyId, expectedRevision: data.live.revision }))}
        onDelete={() => void running.run(() => removeWorkflow({ companyId, expectedRevision: data.live.revision }))}
      />

      <WorkflowResults workflow="application_reminders" liveRevision={data.live.revision} show={data.canEdit} />

      <WorkflowTests workflow="application_reminders" show={data.canEdit} />

      <Panel title="Revisions">
        <RevisionList
          revisions={data.revisions}
          liveRevision={data.live.revision}
          enabled={data.enabled}
          canRestore={data.canEdit}
          disabled={editing.busy || dirty}
          timezone={timezone}
          empty="Nothing published yet. Recruiter reminds applicants on the times in Application & messages."
          onRestore={(revision) => void editing.run(() => restoreRevision({ companyId, revision, expectedVersion: draftVersion }))}
        />
      </Panel>
    </div>
  );
}
