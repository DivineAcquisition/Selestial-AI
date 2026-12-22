/**
 * The records every Selestial workflow shares (lib/workflows/schema.ts): one draft per company and workflow, its
 * Test runs and its published revisions. Each workflow brings its own definition (what is live, how a draft is
 * checked, what a change is in the owner's words); the rules about drafts, tests and publishing are the same for
 * all of them and live here:
 *
 *  - a save names the draft version it was made on, so two people never overwrite each other;
 *  - a draft remembers the live settings it started from, and is "stale" once those change elsewhere;
 *  - a Test run is bound to the draft version and the exact settings it ran on;
 *  - publishing needs the reviewed version, a draft that is not stale, a passing run of exactly it, and a change.
 *
 * Nothing here sends, schedules or changes how an agent works: a workflow's own publish writes its settings.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { MemberAccess } from "../builders";
import { notFound, userError } from "../errors";
import { byMember, recordEvent } from "../events";
import { optionalText } from "../text";
import type { WorkflowKey } from "./schema";

type Ctx = QueryCtx | MutationCtx;

export type Change = { field: string; label: string; before: string; after: string; steps: string[] };

export type WorkflowDef<S, C = Doc<"companies">> = {
  key: WorkflowKey;
  /** What is live now, read from the settings the agent uses. */
  live: (company: C) => { settings: S; revision: number };
  /** Validates a draft; throws the words a person reads. */
  checked: (settings: S) => S;
  fingerprint: (settings: S) => string;
  changes: (before: S, after: S) => Change[];
  /**
   * The work under way on a published revision, which finishes on it whatever happens next (pause, delete, a new
   * revision). Counted from the agent's own open records, at most IN_FLIGHT_LIMIT of them.
   */
  inFlight: (ctx: Ctx, companyId: Id<"companies">) => Promise<InFlight>;
};

/** How far the count of work under way reads: past this, "more than". */
export const IN_FLIGHT_LIMIT = 200;

/** The work under way on a published revision: how many, whether there are more, what it is ("3 covers"), and in words. */
export type InFlight = { count: number; more: boolean; what: string; words: string };

/** In-flight work from the open records read (at most IN_FLIGHT_LIMIT + 1) and the ones pinned to a revision. */
export function inFlightOf(read: number, pinned: number, noun: { one: string; many: string }): InFlight {
  const more = read > IN_FLIGHT_LIMIT;
  const count = Math.min(pinned, IN_FLIGHT_LIMIT);
  const one = count === 1 && !more;
  const what = `${more ? `More than ${count}` : count === 0 ? "No" : count} ${one ? noun.one : noun.many}`;
  const words =
    count === 0 && !more
      ? `No ${noun.many} are running under a published revision now.`
      : `${what} ${one ? "is" : "are"} running under a published revision and will finish on it.`;
  return { count, more, what, words };
}

export type StoredCase = Doc<"workflowTestRuns">["cases"][number];

/** A row's settings, as the workflow named by its key stores them. Rows are always read by key, so the shape is known. */
export function settingsOf<S>(row: { settings: unknown }): S {
  return row.settings as S;
}

export async function draftOf(ctx: Ctx, companyId: Id<"companies">, key: WorkflowKey): Promise<Doc<"workflowDrafts"> | null> {
  return ctx.db
    .query("workflowDrafts")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("workflowKey", key))
    .unique();
}

export async function latestRuns(ctx: Ctx, companyId: Id<"companies">, key: WorkflowKey, take: number): Promise<Doc<"workflowTestRuns">[]> {
  return ctx.db
    .query("workflowTestRuns")
    .withIndex("by_company_key_at", (q) => q.eq("companyId", companyId).eq("workflowKey", key))
    .order("desc")
    .take(take);
}

export async function memberName(ctx: Ctx, id: Id<"members"> | undefined): Promise<string | null> {
  return id ? ((await ctx.db.get(id))?.name ?? null) : null;
}

export function runSummary(run: Doc<"workflowTestRuns">) {
  return { id: run._id, at: run.at, passed: run.passed, fingerprint: run.fingerprint, draftVersion: run.draftVersion ?? null, cases: run.cases };
}

