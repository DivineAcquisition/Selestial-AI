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
import { authorityFor } from "./lib/authority";
import { agentMayAct } from "./lib/billing/access";
import { companyQuery, managerMutation, ownerMutation, staffMutation, staffQuery, type MemberAccess } from "./lib/builders";
import { readProfile } from "./lib/compliance/profile";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, isOwner } from "./lib/roles";
import { COVERAGE_STATUSES } from "./lib/statuses";
import { optionalText } from "./lib/text";
import { CALLOUT, calloutChanges, calloutNotes, calloutSettingsValidator, checkedCallout, fingerprint, liveCallout, toRule, type CalloutSettings } from "./lib/workflows/callout";
import { calloutScenarios } from "./lib/workflows/scenarios";
import { longestWait, simulate, type Level, type Run } from "./lib/workflows/simulate";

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

async function draftOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"workflowDrafts"> | null> {
  return ctx.db
    .query("workflowDrafts")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("workflowKey", CALLOUT))
    .unique();
}

async function latestRuns(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, take: number) {
  return ctx.db
    .query("workflowTestRuns")
    .withIndex("by_company_key_at", (q) => q.eq("companyId", companyId).eq("workflowKey", CALLOUT))
    .order("desc")
    .take(take);
}

async function memberName(ctx: QueryCtx | MutationCtx, id: Id<"members"> | undefined): Promise<string | null> {
  return id ? ((await ctx.db.get(id))?.name ?? null) : null;
}

function runSummary(run: Doc<"workflowTestRuns">) {
  return { id: run._id, at: run.at, passed: run.passed, fingerprint: run.fingerprint, draftVersion: run.draftVersion ?? null, cases: run.cases };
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
    const live = liveCallout(company);
    const [draft, runs, facts] = await Promise.all([draftOf(ctx, company._id), latestRuns(ctx, company._id, 1), companyFacts(ctx, company)]);
    const revisions = await ctx.db
      .query("workflowRevisions")
      .withIndex("by_company_key_revision", (q) => q.eq("companyId", company._id).eq("workflowKey", CALLOUT))
      .order("desc")
      .take(20);
    const liveFingerprint = fingerprint(live.settings);
    const lastRun = runs[0] ?? null;
    const draftFingerprint = draft ? fingerprint(draft.settings) : null;
    return {
      key: CALLOUT,
      enabled: workflowsOn(company),
      canPublish: isOwner(ctx.role),
      canEdit: isManager(ctx.role),
      live: { ...live, fingerprint: liveFingerprint },
      draft: draft
        ? {
            settings: draft.settings,
            version: draft.version,
            origin: draft.origin,
            restoredFrom: draft.restoredFrom ?? null,
            updatedAt: draft.updatedAt,
            updatedBy: await memberName(ctx, draft.updatedBy),
            // Live changed since the draft started (published elsewhere, or set in the Coverage settings).
            stale: draft.basedOn.fingerprint !== liveFingerprint,
            changes: calloutChanges(live.settings, draft.settings),
            fingerprint: draftFingerprint,
          }
        : null,
      lastRun: lastRun ? { ...runSummary(lastRun), matchesDraft: draft !== null && lastRun.draftId === draft._id && lastRun.draftVersion === draft.version, matchesLive: lastRun.fingerprint === liveFingerprint } : null,
      revisions: await Promise.all(
        revisions.map(async (row) => ({ revision: row.revision, publishedAt: row.publishedAt, by: await memberName(ctx, row.publishedBy), changes: row.changes, note: row.note ?? null, restoredFrom: row.restoredFrom ?? null, settings: row.settings })),
      ),
      levels: facts.levels,
      broadcast: facts.broadcast,
      notes: calloutNotes(draft?.settings ?? live.settings, { coverLevel: facts.levels.cover, careAvailable: facts.careAvailable }),
      longestWaitMinutes: Math.round(longestWait(draft?.settings ?? live.settings, 3) / 60_000),
      outcomes: await recentOutcomes(ctx, company._id),
    };
  },
});

