"use client";

/**
 * Selestial Workflows › "Invite former customers back" (docs/workflows/13-return-offers.md), in Retention's Playbook.
 * What is live, a draft built on the canvas from Retention's own steps and what it changes on the map, the Test run
 * with every step and the text a former customer would read, the Owner's review and publish, the revisions and the
 * latest offers prepared under a published revision. Everything here reads and writes through
 * convex/workflowsRetention.ts; the screen decides nothing the backend does not check again. Publishing never approves
 * a message: every offer, and the one follow-up, waits for a person in Approvals.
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
import { Skeleton } from "@/components/ui/skeleton";
import type { BuilderGraph, BuilderNode, Config } from "@/lib/app/builder/model";
import { RETURN_OFFER_SPEC } from "@/lib/app/builder/returnOffers";
import { whenLabel } from "@/lib/app/format";
import { returnOfferFlow } from "@/lib/app/return-offer-flow";

import { api } from "../../../../../convex/_generated/api";
import { RETURN_OFFER_LIMITS, type ReturnOfferSettings } from "../../../../../convex/lib/retention/returnOfferRule";
import { RETURN_OFFER_FIELD_STEPS, returnOfferChanges } from "../../../../../convex/lib/workflows/returnOffers";

type Data = FunctionReturnType<typeof api.workflowsRetention.returnOffers>;
type TestResult = FunctionReturnType<typeof api.workflowsRetention.testRun>;

/** The settings the builder describes, or what is wrong with it, in the words a person reads. */
export function readReturnOfferGraph(graph: BuilderGraph): { settings: ReturnOfferSettings | null; problems: string[] } {
  const compiled = RETURN_OFFER_SPEC.compile(graph);
  return compiled.value ? { settings: compiled.value, problems: [] } : { settings: null, problems: compiled.problems };
}

const L = RETURN_OFFER_LIMITS;

/** One step's own settings in the builder. */
function ReturnOfferStepFields({ node, set, canEdit }: { node: BuilderNode; set: (patch: Config) => void; canEdit: boolean }) {
  if (node.type === "daily") {
    return (
      <span className="grid gap-2 text-sm text-muted-foreground">
        <span className="flex flex-wrap items-center gap-2">
          <NumberField value={String(node.config.afterDays ?? "")} onChange={(text) => set({ afterDays: text })} min={L.minAfter} max={L.maxAfter} disabled={!canEdit} className="w-24" aria-label="Days after their last service" />
          days after their last service
        </span>
        <span className="flex flex-wrap items-center gap-2">
          Up to
          <NumberField value={String(node.config.perWeek ?? "")} onChange={(text) => set({ perWeek: text })} min={L.minPerWeek} max={L.maxPerWeek} disabled={!canEdit} className="w-24" aria-label="Offers a week" />
          offers a week
        </span>
      </span>
    );
  }
  if (node.type === "wait") {
    return (
      <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <NumberField value={String(node.config.days ?? "")} onChange={(text) => set({ days: text })} min={L.minFollowUp} max={L.maxFollowUp} disabled={!canEdit} className="w-24" aria-label="Days with no answer before the follow-up" />
        days with no answer
      </span>
    );
  }
  if (node.type === "offer") return <p className="text-xs text-muted-foreground">“Hi Sam, this is your company. It’s been a while since your last visit. If you’d like us back, reply here and we’ll find a time that works for you.” No price, discount or anything free.</p>;
  if (node.type === "follow_up") return <p className="text-xs text-muted-foreground">“One more note: if you’d like us back, just reply here. If not, there’s no need to answer and we won’t write about this again.”</p>;
  return null;
}

const same = (a: ReturnOfferSettings, b: ReturnOfferSettings) => a.afterDays === b.afterDays && a.perWeek === b.perWeek && a.followUpDays === b.followUpDays;

/** What the workflow always does, whatever the owner sets. */
const ALWAYS = [
  "Every offer, and the follow-up, waits for your approval in Approvals. Publishing this workflow approves no message.",
  "Invites only former customers Retention may contact for marketing, with a completed service on record, no open concern or complaint and no offer in the last 90 days. Anyone who chose to cancel is left to you.",
  "Names no price, discount or anything free, and holds an offer while a concern or complaint is open.",
  "Stops at once when they answer, book or ask not to be contacted. Never more than one follow-up.",
];