/** What every workflow screen shows about its records: live, the draft and its changes, the last Test run, the revisions. */
export async function workflowState<S>(ctx: Ctx, company: Doc<"companies">, def: WorkflowDef<S>) {
  const live = def.live(company);
  const [draft, runs, revisions, inFlight] = await Promise.all([
    draftOf(ctx, company._id, def.key),
    latestRuns(ctx, company._id, def.key, 1),
    ctx.db
      .query("workflowRevisions")
      .withIndex("by_company_key_revision", (q) => q.eq("companyId", company._id).eq("workflowKey", def.key))
      .order("desc")
      .take(20),
    def.inFlight(ctx, company._id),
  ]);
  const liveFingerprint = def.fingerprint(live.settings);
  const lastRun = runs[0] ?? null;
  const pause = pauseOf(company, def.key);
  return {
    key: def.key,
    live: { ...live, fingerprint: liveFingerprint },
    paused: pause ? { revision: pause.revision, at: pause.at, by: await memberName(ctx, pause.by), held: pause.held === true, stopped: pause.stopped ?? null } : null,
    inFlight: pause?.held && inFlight.count > 0 ? { ...inFlight, words: `${inFlight.what} ${inFlight.count === 1 && !inFlight.more ? "is" : "are"} ${pause.stopped ? "being ended" : "on hold"}.` } : inFlight,
    draft: draft
      ? {
          settings: settingsOf<S>(draft),
          version: draft.version,
          origin: draft.origin,
          restoredFrom: draft.restoredFrom ?? null,
          updatedAt: draft.updatedAt,
          updatedBy: await memberName(ctx, draft.updatedBy),
          // Live changed since the draft started (published elsewhere, or set in the agent's own settings).
          stale: draft.basedOn.fingerprint !== liveFingerprint,
          changes: def.changes(live.settings, settingsOf<S>(draft)),
          fingerprint: def.fingerprint(settingsOf<S>(draft)),
        }
      : null,
    lastRun: lastRun ? { ...runSummary(lastRun), matchesDraft: draft !== null && lastRun.draftId === draft._id && lastRun.draftVersion === draft.version, matchesLive: lastRun.fingerprint === liveFingerprint } : null,
    revisions: await Promise.all(
      revisions.map(async (row) => ({ revision: row.revision, publishedAt: row.publishedAt, by: await memberName(ctx, row.publishedBy), changes: row.changes, note: row.note ?? null, restoredFrom: row.restoredFrom ?? null, settings: settingsOf<S>(row) })),
    ),
  };
}

/** Saves a draft on top of the version the person had open. The live workflow is untouched. */
export async function writeDraft<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, settings: S, input: { expectedVersion: number | null; origin: "edit" | "restore" | "chat"; restoredFrom?: number }): Promise<number> {
  const checked = def.checked(settings);
  const existing = await draftOf(ctx, ctx.companyId, def.key);
  const live = def.live(ctx.company);
  const now = Date.now();
  // Two people editing at once: the second save is refused rather than silently replacing the first.
  if ((existing?.version ?? null) !== input.expectedVersion) {
    throw userError(existing ? `${(await memberName(ctx, existing.updatedBy)) ?? "Someone"} saved this draft since you opened it. Reload it to see their change before you save.` : "This draft was discarded since you opened it. Start again from what is live.");
  }
  // The schema checks the settings' shape against every workflow's; the definition has already checked this one's.
  const stored = checked as Doc<"workflowDrafts">["settings"];
  let version = 1;
  if (existing) {
    version = existing.version + 1;
    await ctx.db.patch(existing._id, { settings: stored, version, origin: input.origin, restoredFrom: input.restoredFrom, updatedBy: ctx.member._id, updatedAt: now });
  } else {
    await ctx.db.insert("workflowDrafts", {
      companyId: ctx.companyId,
      workflowKey: def.key,
      settings: stored,
      basedOn: { revision: live.revision, fingerprint: def.fingerprint(live.settings) },
      version,
      origin: input.origin,
      restoredFrom: input.restoredFrom,
      createdBy: ctx.member._id,
      createdAt: now,
      updatedBy: ctx.member._id,
      updatedAt: now,
    });
  }
  await recordEvent(ctx, { companyId: ctx.companyId, type: input.origin === "restore" ? "workflow.draft_restored" : "workflow.draft_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, version, ...(input.restoredFrom ? { restoredFrom: input.restoredFrom } : {}) } });
  return version;
}

/** Throws the draft away. What is live stays as it is. */
export async function discardDraft(ctx: MutationCtx & MemberAccess, key: WorkflowKey, expectedVersion: number): Promise<null> {
  const draft = await draftOf(ctx, ctx.companyId, key);
  if (!draft) return null;
  if (draft.version !== expectedVersion) throw userError("Someone saved this draft since you opened it. Reload it before you discard it.");
  await ctx.db.delete(draft._id);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.draft_discarded", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: key, version: draft.version } });
  return null;
}

/**
 * Live changed since the draft started. The person has seen the difference and keeps their draft on top of what is
 * live now: the draft's settings stay, its starting point becomes today's live settings, and a new test is needed.
 */
export async function keepDraftOnLive<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedVersion: number): Promise<{ version: number }> {
  const draft = await draftOf(ctx, ctx.companyId, def.key);
  if (!draft || draft.version !== expectedVersion) throw userError("This draft changed since you opened it. Reload it first.");
  const live = def.live(ctx.company);
  await ctx.db.patch(draft._id, { basedOn: { revision: live.revision, fingerprint: def.fingerprint(live.settings) }, version: draft.version + 1, updatedBy: ctx.member._id, updatedAt: Date.now() });
  return { version: draft.version + 1 };
}

/** Starts a draft from an earlier revision. Nothing goes live until it is tested and published. */
export async function restoreRevision<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, revision: number, expectedVersion: number | null): Promise<{ version: number }> {
  const row = await ctx.db
    .query("workflowRevisions")
    .withIndex("by_company_key_revision", (q) => q.eq("companyId", ctx.companyId).eq("workflowKey", def.key).eq("revision", revision))
    .unique();
  if (!row) notFound();
  return { version: await writeDraft(ctx, def, settingsOf<S>(row), { expectedVersion, origin: "restore", restoredFrom: row.revision }) };
}

