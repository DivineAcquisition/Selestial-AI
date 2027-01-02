"use client";

/**
 * Selestial Workflows › "Handle a client's complaint" (docs/workflows/12-complaint-handling.md), in Care's Playbook.
 * What is live, a draft built on the canvas from Care's own steps and what it changes on the map, the Test run with
 * every step and the text a client would read, the Owner's review and publish, the revisions and the latest
 * complaints acknowledged under a published revision. Everything here reads and writes through convex/workflowsCare.ts;
 * the screen decides nothing the backend does not check again. Findings, fault and any remedy are never part of it:
 * those stay with Quality, Retention and a person.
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
import { RevisionList, RunResults, offLabel, RunningControls, type Outcomes } from "@/components/app/workflows/parts";
import { WorkflowResults } from "@/components/app/workflows/results";
import { WorkflowTests } from "@/components/app/workflows/tests";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { COMPLAINT_SPEC } from "@/lib/app/builder/complaint";
import type { BuilderGraph, BuilderNode, Config } from "@/lib/app/builder/model";
import { complaintFlow } from "@/lib/app/complaint-flow";
import { whenLabel } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import { COMPLAINT_LIMITS, type ComplaintSettings } from "../../../../../convex/lib/clientCare/complaintRule";
import { COMPLAINT_FIELD_STEPS, complaintChanges } from "../../../../../convex/lib/workflows/complaint";

type Data = FunctionReturnType<typeof api.workflowsCare.complaintHandling>;
type TestResult = FunctionReturnType<typeof api.workflowsCare.testRun>;

type Unit = "days" | "hours";
const UNITS: { value: Unit; label: string }[] = [
  { value: "days", label: "days" },
  { value: "hours", label: "hours" },
];

/** The settings the builder describes, or what is wrong with it, in the words a person reads. */
export function readComplaintGraph(graph: BuilderGraph): { settings: ComplaintSettings | null; problems: string[] } {
  const compiled = COMPLAINT_SPEC.compile(graph);
  return compiled.value ? { settings: compiled.value, problems: [] } : { settings: null, problems: compiled.problems };
}

/** One step's own settings in the builder. */
function ComplaintStepFields({ node, set, title, canEdit }: { node: BuilderNode; set: (patch: Config) => void; title: string; canEdit: boolean }) {
  if (node.type === "wait") {
    const unit = (node.config.unit as Unit) ?? "days";
    return (
      <span className="flex flex-wrap items-center gap-2">
        <NumberField value={String(node.config.wait ?? "")} onChange={(text) => set({ wait: text })} min={1} max={unit === "days" ? COMPLAINT_LIMITS.maxHours / 24 : COMPLAINT_LIMITS.maxHours} disabled={!canEdit} className="w-24" aria-label={title} />
        <Select value={unit} onValueChange={(next) => set({ unit: (next ?? "days") as Unit })} options={UNITS} disabled={!canEdit} className="w-44" aria-label={`Unit for “${title}”`} />
      </span>
    );
  }
  if (node.type === "owner_now") {
    return (
      <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <NumberField value={String(node.config.hours ?? "")} onChange={(text) => set({ hours: text })} min={COMPLAINT_LIMITS.minSerious} max={COMPLAINT_LIMITS.maxSerious} disabled={!canEdit} className="w-24" aria-label="Hours for the Owner’s check" />
        hours for the Owner’s check
      </span>
    );
  }
  if (node.type === "acknowledge") return <p className="text-xs text-muted-foreground">Care’s own words, in your tone (Voice &amp; timing). They never state findings, fault, refunds or a re-clean time.</p>;
  if (node.type === "check_in") return <p className="text-xs text-muted-foreground">“A quick update: Quality and Retention are still working on your request. I’ll update you again by …”</p>;
  return null;
}

const same = (a: ComplaintSettings, b: ComplaintSettings) => a.waits.join(",") === b.waits.join(",") && a.seriousHours === b.seriousHours;

/** What the workflow always does, whatever the owner sets. */
const ALWAYS = [
  "Acknowledges without findings, fault, refunds or re-clean times: Quality reviews the visit and Retention prepares any remedy for a person to approve.",
  "Holds any Retention return offer until the complaint is resolved.",
  "Sends a serious concern (safety, damage, theft, injury or conduct) straight to the Owner, marked urgent.",
  "Stops updating when the client asks not to be contacted or a person takes the request over, and never lets a slow review go quiet: it comes to you.",
];

