/**
 * Selestial Workflows (docs/workflows): read a workflow, keep a draft, test it, publish it, restore an earlier
 * revision. The first workflow is Dispatch's "Cover a cleaner callout". Publishing compiles the draft into the
 * settings Dispatch already reads; nothing here offers, texts or changes a visit itself.
 *
 * Who: Owners and Managers with operations access read, draft and test. Only the Owner publishes, as with every
 * other Dispatch rule, and only while Selestial staff have switched workflows on for the company.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { saveDispatchRules } from "./dispatchOps";
import { requireAdmin } from "./economics";
import { authorityFor } from "./lib/authority";
import { isInternalCompany } from "./intelligence/internal";
import { agentMayAct } from "./lib/billing/access";
import { companyQuery, staffMutation, staffQuery, workflowBuilders, type MemberAccess } from "./lib/builders";
import { readProfile } from "./lib/compliance/profile";
import { companySwitchOn, workflowsOn, workflowsStopped } from "./lib/dispatch/coverRule";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { mayWorkflow } from "./lib/workflows/powers";
import { COVERAGE_STATUSES } from "./lib/statuses";
import { optionalText } from "./lib/text";
import { testedCases, type WorkflowAuthoring } from "./lib/workflows/authoring";
import { CALLOUT, CALLOUT_LIMITS, calloutChanges, calloutNotes, calloutSettingsValidator, checkedCallout, FIELD_LABELS, fieldWords, fingerprint, liveCallout, toRule, type CalloutSettings } from "./lib/workflows/callout";
import { CALLOUT_CONTRACT } from "./lib/workflows/catalog";
import { calloutScenarios } from "./lib/workflows/scenarios";
import { workflowResults, WRITING_TASK, writingRunOf } from "./lib/workflows/custom/results";
import { longestWait, simulate, type Level, type Run } from "./lib/workflows/simulate";
import { holdWorkflow, resumeRunning, stopWorkflow } from "./lib/workflows/running";
import * as store from "./lib/workflows/store";

const { draftMutation, testMutation, publishMutation, controlMutation, resumeMutation, deleteMutation } = workflowBuilders();

/** The callout workflow's definition for the shared draft, test and publish records (lib/workflows/store.ts). */
const CALLOUT_DEF: store.WorkflowDef<CalloutSettings> = {
  key: CALLOUT,
  live: liveCallout,
  checked: checkedCallout,
  fingerprint,
  changes: calloutChanges,
  // Open cover requests that kept the rule in force when the place was lost.
  inFlight: async (ctx, companyId) => {
    const open = await ctx.db
      .query("coverageRequests")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "open"))
      .take(store.IN_FLIGHT_LIMIT + 1);
    return store.inFlightOf(open.length, open.filter((row) => row.rule).length, { one: "cover", many: "covers" });
  },
};

async function levelOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, action: string): Promise<Level> {
  const authority = await authorityFor(ctx, companyId, action);
  return authority.kind === "level" ? authority.level : "off";
}

/** The facts a Test run and the notes read from the company: its name, clock, permissions and quiet hours. */
async function companyFacts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">) {
  const [cover, urgentHire, broadcast, profile, care] = await Promise.all([
    levelOf(ctx, company._id, "dispatch.run_backup_coverage"),
    levelOf(ctx, company._id, "dispatch.request_urgent_hire"),
    levelOf(ctx, company._id, "dispatch.broadcast_offer"),
    readProfile(ctx, company._id),
    agentMayAct(ctx, company, "customer-care"),
  ]);
  const policy = company.dispatchPolicy ?? {};
  const quiet = profile.messaging.quietHours;
  return {
    levels: { cover, urgentHire, broadcast },
    broadcast: { enabled: policy.broadcastEnabled === true, size: policy.broadcastSize ?? 3 },
    quietHours: quiet ? { start: quiet.start, end: quiet.end } : undefined,
    careAvailable: care.ok,
  };
}

