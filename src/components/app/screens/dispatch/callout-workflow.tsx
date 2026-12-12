"use client";

/**
 * Selestial Workflows › "Cover a cleaner callout" (docs/workflows/03-callout-cover.md), in the Dispatch Playbook.
 * What is live, a draft and what it changes on the map, the Test run with every step it took, the Owner's review
 * and publish, the revisions and the latest real callouts. Everything here reads and writes through
 * convex/workflows.ts; the screen decides nothing the backend does not check again.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { ChangeReview, MessagePreview, StatusPill, WorkflowView, type StatusTone } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { coverFlow } from "@/lib/app/dispatch-flows";
import { clock, dayName, money, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import { CALLOUT_LIMITS, calloutChanges, FIELD_STEPS, type CalloutSettings } from "../../../../../convex/lib/workflows/callout";

type Callout = FunctionReturnType<typeof api.workflows.callout>;
type TestResult = FunctionReturnType<typeof api.workflows.testRun>;
type RunCase = TestResult["runs"][number];
type StoredCase = NonNullable<Callout["lastRun"]>["cases"][number];

type Form = { offerMinutes: string; within: "any" | "limit"; withinHours: string; asks: "any" | "limit"; maxAttempts: string; careUpdate: boolean };

const toForm = (settings: CalloutSettings): Form => ({
  offerMinutes: String(settings.offerMinutes),
  within: settings.withinHours === null ? "any" : "limit",
  withinHours: String(settings.withinHours ?? 24),
  asks: settings.maxAttempts === null ? "any" : "limit",
  maxAttempts: String(settings.maxAttempts ?? 3),
  careUpdate: settings.careUpdate,
});

const whole = (text: string, limit: { min: number; max: number }) => {
  const value = Number(text);
  return text.trim() !== "" && Number.isInteger(value) && value >= limit.min && value <= limit.max ? value : null;
};

/** The settings the form describes, or what is wrong with it, in the words a person reads. */
export function readForm(form: Form): { settings: CalloutSettings | null; problems: string[] } {
  const problems: string[] = [];
  const offerMinutes = whole(form.offerMinutes, CALLOUT_LIMITS.offerMinutes);
  if (offerMinutes === null) problems.push(`The time each cleaner has to answer must be a whole number of minutes from ${CALLOUT_LIMITS.offerMinutes.min} to ${CALLOUT_LIMITS.offerMinutes.max}.`);
  const withinHours = form.within === "any" ? null : whole(form.withinHours, CALLOUT_LIMITS.withinHours);
  if (form.within === "limit" && withinHours === null) problems.push(`The hours before the visit must be a whole number from ${CALLOUT_LIMITS.withinHours.min} to ${CALLOUT_LIMITS.withinHours.max}.`);
  const maxAttempts = form.asks === "any" ? null : whole(form.maxAttempts, CALLOUT_LIMITS.maxAttempts);
  if (form.asks === "limit" && maxAttempts === null) problems.push(`The number of cleaners asked must be a whole number from ${CALLOUT_LIMITS.maxAttempts.min} to ${CALLOUT_LIMITS.maxAttempts.max}.`);
  if (problems.length || offerMinutes === null) return { settings: null, problems };
  return { settings: { offerMinutes, withinHours, maxAttempts, careUpdate: form.careUpdate }, problems };
}

const same = (a: CalloutSettings, b: CalloutSettings) => a.offerMinutes === b.offerMinutes && a.withinHours === b.withinHours && a.maxAttempts === b.maxAttempts && a.careUpdate === b.careUpdate;

/** The step ids on the map that these changes act on, so the map marks them. */
const changedSteps = (fields: readonly { field: keyof CalloutSettings }[]) => [...new Set(fields.flatMap((change) => FIELD_STEPS[change.field]))];

/** What the workflow always does, whatever the owner sets. Shown so nobody wonders whether they can be turned off. */
const ALWAYS = [
  "Asks the customer’s usual cleaner first, then cleaners who have cleaned this home, then the best match, and never someone who already said no.",
  "Keeps the time the customer booked. The visit is never moved.",
  "Checks everything again when someone accepts. An answer after the offer expired is not taken.",
  "Holds texts during your quiet hours. A held offer gets its full time from when it is sent.",
  "Stops at once if someone assigns a cleaner by hand.",
];