const OUTCOME: Outcomes = {
  returned: { label: "Came back", tone: "done" },
  replied: { label: "Comes to you", tone: "attention" },
  no_answer: { label: "No answer", tone: "done" },
  declined: { label: "You declined", tone: "done" },
  held: { label: "Held for a concern", tone: "attention" },
  not_invited: { label: "Not invited yet", tone: "done" },
  left_to_you: { label: "Left to you", tone: "attention" },
};

const STATUS: Record<string, { label: string; tone: StatusTone }> = {
  needs_context: { label: "Preparing", tone: "working" },
  needs_attention: { label: "Waiting on you", tone: "attention" },
  action_underway: { label: "Sending", tone: "working" },
  waiting_on_customer: { label: "Waiting on them", tone: "working" },
  monitoring: { label: "Watching", tone: "working" },
  closed: { label: "Closed", tone: "neutral" },
};

export function ReturnOffersWorkflow() {
  const { companyId } = useCompany();
  const data = useQuery(api.workflowsRetention.returnOffers, { companyId });
  const [published, setPublished] = useState<number | null>(null);
  if (data === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  return <Workflow key={`${data.draft?.version ?? "live"}-${data.live.fingerprint}`} data={data} published={data.draft ? null : published} onPublished={setPublished} />;
}

function Workflow({ data, published, onPublished }: { data: Data; published: number | null; onPublished: (revision: number | null) => void }) {
  const { companyId, timezone } = useCompany();
  const saveDraft = useMutation(api.workflowsRetention.saveDraft);
  const discardDraft = useMutation(api.workflowsRetention.discardDraft);
  const keepDraftOnLive = useMutation(api.workflowsRetention.keepDraftOnLive);
  const restoreRevision = useMutation(api.workflowsRetention.restoreRevision);
  const testRun = useMutation(api.workflowsRetention.testRun);
  const publish = useMutation(api.workflowsRetention.publish);
  const pauseWorkflow = useMutation(api.workflowsRetention.pause);
  const holdWorkflow = useMutation(api.workflowsRetention.hold);
  const stopWorkflow = useMutation(api.workflowsRetention.stop);
  const resumeWorkflow = useMutation(api.workflowsRetention.resume);
  const removeWorkflow = useMutation(api.workflowsRetention.remove);
  const editing = useRun();
  const testing = useRun();
  const publishing = useRun();
  const running = useRun();
  const now = useNow();

  const base = data.draft?.settings ?? data.live.settings;
  const [graph, setGraph] = useState<BuilderGraph>(() => RETURN_OFFER_SPEC.toGraph(base));
  const [result, setResult] = useState<(TestResult & { draftVersion: number | null }) | null>(null);
  const [note, setNote] = useState("");
  const read = readReturnOfferGraph(graph);
  const shown = read.settings ?? base;
  const dirty = read.settings === null || !same(read.settings, base);
  const leave = useUnsavedWarning(data.canEdit && dirty, undefined, "the return offer workflow draft");
  const changes = returnOfferChanges(data.live.settings, shown);
  const flow = returnOfferFlow({ settings: shown, quietDays: data.quietDays });
  const changed = [...new Set(changes.flatMap((change) => RETURN_OFFER_FIELD_STEPS[change.field]))];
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
  const typical = (freshRun?.runs ?? stored?.cases ?? []).find((run) => run.scenario === "no_answer");
  const approvals = ["Every return offer, and the follow-up, waits for your approval in Approvals, whatever “Send a return offer to an eligible former customer” is set to in Permissions."];

  return (
    <div className="grid gap-5">
      {leave}
      <Panel
        title="Invite former customers back"
        action={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge variant={data.enabled ? "success" : "outline"} size="sm">
              {data.paused ? offLabel(data.paused) : data.enabled ? (data.live.revision > 0 ? `Live · revision ${data.live.revision}` : "Not published") : "Not switched on yet"}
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
            Once a day, Retention looks for former customers who haven’t had a service in a while and prepares a short return offer for each, for you to approve. Who is invited, how many a week, and whether one follow-up goes when nobody answers are up to you. {data.facts.eligibleNow} former {data.facts.eligibleNow === 1 ? "customer is" : "customers are"} eligible today.
          </p>
          {!data.enabled ? <p className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">Selestial switches Workflows on for your company when your rollout starts. Until then you can draft and test here, and you write each return offer yourself in Re-engagement.</p> : null}
          {data.draft?.stale ? (
            <div role="status" className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2.5 text-sm text-strong">
              <p>What is live changed since this draft started: it was published or restored. Your draft keeps its own values; the changes below are measured against what is live now.</p>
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
              spec={RETURN_OFFER_SPEC}
              graph={graph}
              onChange={setGraph}
              canEdit={data.canEdit}
              notes={{ approve: "Every offer waits for your approval, whatever the permission says.", follow_up: "Also waits for your approval." }}
              problems={read.problems}
              fields={(node, set) => <ReturnOfferStepFields node={node} set={set} canEdit={data.canEdit} />}
            />
            <p className="text-xs text-muted-foreground">From 30 to 365 days after their last service, up to 25 offers a week. The follow-up comes 3 to 30 days after the offer, or not at all: take the Wait and the follow-up off.</p>
            <FormError message={editing.error} />
            {data.canEdit ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" size="sm" loading={editing.busy} disabled={!dirty || read.settings === null}>
                  {data.draft ? "Save draft" : "Start a draft"}
                </Button>
                {dirty ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setGraph(RETURN_OFFER_SPEC.toGraph(base))}>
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
            <WorkflowView listOnly flow={flow} label="Return offers" changed={changed} />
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
            Walks a made-up former customer through the same rules Retention uses, on a pretend clock: not gone long enough yet, no answer, a reply, a booking, a complaint open at approval, an offer you decline, and someone who chose to cancel. Nothing is sent, prepared or charged, and no real customer is involved.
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
                affects={["Return offers Retention prepares from now on"]}
                inFlight="Offers already prepared keep the follow-up they were prepared under."
                communication={[]}
                audience="customers"
                cost={{ label: "Texts for one former customer who doesn’t answer", cents: typical ? typical.costCents : null, note: typical ? `${typical.texts} ${typical.texts === 1 ? "text" : "texts"}, the follow-up included, at today’s rates, once you approve them. The test itself cost nothing.` : "Run the test to see an estimate." }}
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
                  {publishing.busy ? "Publishing…" : "Publishing sends nothing to anyone. Retention prepares offers from its next daily look, each for your approval."}
                </span>
              </div>
            </form>
          </Panel>
        ) : (
          <p className="rounded-xl white-box px-4 py-3 text-sm text-muted-foreground">Only the Owner publishes. Your saved and tested draft is waiting for them here.</p>
        )
      ) : published ? (
        <p role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-3 text-sm text-strong">
          Revision {published} is live. Retention prepares offers from its next daily look, each for your approval.
        </p>
      ) : null}

      <Panel title="Recent offers">
        {data.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No offer has been prepared under a published revision yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.recent.map((row) => {
              const status = STATUS[row.status] ?? { label: row.status, tone: "neutral" as const };
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <StatusPill tone={status.tone} label={status.label} />
                  <span className="text-strong">
                    {row.customer}: {row.doing}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Prepared {whenLabel(row.openedAt, now || row.openedAt, timezone)} · revision {row.revision}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <RunningControls
        agent="Retention"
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

      <WorkflowResults workflow="return_offers" liveRevision={data.live.revision} show={data.canEdit} />

      <WorkflowTests workflow="return_offers" show={data.canEdit} />

      <Panel title="Revisions">
        <RevisionList
          revisions={data.revisions}
          liveRevision={data.live.revision}
          enabled={data.enabled}
          canRestore={data.canEdit}
          disabled={editing.busy || dirty}
          timezone={timezone}
          empty="Nothing published yet. You write each return offer yourself in Re-engagement."
          onRestore={(revision) => void editing.run(() => restoreRevision({ companyId, revision, expectedVersion: draftVersion }))}
        />
      </Panel>
    </div>
  );
}