const OUTCOME: Outcomes = {
  resolved: { label: "Resolved", tone: "done" },
  stopped: { label: "Stopped", tone: "done" },
  with_person: { label: "Comes to you", tone: "attention" },
  approval: { label: "Waits for your approval", tone: "attention" },
};

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  waiting_team: { label: "Under review", tone: "working" },
  waiting_owner: { label: "With you", tone: "attention" },
  waiting_customer: { label: "Waiting on the client", tone: "working" },
  in_progress: { label: "In progress", tone: "working" },
  new: { label: "New", tone: "working" },
  resolved: { label: "Resolved", tone: "done" },
  closed: { label: "Closed", tone: "neutral" },
};

export function ComplaintWorkflow() {
  const { companyId } = useCompany();
  const data = useQuery(api.workflowsCare.complaintHandling, { companyId });
  const [published, setPublished] = useState<number | null>(null);
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  return <Workflow key={`${data.draft?.version ?? "live"}-${data.live.fingerprint}`} data={data} published={data.draft ? null : published} onPublished={setPublished} />;
}

function Workflow({ data, published, onPublished }: { data: Data; published: number | null; onPublished: (revision: number | null) => void }) {
  const { companyId, timezone } = useCompany();
  const saveDraft = useMutation(api.workflowsCare.saveDraft);
  const discardDraft = useMutation(api.workflowsCare.discardDraft);
  const keepDraftOnLive = useMutation(api.workflowsCare.keepDraftOnLive);
  const restoreRevision = useMutation(api.workflowsCare.restoreRevision);
  const testRun = useMutation(api.workflowsCare.testRun);
  const publish = useMutation(api.workflowsCare.publish);
  const pauseWorkflow = useMutation(api.workflowsCare.pause);
  const holdWorkflow = useMutation(api.workflowsCare.hold);
  const stopWorkflow = useMutation(api.workflowsCare.stop);
  const resumeWorkflow = useMutation(api.workflowsCare.resume);
  const removeWorkflow = useMutation(api.workflowsCare.remove);
  const editing = useRun();
  const testing = useRun();
  const publishing = useRun();
  const running = useRun();
  const now = useNow();

  const base = data.draft?.settings ?? data.live.settings;
  const [graph, setGraph] = useState<BuilderGraph>(() => COMPLAINT_SPEC.toGraph(base));
  const [result, setResult] = useState<(TestResult & { draftVersion: number | null }) | null>(null);
  const [note, setNote] = useState("");
  const read = readComplaintGraph(graph);
  const shown = read.settings ?? base;
  const dirty = read.settings === null || !same(read.settings, base);
  const leave = useUnsavedWarning(data.canEdit && dirty, undefined, "the complaint workflow draft");
  const changes = complaintChanges(data.live.settings, shown);
  const flow = complaintFlow({ settings: shown, intakeAutomatic: data.facts.intakeAutomatic, updatesAutomatic: data.facts.updatesAutomatic });
  const changed = [...new Set(changes.flatMap((change) => COMPLAINT_FIELD_STEPS[change.field]))];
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
  const typical = (freshRun?.runs ?? stored?.cases ?? []).find((run) => run.scenario === "review_runs_long");
  const approvals = [
    ...(data.facts.intakeAutomatic ? [] : ["Each acknowledgment still waits for your approval: Acknowledge a complaint asks you first (Permissions)."]),
    ...(data.facts.updatesAutomatic ? [] : ["Each check-in still waits for you to send it: Send a promised update asks you first (Permissions)."]),
  ];

  return (
    <div className="grid gap-5">
      {leave}
      <Panel
        title="Handle a client’s complaint"
        action={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant={data.enabled ? "success" : "outline"} size="sm">
              {data.paused ? offLabel(data.paused) : data.enabled ? (data.live.revision > 0 ? `Live · revision ${data.live.revision}` : "Live · your Playbook timing") : "Not switched on yet"}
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
            When a client reports a problem, Care says sorry, opens the review Quality and Retention run, and keeps the client updated while it runs. When each update is promised, and how many check-ins Care sends before it comes to you, is up to you. It runs on Care’s own messages and permissions; this only sets the timing.
          </p>
          {!data.enabled ? <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">Selestial switches Workflows on for your company when your rollout starts. Until then you can draft and test here, and Care keeps updating clients on the interval in Voice &amp; timing.</p> : null}
          {data.draft?.stale ? (
            <div role="status" className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2.5 text-sm text-strong">
              <p>What is live changed since this draft started: it was published, or the update interval changed in Voice &amp; timing. Your draft keeps its own values; the changes below are measured against what is live now.</p>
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
              spec={COMPLAINT_SPEC}
              graph={graph}
              onChange={setGraph}
              canEdit={data.canEdit}
              notes={{
                ...(data.facts.intakeAutomatic ? {} : { acknowledge: "Waits for your approval: Acknowledge a complaint asks you first." }),
                ...(data.facts.updatesAutomatic ? {} : { check_in: "Waits for you to send it: Send a promised update asks you first." }),
              }}
              problems={read.problems}
              fields={(node, set, words) => <ComplaintStepFields node={node} set={set} title={words.title} canEdit={data.canEdit} />}
            />
            <p className="text-xs text-muted-foreground">Each wait is from 1 hour to 3 days; up to 6 check-ins. The Owner’s check on a serious concern is due within 1 to 24 hours.</p>
            <FormError message={editing.error} />
            {data.canEdit ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" size="sm" loading={editing.busy} disabled={!dirty || read.settings === null}>
                  {data.draft ? "Save draft" : "Start a draft"}
                </Button>
                {dirty ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setGraph(COMPLAINT_SPEC.toGraph(base))}>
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
            <WorkflowView listOnly flow={flow} label="Complaint handling" changed={changed} />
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
            Walks a made-up client’s complaint through the same rules Care uses, on a pretend clock: a review that runs long, one that finishes, photos sent during the review, a serious concern, a return offer due during the review, STOP, and you taking over. Nothing is sent, opened or charged, and no real client is involved.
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
                affects={["Complaints Care acknowledges from now on"]}
                inFlight="Complaints already acknowledged keep the schedule they were acknowledged under."
                communication={[]}
                audience="customers"
                cost={{ label: "Texts for a review that runs long", cents: typical ? typical.costCents : null, note: typical ? `${typical.texts} ${typical.texts === 1 ? "text" : "texts"}, the acknowledgment included, at today’s rates. The test itself cost nothing.` : "Run the test to see an estimate." }}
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
                  {publishing.busy ? "Publishing…" : "Publishing sends nothing to anyone. Care uses it from the next complaint it acknowledges."}
                </span>
              </div>
            </form>
          </Panel>
        ) : (
          <p className="rounded-xl white-box px-4 py-3 text-sm text-muted-foreground">Only the Owner publishes. Your saved and tested draft is waiting for them here.</p>
        )
      ) : published ? (
        <p role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm text-strong">
          Revision {published} is live. Care uses it from the next complaint it acknowledges.
        </p>
      ) : null}

      <Panel title="Recent complaints">
        {data.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No complaint has been acknowledged under a published revision yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.recent.map((row) => {
              const status = STATUS[row.status] ?? { label: row.status, tone: "neutral" as const };
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <StatusPill tone={status.tone} label={status.label} />
                  <span className="text-strong">
                    {row.client}: {row.checkIns} of {row.of} {row.of === 1 ? "check-in" : "check-ins"} sent
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Reported {whenLabel(row.openedAt, now || row.openedAt, timezone)} · revision {row.revision}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <RunningControls
        agent="Care"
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

      <WorkflowResults workflow="complaint_handling" liveRevision={data.live.revision} show={data.canEdit} />

      <WorkflowTests workflow="complaint_handling" show={data.canEdit} />

      <Panel title="Revisions">
        <RevisionList
          revisions={data.revisions}
          liveRevision={data.live.revision}
          enabled={data.enabled}
          canRestore={data.canEdit}
          disabled={editing.busy || dirty}
          timezone={timezone}
          empty="Nothing published yet. Care updates clients on the interval in Voice & timing."
          onRestore={(revision) => void editing.run(() => restoreRevision({ companyId, revision, expectedVersion: draftVersion }))}
        />
      </Panel>
    </div>
  );
}