const OUTCOME: Record<string, { label: string; tone: StatusTone }> = {
  covered: { label: "Covered", tone: "done" },
  unresolved: { label: "Came to you", tone: "attention" },
  with_person: { label: "With a person", tone: "attention" },
  stopped: { label: "Stopped", tone: "neutral" },
  regular: { label: "Regular offer", tone: "info" },
};

const COVERAGE: Record<string, { label: string; tone: StatusTone }> = {
  open: { label: "Still looking", tone: "working" },
  filled: { label: "Covered", tone: "done" },
  unresolved: { label: "Came to you", tone: "attention" },
  cancelled: { label: "No longer needed", tone: "neutral" },
};

const TRACE_TONE: Record<string, string> = { good: "bg-success", warn: "bg-warning", bad: "bg-destructive", neutral: "bg-muted-foreground/50" };

export function CalloutWorkflow() {
  const { companyId } = useCompany();
  const data = useQuery(api.workflows.callout, { companyId });
  // Kept here: publishing removes the draft, which starts the form below again.
  const [published, setPublished] = useState<number | null>(null);
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  // A new draft version (saved here, by someone else, restored or discarded) starts the form again from it.
  return <Workflow key={`${data.draft?.version ?? "live"}-${data.live.fingerprint}`} data={data} published={data.draft ? null : published} onPublished={setPublished} />;
}