async function writeDraft(ctx: MutationCtx & MemberAccess, settings: CalloutSettings, input: { expectedVersion: number | null; origin: "edit" | "restore" | "chat"; restoredFrom?: number }) {
  const checked = checkedCallout(settings);
  const existing = await draftOf(ctx, ctx.companyId);
  const live = liveCallout(ctx.company);
  const now = Date.now();
  // Two people editing at once: the second save is refused rather than silently replacing the first.
  if ((existing?.version ?? null) !== input.expectedVersion) {
    throw userError(existing ? `${(await memberName(ctx, existing.updatedBy)) ?? "Someone"} saved this draft since you opened it. Reload it to see their change before you save.` : "This draft was discarded since you opened it. Start again from what is live.");
  }
  if (existing) {
    await ctx.db.patch(existing._id, { settings: checked, version: existing.version + 1, origin: input.origin, restoredFrom: input.restoredFrom, updatedBy: ctx.member._id, updatedAt: now });
    return existing.version + 1;
  }
  await ctx.db.insert("workflowDrafts", {
    companyId: ctx.companyId,
    workflowKey: CALLOUT,
    settings: checked,
    basedOn: { revision: live.revision, fingerprint: fingerprint(live.settings) },
    version: 1,
    origin: input.origin,
    restoredFrom: input.restoredFrom,
    createdBy: ctx.member._id,
    createdAt: now,
    updatedBy: ctx.member._id,
    updatedAt: now,
  });
  return 1;
}

/** Saves the draft. The live workflow is untouched until the Owner publishes. */
export const saveDraft = managerMutation({
  fullPlan: true,
  args: { settings: calloutSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const version = await writeDraft(ctx, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.draft_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: CALLOUT, version } });
    return { version };
  },
});

/** Throws the draft away. What is live stays as it is. */
export const discardDraft = managerMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const draft = await draftOf(ctx, ctx.companyId);
    if (!draft) return null;
    if (draft.version !== args.expectedVersion) throw userError("Someone saved this draft since you opened it. Reload it before you discard it.");
    await ctx.db.delete(draft._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.draft_discarded", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: CALLOUT, version: draft.version } });
    return null;
  },
});

/**
 * Live changed since the draft started. The person has seen the difference and keeps their draft on top of what is
 * live now: the draft's settings stay, its starting point becomes today's live settings, and a new test is needed.
 */
export const keepDraftOnLive = managerMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const draft = await draftOf(ctx, ctx.companyId);
    if (!draft || draft.version !== args.expectedVersion) throw userError("This draft changed since you opened it. Reload it first.");
    const live = liveCallout(ctx.company);
    await ctx.db.patch(draft._id, { basedOn: { revision: live.revision, fingerprint: fingerprint(live.settings) }, version: draft.version + 1, updatedBy: ctx.member._id, updatedAt: Date.now() });
    return { version: draft.version + 1 };
  },
});

/** Starts a draft from an earlier revision. Nothing goes live until it is tested and published. */
export const restoreRevision = managerMutation({
  fullPlan: true,
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("workflowRevisions")
      .withIndex("by_company_key_revision", (q) => q.eq("companyId", ctx.companyId).eq("workflowKey", CALLOUT).eq("revision", args.revision))
      .unique();
    if (!row) notFound();
    const version = await writeDraft(ctx, row.settings, { expectedVersion: args.expectedVersion, origin: "restore", restoredFrom: row.revision });
    return { version };
  },
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
export async function runTests(ctx: MutationCtx & MemberAccess, settings: CalloutSettings, draft: Pick<Doc<"workflowDrafts">, "_id" | "version"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const scenarios = calloutScenarios({ companyName: ctx.company.name, timezone: ctx.company.timezone, levels: facts.levels, broadcast: facts.broadcast, quietHours: facts.quietHours });
  const runs: Run[] = scenarios.map((scenario) => simulate(settings, scenario));
  const passed = runs.every((run) => run.passed);
  const runId = await ctx.db.insert("workflowTestRuns", {
    companyId: ctx.companyId,
    workflowKey: CALLOUT,
    settings,
    fingerprint: fingerprint(settings),
    ...(draft ? { draftId: draft._id, draftVersion: draft.version } : {}),
    cases: runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, segments: run.segments, costCents: run.costCents })),
    passed,
    by: ctx.member._id,
    at: Date.now(),
  });
  return { runId, passed, runs };
}