/** The most recent places lost under a published rule, and how each ended: the verified outcomes the screen leads with. */
async function recentOutcomes(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  const rows: Doc<"coverageRequests">[] = [];
  for (const status of COVERAGE_STATUSES) {
    rows.push(...(await ctx.db.query("coverageRequests").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)).order("desc").take(20)));
  }
  return rows
    .filter((row) => row.rule !== undefined)
    .sort((a, b) => b.openedAt - a.openedAt)
    .slice(0, 10)
    .map((row) => ({ id: row._id, jobId: row.jobId, status: row.status, openedAt: row.openedAt, resolvedAt: row.resolvedAt ?? null, revision: row.rule!.revision, careUpdate: row.careUpdateAt !== undefined }));
}

/**
 * Everything the "Cover a cleaner callout" screen shows: what is live, the draft and what it changes, the last Test
 * run and whether it still matches the draft, the revisions, and what the owner should know before publishing.
 */
export const callout = companyQuery({
  args: {},
  handler: async (ctx) => {
    const company = ctx.company;
    const [state, facts] = await Promise.all([store.workflowState(ctx, company, CALLOUT_DEF), companyFacts(ctx, company)]);
    const shown = state.draft?.settings ?? state.live.settings;
    return {
      ...state,
      enabled: workflowsOn(company),
      canPublish: mayWorkflow(ctx.member, ctx.role, "publish"),
      canEdit: mayWorkflow(ctx.member, ctx.role, "draft"),
      canTest: mayWorkflow(ctx.member, ctx.role, "test"),
      canControl: mayWorkflow(ctx.member, ctx.role, "control"),
      canResume: mayWorkflow(ctx.member, ctx.role, "resume"),
      canDelete: mayWorkflow(ctx.member, ctx.role, "delete"),
      levels: facts.levels,
      broadcast: facts.broadcast,
      notes: calloutNotes(shown, { coverLevel: facts.levels.cover, careAvailable: facts.careAvailable }),
      longestWaitMinutes: Math.round(longestWait(shown, 3) / 60_000),
      outcomes: await recentOutcomes(ctx, company._id),
    };
  },
});

/** Saves the draft. The live workflow is untouched until the Owner publishes. */
export const saveDraft = draftMutation({
  fullPlan: true,
  args: { settings: calloutSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, CALLOUT_DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

/** Throws the draft away. What is live stays as it is. */
export const discardDraft = draftMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, CALLOUT, args.expectedVersion),
});

/** Live changed since the draft started: keep the draft's settings on top of what is live now (a new test is needed). */
export const keepDraftOnLive = draftMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, CALLOUT_DEF, args.expectedVersion),
});

/** Starts a draft from an earlier revision. Nothing goes live until it is tested and published. */
export const restoreRevision = draftMutation({
  fullPlan: true,
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, CALLOUT_DEF, args.revision, args.expectedVersion),
});

/**
 * Pauses the published workflow (docs/workflows/08-running-work.md): new work follows the agent's Playbook; work
 * already started keeps its revision. Named with the live revision the person saw.
 */
export const pause = controlMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.pauseWorkflow(ctx, CALLOUT_DEF, args.expectedRevision),
});

/** Puts the workflow on hold: new work follows the Playbook, and work already started waits until it is resumed (lib/workflows/running.ts). */
export const hold = controlMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => holdWorkflow(ctx, CALLOUT_DEF, args.expectedRevision),
});

/** Stops the workflow: new work follows the Playbook, and work already started under it ends now. */
export const stop = controlMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => stopWorkflow(ctx, CALLOUT_DEF, args.expectedRevision),
});

/** Resumes the paused workflow: the revision already published applies to new work again. */
export const resume = resumeMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => resumeRunning(ctx, CALLOUT_DEF, args.expectedRevision, workflowsOn(ctx.company)),
});