function Workflow({ data, published, onPublished }: { data: Callout; published: number | null; onPublished: (revision: number | null) => void }) {
  const { companyId, timezone } = useCompany();
  const saveDraft = useMutation(api.workflows.saveDraft);
  const discardDraft = useMutation(api.workflows.discardDraft);
  const keepDraftOnLive = useMutation(api.workflows.keepDraftOnLive);
  const restoreRevision = useMutation(api.workflows.restoreRevision);
  const testRun = useMutation(api.workflows.testRun);
  const publish = useMutation(api.workflows.publish);
  const editing = useRun();
  const testing = useRun();
  const publishing = useRun();
  const now = useNow();

  const base = data.draft?.settings ?? data.live.settings;
  const [form, setForm] = useState<Form>(() => toForm(base));
  const [result, setResult] = useState<(TestResult & { draftVersion: number | null }) | null>(null);
  const [note, setNote] = useState("");
  const read = readForm(form);
  const shown = read.settings ?? base;
  const dirty = read.settings === null || !same(read.settings, base);
  const leave = useUnsavedWarning(data.canEdit && dirty, undefined, "the callout workflow draft");
  const changes = calloutChanges(data.live.settings, shown);
  const flow = coverFlow({ backupOfferWindowMinutes: shown.offerMinutes, broadcastEnabled: data.broadcast.enabled, broadcastSize: data.broadcast.size, levels: data.levels, rule: { withinHours: shown.withinHours, maxAttempts: shown.maxAttempts, careUpdate: shown.careUpdate } });
  const changed = changedSteps(changes);
  const set = (patch: Partial<Form>) => setForm((current) => ({ ...current, ...patch }));
  const draftVersion = data.draft?.version ?? null;
  const freshRun = result && result.draftVersion === draftVersion ? result : null;
  const stored = data.lastRun && (data.draft ? data.lastRun.matchesDraft : data.lastRun.matchesLive && data.lastRun.draftVersion === null) ? data.lastRun : null;
  const testedOk = data.draft !== null && ((freshRun?.passed ?? false) || (stored?.passed ?? false));

  const blockers = [
    ...(data.enabled ? [] : ["Workflows aren’t switched on for your company yet. Selestial switches them on when your rollout starts; until then you can draft and test."]),
    ...(dirty ? ["Save your edits first. What you publish is the saved draft."] : []),
    ...(data.draft?.stale ? ["What is live changed since this draft started. Keep your draft on top of it first."] : []),
    ...(!dirty && data.draft && !testedOk ? [(freshRun ?? stored) ? "The test of this draft didn’t pass. Fix what it found and test again." : "Run the test on this draft first."] : []),
    ...(data.draft && data.draft.changes.length === 0 ? ["This draft is the same as what is live, so there is nothing to publish."] : []),
  ];
  const oak = (freshRun?.runs ?? stored?.cases ?? []).find((run) => run.scenario === "oak_street");
  const approvals = [
    ...(data.levels.cover === "propose" ? ["Each cover offer still waits for your approval, because Find cover for a visit is set to Ask first."] : []),
    ...(shown.careUpdate ? ["Care’s customer update always waits for a person to review it before anything is sent."] : []),
  ];

  return (
    <div className="grid gap-5">
      {leave}
      <Panel
        title="Cover a cleaner callout"
        action={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant={data.enabled ? "success" : "outline"} size="sm">
              {data.enabled ? (data.live.revision > 0 ? `Live · revision ${data.live.revision}` : "Live · Selestial’s standard") : "Not switched on yet"}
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
            When a confirmed cleaner drops out close to a visit, Dispatch asks other cleaners one at a time, gives each a set time to answer, alerts you if nobody takes it, and can have Care prepare a note for the customer. It runs on Dispatch’s own cover sequence and permissions; this only sets how.
          </p>
          {!data.enabled ? <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">Selestial switches Workflows on for your company when your rollout starts. Until then you can draft and test here, and Dispatch keeps covering drop-outs exactly as it does today.</p> : null}
          {data.draft?.stale ? (
            <div role="status" className="grid gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm text-strong">
              <p>What is live changed since this draft started: it was published, or the answer time was changed in Coverage &amp; Escalations. Your draft keeps its own values; the changes below are measured against what is live now.</p>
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
            className="@container grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!read.settings || !dirty) return;
              void editing.run(async () => {
                await saveDraft({ companyId, settings: read.settings!, expectedVersion: draftVersion });
              });
            }}
          >
            <div className="grid gap-4 @lg:grid-cols-2">
              <div className="grid gap-2">
                <Field label="Which drop-outs get these steps" hint="Earlier drop-outs are offered like any open visit: the regular answer time, no limit on asks, no alert.">
                  <Select value={form.within} onValueChange={(next) => set({ within: (next ?? "any") as Form["within"] })} options={[{ value: "any", label: "Every drop-out" }, { value: "limit", label: "Only close to the visit" }]} disabled={!data.canEdit} />
                </Field>
                {form.within === "limit" ? (
                  <Field label="Hours before the visit">
                    <NumberField value={form.withinHours} onChange={(text) => set({ withinHours: text })} min={CALLOUT_LIMITS.withinHours.min} max={CALLOUT_LIMITS.withinHours.max} suffix="hours" disabled={!data.canEdit} className="w-40" />
                  </Field>
                ) : null}
              </div>
              <Field label="Time each cleaner has to answer" hint={`Dispatch’s cover answer time, also in Coverage & Escalations. From ${CALLOUT_LIMITS.offerMinutes.min} to ${CALLOUT_LIMITS.offerMinutes.max} minutes.`}>
                <NumberField value={form.offerMinutes} onChange={(text) => set({ offerMinutes: text })} min={CALLOUT_LIMITS.offerMinutes.min} max={CALLOUT_LIMITS.offerMinutes.max} suffix="minutes" disabled={!data.canEdit} className="w-40" />
              </Field>
              <div className="grid gap-2">
                <Field label="Cleaners asked before you’re alerted" hint="Then you get an email naming each cleaner asked and what happened. The visit keeps its time.">
                  <Select value={form.asks} onValueChange={(next) => set({ asks: (next ?? "any") as Form["asks"] })} options={[{ value: "any", label: "Everyone eligible" }, { value: "limit", label: "A set number" }]} disabled={!data.canEdit} />
                </Field>
                {form.asks === "limit" ? (
                  <Field label="How many cleaners">
                    <NumberField value={form.maxAttempts} onChange={(text) => set({ maxAttempts: text })} min={CALLOUT_LIMITS.maxAttempts.min} max={CALLOUT_LIMITS.maxAttempts.max} suffix="cleaners" disabled={!data.canEdit} className="w-40" />
                  </Field>
                ) : null}
              </div>
              <label className="flex items-start gap-2 self-start text-sm text-strong">
                <Checkbox disabled={!data.canEdit} checked={form.careUpdate} onCheckedChange={(checked) => set({ careUpdate: checked })} className="mt-1" />
                <span>
                  Have Care draft a message for the customer once someone accepts
                  <span className="block text-xs text-muted-foreground">It waits for a person to review it. Nothing goes to the customer on its own.</span>
                </span>
              </label>
            </div>
            {read.problems.length ? (
              <ul className="grid gap-0.5 text-xs text-warning-foreground">
                {read.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            ) : null}
            {shown.maxAttempts !== null ? (
              <p className="text-xs text-muted-foreground">
                If nobody answers, you hear about it at most {shown.maxAttempts * shown.offerMinutes} minutes after the drop-out (longer if a text waits for quiet hours to end).
              </p>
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
                  {editing.busy ? "Saving…" : dirty ? "You have unsaved edits. Saving changes the draft, not what is live." : data.draft ? `Draft saved${data.draft.updatedBy ? ` by ${data.draft.updatedBy}` : ""} ${whenLabel(data.draft.updatedAt, now || data.draft.updatedAt, timezone)}${data.draft.restoredFrom ? `, restored from revision ${data.draft.restoredFrom}` : ""}.` : ""}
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
            <WorkflowView flow={flow} label="Callout cover" changed={changed} />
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
            Walks made-up visits and cleaners through the same rules Dispatch uses, on a pretend clock: the Oak Street callout, nobody answering, nobody eligible, quiet hours, texting not set up, a manual assignment, a late answer and more. Nothing is sent, scheduled or charged, and no real cleaner or customer is involved.
            {dirty && data.canEdit ? " Save your edits to test them." : ""}
          </p>
          <FormError message={testing.error} />
          {freshRun ? (
            <Results cases={freshRun.runs} passed={freshRun.passed} timezone={timezone} />
          ) : stored ? (
            <>
              <p className="text-xs text-muted-foreground">Last run {whenLabel(stored.at, now || stored.at, timezone)}. Run it again to see each step.</p>
              <Results cases={stored.cases} passed={stored.passed} timezone={timezone} />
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
                affects={["Drop-outs from now on"]}
                inFlight="Visits already being covered finish under the revision they started with."
                communication={[]}
                cost={{ label: "Texts for a typical callout", cents: oak ? oak.costCents : null, note: oak ? `${oak.texts} ${oak.texts === 1 ? "text" : "texts"} in the Oak Street case, at today’s rates. The test itself cost nothing.` : "Run the test to see an estimate." }}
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
                  {publishing.busy ? "Publishing…" : "Publishing sends nothing to anyone. Dispatch uses it from the next drop-out."}
                </span>
              </div>
            </form>
          </Panel>
        ) : (
          <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">Only the Owner publishes. Your saved and tested draft is waiting for them here.</p>
        )
      ) : published ? (
        <p role="status" className="rounded-xl border border-success/40 bg-success/10 px-4 py-3 text-sm text-strong">
          Revision {published} is live. Dispatch uses it from the next drop-out.
        </p>
      ) : null}

      <Panel title="Recent callouts">
        {data.outcomes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No visit has lost its cleaner under a published revision yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.outcomes.map((row) => {
              const status = COVERAGE[row.status] ?? { label: row.status, tone: "neutral" as const };
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <StatusPill tone={status.tone} label={status.label} />
                  <span className="text-strong">Lost {whenLabel(row.openedAt, now || row.openedAt, timezone)}</span>
                  <span className="text-xs text-muted-foreground">
                    revision {row.revision}
                    {row.resolvedAt ? ` · settled ${clock(row.resolvedAt, timezone)}` : ""}
                    {row.careUpdate ? " · Care update prepared for review" : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <Panel title="Revisions">
        {data.revisions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing published yet. Dispatch covers every drop-out with Selestial’s standard steps.</p>
        ) : (
          <ul className="grid gap-2">
            {data.revisions.map((row) => (
              <li key={row.revision} className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-strong">Revision {row.revision}</span>
                    {row.revision === data.live.revision ? (
                      <Badge variant={data.enabled ? "success" : "outline"} size="sm">
                        {data.enabled ? "Live" : "Published, not running"}
                      </Badge>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {dayName(row.publishedAt, timezone)}
                      {row.by ? ` · ${row.by}` : ""}
                      {row.restoredFrom ? ` · restored from revision ${row.restoredFrom}` : ""}
                    </span>
                  </p>
                  {data.canEdit && row.revision !== data.live.revision ? (
                    <Button size="xs" variant="outline" disabled={editing.busy || dirty} onClick={() => void editing.run(() => restoreRevision({ companyId, revision: row.revision, expectedVersion: draftVersion }))}>
                      Restore as draft
                    </Button>
                  ) : null}
                </div>
                <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
                  {row.changes.map((line) => (
                    <li key={line.label}>
                      {line.label}: {line.before} → <span className="text-strong">{line.after}</span>
                    </li>
                  ))}
                </ul>
                {row.note ? <p className="mt-1 text-xs text-strong">“{row.note}”</p> : null}
              </li>
            ))}
          </ul>
        )}
        {data.draft && data.canEdit && data.revisions.length > 1 ? <p className="mt-2 text-xs text-muted-foreground">Restoring a revision replaces the current draft. Nothing goes live until it is tested and published.</p> : null}
      </Panel>
    </div>
  );
}

function isRun(row: RunCase | StoredCase): row is RunCase {
  return "trace" in row;
}

function Results({ cases, passed, timezone }: { cases: readonly (RunCase | StoredCase)[]; passed: boolean; timezone: string }) {
  const failed = cases.filter((row) => !row.passed).length;
  return (
    <div className="grid gap-2">
      <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
        <StatusPill tone={passed ? "done" : "failed"} label={passed ? "Every case passed" : `${failed} of ${cases.length} didn’t pass`} />
        <span className="text-xs text-muted-foreground">
          {cases.length} {cases.length === 1 ? "case" : "cases"} · {cases.reduce((sum, row) => sum + row.texts, 0)} texts in all, none sent
        </span>
      </p>
      <ul className="grid gap-2">
        {cases.map((row) => (
          <Case key={row.scenario} row={row} timezone={timezone} />
        ))}
      </ul>
    </div>
  );
}

function Case({ row, timezone }: { row: RunCase | StoredCase; timezone: string }) {
  const kind = isRun(row) ? row.outcome.kind : row.outcome;
  const words = isRun(row) ? row.outcome.words : row.words;
  const outcome = OUTCOME[kind] ?? { label: kind, tone: "neutral" as const };
  const trace = isRun(row) ? row.trace : null;
  return (
    <li className={cn("rounded-xl border bg-background text-sm", row.passed ? "border-border" : "border-destructive/50")}>
      <details className="group">
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
          <span className="min-w-0 flex-1 font-medium text-strong">{row.title}</span>
          <StatusPill tone={outcome.tone} label={outcome.label} />
          <StatusPill tone={row.passed ? "done" : "failed"} label={row.passed ? "Passed" : "Didn’t pass"} />
        </summary>
        <div className="grid gap-2 border-t border-border px-3 py-2.5">
          <p className="text-strong">{words}</p>
          {row.broken.length ? (
            <ul className="grid gap-0.5 text-xs text-destructive">
              {row.broken.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {trace ? (
            <ol className="grid gap-2">
              {trace.map((entry, index) => {
                const newDay = index === 0 || dayName(entry.at, timezone) !== dayName(trace[index - 1].at, timezone);
                return (
                  <li key={index} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {newDay ? <span className="block">{dayName(entry.at, timezone)}</span> : null}
                      {clock(entry.at, timezone)}
                    </span>
                    <span className="grid min-w-0 gap-1">
                      <span className="flex items-center gap-2 text-strong">
                        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TRACE_TONE[entry.tone ?? "neutral"])} />
                        {entry.title}
                      </span>
                      {entry.detail ? <span className="text-xs text-muted-foreground">{entry.detail}</span> : null}
                      {entry.message ? <MessagePreview channel="sms" body={entry.message.body} note={`To ${entry.message.to} · ${entry.message.segments} ${entry.message.segments === 1 ? "segment" : "segments"}`} /> : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {row.texts} {row.texts === 1 ? "text" : "texts"} ({row.segments} {row.segments === 1 ? "segment" : "segments"}) would go out, about {money(row.costCents)} at today’s rates.
          </p>
        </div>
      </details>
    </li>
  );
}