/** The settings a Test run is asked for: the draft at the version the person had open, or with none, what is live. */
export async function settingsToTest<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, draftVersion: number | null): Promise<{ settings: S; draft: Doc<"workflowDrafts"> | null }> {
  const draft = await draftOf(ctx, ctx.companyId, def.key);
  if (draftVersion !== null && draft?.version !== draftVersion) throw userError("This draft changed since you opened it. Reload it, then run the test again.");
  return draft && draftVersion !== null ? { settings: settingsOf<S>(draft), draft } : { settings: def.live(ctx.company).settings, draft: null };
}

/** Keeps a Test run's result, bound to the settings and draft version it ran on. */
export async function recordRun<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, settings: S, draft: Pick<Doc<"workflowDrafts">, "_id" | "version"> | null, cases: StoredCase[]): Promise<{ runId: Id<"workflowTestRuns">; passed: boolean }> {
  const passed = cases.every((row) => row.passed);
  const runId = await ctx.db.insert("workflowTestRuns", {
    companyId: ctx.companyId,
    workflowKey: def.key,
    settings: settings as Doc<"workflowTestRuns">["settings"],
    fingerprint: def.fingerprint(settings),
    ...(draft ? { draftId: draft._id, draftVersion: draft.version } : {}),
    cases,
    passed,
    by: ctx.member._id,
    at: Date.now(),
  });
  return { runId, passed };
}

/**
 * Everything publishing checks before a workflow writes its settings: the reviewed draft version, a draft that is
 * not stale, a passing Test run of exactly these settings and this version, and an actual change. Returns what the
 * workflow writes and the revision number it gets.
 */
export async function publishable<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, draftVersion: number) {
  const draft = await draftOf(ctx, ctx.companyId, def.key);
  if (!draft) throw userError("There is no draft to publish.");
  if (draft.version !== draftVersion) throw userError("The draft changed since you reviewed it. Review the latest version, then publish.");
  const live = def.live(ctx.company);
  if (draft.basedOn.fingerprint !== def.fingerprint(live.settings)) throw userError("What is live changed since this draft started. Review the difference and keep your draft on top of it, or reload, before you publish.");
  const settings = def.checked(settingsOf<S>(draft));
  const print = def.fingerprint(settings);
  // The Test run must be of this very draft version and these settings: any save, restore or rebase needs a new one.
  const run = (await latestRuns(ctx, ctx.companyId, def.key, 10)).find((row) => row.draftId === draft._id && row.draftVersion === draft.version && row.fingerprint === print);
  if (!run) throw userError("Run the test on this draft before you publish it.");
  if (!run.passed) throw userError("The last test of this draft didn't pass. Fix what it found and test again.");
  const changes = def.changes(live.settings, settings);
  if (changes.length === 0) throw userError("This draft is the same as what is live, so there is nothing to publish.");
  const latest = await ctx.db
    .query("workflowRevisions")
    .withIndex("by_company_key_revision", (q) => q.eq("companyId", ctx.companyId).eq("workflowKey", def.key))
    .order("desc")
    .first();
  return { draft, live, settings, run, changes, revision: Math.max(latest?.revision ?? 0, live.revision) + 1 };
}