/** Deletes the published workflow: the agent follows its Playbook for new work; the revisions stay in the history. */
export const remove = deleteMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.deleteWorkflow(ctx, CALLOUT_DEF, args.expectedRevision, { coverRule: undefined }),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
export async function runTests(ctx: MutationCtx & MemberAccess, settings: CalloutSettings, draft: Pick<Doc<"workflowDrafts">, "_id" | "version"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const scenarios = calloutScenarios({ companyName: ctx.company.name, timezone: ctx.company.timezone, levels: facts.levels, broadcast: facts.broadcast, quietHours: facts.quietHours });
  const runs: Run[] = scenarios.map((scenario) => simulate(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, segments: run.segments, costCents: run.costCents }));
  const { runId, passed } = await store.recordRun(ctx, CALLOUT_DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/** 0 means "no limit" in a chat request, so a model can say it without a null. */
const orNone = (value: unknown, current: number | null): number | null => (value === undefined ? current : value === 0 ? null : (value as number));

/**
 * "Cover a cleaner callout" for chat (lib/workflows/authoring.ts): the same checks, notes and Test run as the screen.
 * A request changes only the settings it names.
 */
export const CALLOUT_AUTHORING: WorkflowAuthoring<CalloutSettings> = {
  def: CALLOUT_DEF,
  contract: CALLOUT_CONTRACT,
  name: "callout_cover",
  agentName: "Dispatch",
  href: "/app/agents/dispatch/playbook#workflows",
  fullPlan: true,
  words: (settings) => (["withinHours", "offerMinutes", "maxAttempts", "careUpdate"] as const).map((field) => ({ label: FIELD_LABELS[field], value: fieldWords(field, settings) })),
  edit: {
    withinHours: { type: "number", integer: true, optional: true, min: 0, max: CALLOUT_LIMITS.withinHours.max, description: `Run the cover steps only for drop-outs this many hours or less before the visit (${CALLOUT_LIMITS.withinHours.min} to ${CALLOUT_LIMITS.withinHours.max}); earlier drop-outs are offered like any open visit. 0: every drop-out.` },
    offerMinutes: { type: "number", integer: true, optional: true, min: CALLOUT_LIMITS.offerMinutes.min, max: CALLOUT_LIMITS.offerMinutes.max, description: `Minutes each cleaner has to answer a cover offer (${CALLOUT_LIMITS.offerMinutes.min} to ${CALLOUT_LIMITS.offerMinutes.max}).` },
    maxAttempts: { type: "number", integer: true, optional: true, min: 0, max: CALLOUT_LIMITS.maxAttempts.max, description: `Different cleaners asked before the owner is alerted (${CALLOUT_LIMITS.maxAttempts.min} to ${CALLOUT_LIMITS.maxAttempts.max}). 0: everyone eligible.` },
    careUpdate: { type: "boolean", optional: true, description: "Care drafts an update for the customer once cover is confirmed, for a person to review and send." },
  },
  apply: (current, input) => ({
    offerMinutes: input.offerMinutes === undefined ? current.offerMinutes : (input.offerMinutes as number),
    withinHours: orNone(input.withinHours, current.withinHours),
    maxAttempts: orNone(input.maxAttempts, current.maxAttempts),
    careUpdate: input.careUpdate === undefined ? current.careUpdate : input.careUpdate === true,
  }),
  notes: async (ctx, company, settings) => {
    const facts = await companyFacts(ctx, company);
    return calloutNotes(settings, { coverLevel: facts.levels.cover, careAvailable: facts.careAvailable });
  },
  test: async (ctx, settings, draft) => {
    const result = await runTests(ctx, settings, draft);
    return { passed: result.passed, cases: testedCases(result.runs) };
  },
  publish: (ctx, draftVersion, note) => publishCallout(ctx, draftVersion, note),
  rule: "coverRule",
};

/**
 * The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock, with the full
 * trace for the screen. Kept so publishing can check that this exact version passed.
 */
export const testRun = testMutation({
  fullPlan: true,
  args: { draftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const { settings, draft } = await store.settingsToTest(ctx, CALLOUT_DEF, args.draftVersion);
    const result = await runTests(ctx, settings, draft);
    return { runId: result.runId, passed: result.passed, runs: result.runs, fingerprint: fingerprint(settings) };
  },
});

/**
 * Publishes the reviewed draft. Bound to the draft version the Owner reviewed, refused when live changed since the
 * draft started, and refused without a passing Test run of exactly these settings. The settings go where Dispatch
 * reads them, as one change with its history; places already being covered keep the rule they started under.
 */
/** Publishes the reviewed draft: the screen's Publish and an Owner's approved chat request both come here. */
export async function publishCallout(ctx: MutationCtx & MemberAccess, draftVersion: number, note?: string): Promise<{ revision: number }> {
  if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
  const ready = await store.publishable(ctx, CALLOUT_DEF, draftVersion);
  const { settings, revision } = ready;
  // The answer window is Dispatch's own setting: written through its save, with its history and event.
  if (settings.offerMinutes !== ready.live.settings.offerMinutes) await saveDispatchRules(ctx, { policy: { backupOfferWindowMinutes: settings.offerMinutes } });
  await ctx.db.patch(ctx.companyId, { coverRule: { ...toRule(settings), revision } });
  await store.recordRevision(ctx, CALLOUT_DEF, { revision, settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note: note });
  return { revision };
}

export const publish = publishMutation({
  fullPlan: true,
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => publishCallout(ctx, args.draftVersion, args.note),
});

// ── Selestial staff ──────────────────────────────────────────────────────────────────────────────

/** Whether Workflows are on for one company, for the staff console: who switched them and when, and what is live. */
export const staffStatus = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const state = company.workflows;
    const by = state ? await ctx.db.get(state.changedBy) : null;
    return { enabled: companySwitchOn(company), platformStopped: workflowsStopped(), /** Nobody set this company, so it follows the release setting. */ byDefault: state === undefined, changedAt: state?.changedAt ?? null, by: by?.name ?? null, note: state?.note ?? null, liveRevision: company.coverRule?.revision ?? 0 };
  },
});