/**
 * The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock, with the full
 * trace for the screen. Kept so publishing can check that this exact version passed.
 */
export const testRun = managerMutation({
  fullPlan: true,
  args: { draftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const draft = await draftOf(ctx, ctx.companyId);
    if (args.draftVersion !== null && draft?.version !== args.draftVersion) throw userError("This draft changed since you opened it. Reload it, then run the test again.");
    const settings = draft && args.draftVersion !== null ? draft.settings : liveCallout(ctx.company).settings;
    const result = await runTests(ctx, settings, draft && args.draftVersion !== null ? draft : null);
    return { runId: result.runId, passed: result.passed, runs: result.runs, fingerprint: fingerprint(settings) };
  },
});

/**
 * Publishes the reviewed draft. Bound to the draft version the Owner reviewed, refused when live changed since the
 * draft started, and refused without a passing Test run of exactly these settings. The settings go where Dispatch
 * reads them, as one change with its history; places already being covered keep the rule they started under.
 */
export const publish = ownerMutation({
  fullPlan: true,
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const company = ctx.company;
    if (!workflowsOn(company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
    const draft = await draftOf(ctx, ctx.companyId);
    if (!draft) throw userError("There is no draft to publish.");
    if (draft.version !== args.draftVersion) throw userError("The draft changed since you reviewed it. Review the latest version, then publish.");
    const live = liveCallout(company);
    if (draft.basedOn.fingerprint !== fingerprint(live.settings)) throw userError("What is live changed since this draft started. Review the difference and keep your draft on top of it, or reload, before you publish.");
    const settings = checkedCallout(draft.settings);
    const print = fingerprint(settings);
    // The Test run must be of this very draft version and these settings: any save, restore or rebase needs a new one.
    const run = (await latestRuns(ctx, ctx.companyId, 10)).find((row) => row.draftId === draft._id && row.draftVersion === draft.version && row.fingerprint === print);
    if (!run) throw userError("Run the test on this draft before you publish it.");
    if (!run.passed) throw userError("The last test of this draft didn't pass. Fix what it found and test again.");
    const changes = calloutChanges(live.settings, settings);
    if (changes.length === 0) throw userError("This draft is the same as what is live, so there is nothing to publish.");

    const latest = await ctx.db
      .query("workflowRevisions")
      .withIndex("by_company_key_revision", (q) => q.eq("companyId", ctx.companyId).eq("workflowKey", CALLOUT))
      .order("desc")
      .first();
    const revision = Math.max(latest?.revision ?? 0, live.revision) + 1;
    const rule = { ...toRule(settings), revision };
    // The answer window is Dispatch's own setting: written through its save, with its history and event.
    if (settings.offerMinutes !== live.settings.offerMinutes) await saveDispatchRules(ctx, { policy: { backupOfferWindowMinutes: settings.offerMinutes } });
    await ctx.db.patch(ctx.companyId, { coverRule: rule });
    await ctx.db.insert("workflowRevisions", {
      companyId: ctx.companyId,
      workflowKey: CALLOUT,
      revision,
      settings,
      changes: changes.map((row) => ({ label: row.label, before: row.before, after: row.after })),
      note: optionalText(args.note, "The note", 500),
      publishedBy: ctx.member._id,
      publishedAt: Date.now(),
      testRunId: run._id,
      restoredFrom: draft.restoredFrom,
    });
    await ctx.db.delete(draft._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.published", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: CALLOUT, revision, changed: changes.map((row) => row.field).join(",") } });
    return { revision };
  },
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
    return { enabled: workflowsOn(company), changedAt: state?.changedAt ?? null, by: by?.name ?? null, note: state?.note ?? null, liveRevision: company.coverRule?.revision ?? 0 };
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