/** Records a published revision, removes the draft and tells the company's history. Call after writing the settings. */
export async function recordRevision<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, input: { revision: number; settings: S; changes: Change[]; draft: Doc<"workflowDrafts">; runId: Id<"workflowTestRuns">; note?: string }): Promise<void> {
  await ctx.db.insert("workflowRevisions", {
    companyId: ctx.companyId,
    workflowKey: def.key,
    revision: input.revision,
    settings: input.settings as Doc<"workflowRevisions">["settings"],
    changes: input.changes.map((row) => ({ label: row.label, before: row.before, after: row.after })),
    note: optionalText(input.note, "The note", 500),
    publishedBy: ctx.member._id,
    publishedAt: Date.now(),
    testRunId: input.runId,
    restoredFrom: input.draft.restoredFrom,
  });
  await ctx.db.delete(input.draft._id);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.published", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision: input.revision, changed: input.changes.map((row) => row.field).join(",") } });
}

// ── Running work: pause, resume and delete (docs/workflows/08-running-work.md) ──────────────────────────

/** The company's pause of this workflow, if it paused it. */
export function pauseOf(company: Pick<Doc<"companies">, "pausedWorkflows">, key: WorkflowKey) {
  return (company.pausedWorkflows ?? []).find((row) => row.key === key) ?? null;
}

/** The published revision a control acts on, checked against the one the person or agent read. */
export function publishedRevision<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number): number {
  const live = def.live(ctx.company);
  if (live.revision === 0) throw userError("This workflow isn't published, so there is nothing running to change. The agent follows its Playbook.");
  if (live.revision !== expectedRevision) throw userError(`Revision ${live.revision} was published since this was read. Look at it again before you change it.`);
  return live.revision;
}

/**
 * Pauses a published workflow. New work follows the agent's Playbook as if nothing were published; work already
 * started keeps the revision it started under. The rule stays stored, so resuming brings back exactly it.
 */
export async function pauseWorkflow<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number): Promise<{ revision: number }> {
  const revision = publishedRevision(ctx, def, expectedRevision);
  const was = pauseOf(ctx.company, def.key);
  if (was) throw userError(was.stopped ? "This workflow is stopped, so new work already follows the Playbook." : was.held ? "This workflow is on hold, so new work already follows the Playbook." : "This workflow is already paused.");
  await ctx.db.patch(ctx.companyId, { pausedWorkflows: [...(ctx.company.pausedWorkflows ?? []), { key: def.key, revision, at: Date.now(), by: ctx.member._id }] });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.paused", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision } });
  return { revision };
}

/** Resumes a paused workflow: the revision that was published and approved applies to new work again. Nothing new is published. */
export async function resumeWorkflow<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number, workflowsOn: boolean): Promise<{ revision: number }> {
  const revision = publishedRevision(ctx, def, expectedRevision);
  const pause = pauseOf(ctx.company, def.key);
  if (!pause) throw userError("This workflow isn't paused, on hold or stopped.");
  if (!workflowsOn) throw userError("Workflows aren't switched on for your company yet, so a resumed workflow would still not run. Selestial switches them on when your rollout starts.");
  await ctx.db.patch(ctx.companyId, { pausedWorkflows: (ctx.company.pausedWorkflows ?? []).filter((row) => row.key !== def.key) });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.resumed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision } });
  return { revision };
}

/**
 * Deletes a published workflow: its rule is removed, so new work follows the agent's Playbook, and its draft goes.
 * Work already started keeps the revision it started under. Every published revision stays in the history, so one
 * can be restored as a draft, tested and published again; revision numbers carry on from the last one.
 */
export async function deleteWorkflow<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number, clear: Partial<Pick<Doc<"companies">, "coverRule" | "quoteRule" | "applicationReminderRule" | "complaintRule" | "returnOfferRule">>): Promise<{ revision: number }> {
  const revision = publishedRevision(ctx, def, expectedRevision);
  // Deleting lets work already started finish. What is on hold needs a clear answer first: carry on, or end.
  if (pauseOf(ctx.company, def.key)?.held) throw userError("This workflow is on hold. Resume it to let the work on hold carry on, or stop it to end that work. Then delete it.");
  const draft = await draftOf(ctx, ctx.companyId, def.key);
  await ctx.db.patch(ctx.companyId, { ...clear, pausedWorkflows: (ctx.company.pausedWorkflows ?? []).filter((row) => row.key !== def.key) });
  if (draft) await ctx.db.delete(draft._id);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.deleted", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision, ...(draft ? { draftVersion: draft.version } : {}) } });
  return { revision };
}