const STAFF_DAYS = 90;
const COST_ROWS = 2000;

/**
 * What a company's own workflows did in the last 90 days, by version, with what the AI writing cost Selestial. Admins
 * only: a company never sees provider costs. `test` marks a demo, staff or internal company, whose numbers are
 * never to be added to customers'.
 */
export const staffResults = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    requireAdmin(ctx);
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const since = Date.now() - STAFF_DAYS * 24 * 60 * 60 * 1000;
    const workflows = await ctx.db.query("customWorkflows").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).order("desc").take(50);
    const usage = await ctx.db.query("aiUsage").withIndex("by_company_feature_at", (q) => q.eq("companyId", company._id).eq("feature", "agent_work").gte("at", since)).order("desc").take(COST_ROWS + 1);
    /** Keyed by workflow and version. A call with no published rate is counted as unpriced, never as free. */
    const cost = new Map<string, { calls: number; micros: number; unpriced: number }>();
    for (const row of usage.slice(0, COST_ROWS)) {
      if (row.task !== WRITING_TASK || !row.executionId) continue;
      const execution = await ctx.db.get(row.executionId);
      const runId = execution ? ctx.db.normalizeId("customWorkflowRuns", writingRunOf(execution.key)) : null;
      const run = runId ? await ctx.db.get(runId) : null;
      if (!run) continue;
      const key = `${run.workflowId}:${run.revision}`;
      const sum = cost.get(key) ?? { calls: 0, micros: 0, unpriced: 0 };
      const micros = row.reconciledMicros ?? row.estimatedMicros;
      cost.set(key, { calls: sum.calls + 1, micros: sum.micros + (micros ?? 0), unpriced: sum.unpriced + (micros === null ? 1 : 0) });
    }
    return {
      days: STAFF_DAYS,
      test: company.excludeFromCounts === true || (await isInternalCompany(ctx, company._id)),
      more: workflows.length === 50 || usage.length > COST_ROWS,
      workflows: await Promise.all(
        workflows.map(async (workflow) => {
          const { versions, drafting, more } = await workflowResults(ctx, workflow, since);
          return { id: workflow._id, name: workflow.name, state: workflow.state, drafting, more, versions: versions.map((row) => ({ ...row, cost: cost.get(`${workflow._id}:${row.revision}`) ?? null })) };
        }),
      ),
    };
  },
});

/**
 * Switches Selestial Workflows on or off for one company: the rollout control and the emergency stop. Off, every
 * behaviour a published workflow added stops at once and the agents work as they did before; drafts, revisions and
 * the published settings stay, so switching back on resumes them.
 */
export const setEnabled = staffMutation({
  adminOnly: true,
  args: { companyId: v.id("companies"), enabled: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = optionalText(args.note, "The note", 300);
    await ctx.db.patch(company._id, { workflows: { enabled: args.enabled, changedAt: Date.now(), changedBy: ctx.staff._id, ...(note ? { note } : {}) } });
    await recordEvent(ctx, { companyId: company._id, type: args.enabled ? "workflow.enabled" : "workflow.disabled", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { by: ctx.staff._id, ...(note ? { note } : {}) } });
    return null;
  },
});

