/**
 * Selestial Workflows › Retention › "Invite former customers back" (docs/workflows/13-return-offers.md): read it, keep
 * a draft, test it, publish it, restore an earlier revision, pause, resume or delete it. Publishing writes one rule
 * Retention's daily offers run reads (companies.returnOfferRule); nothing here sends a message or opens a case itself.
 * Every offer that rule prepares waits for a person's approval, whatever Permissions say.
 *
 * Who: Owners and Managers read, draft and test. Only the Owner publishes, and only while Selestial staff have
 * switched Workflows on for the company.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { companyQuery, workflowBuilders, type MemberAccess } from "./lib/builders";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { reactivationCandidates } from "./lib/retention/relationships";
import { returnOfferSettingsValidator, type ReturnOfferSettings } from "./lib/retention/returnOfferRule";
import { retentionSettings } from "./lib/retention/settings";
import { mayWorkflow } from "./lib/workflows/powers";
import { testedCases, type WorkflowAuthoring } from "./lib/workflows/authoring";
import { RETURN_OFFER_CONTRACT } from "./lib/workflows/catalog";
import { afterWords, checkedReturnOffers, followUpWordsFor, liveReturnOffers, perWeekWords, RETURN_OFFERS, returnOfferChanges, returnOfferNotes, returnOffersFingerprint, type ReturnOfferFacts } from "./lib/workflows/returnOffers";
import { returnOfferScenarios, simulateReturnOffer } from "./lib/workflows/returnOffersSim";
import { holdWorkflow, resumeRunning, stopWorkflow } from "./lib/workflows/running";
import * as store from "./lib/workflows/store";
import { customerFacingName } from "./lib/booking/settings";

const { draftMutation, testMutation, publishMutation, controlMutation, resumeMutation, deleteMutation } = workflowBuilders();

const DEF: store.WorkflowDef<ReturnOfferSettings> = {
  key: RETURN_OFFERS,
  live: liveReturnOffers,
  checked: checkedReturnOffers,
  fingerprint: returnOffersFingerprint,
  changes: returnOfferChanges,
  // Offers this rule prepared that are still open: waiting for approval, for an answer, or for a person.
  inFlight: async (ctx, companyId) => {
    const rows = await ctx.db
      .query("retentionCases")
      .withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "reactivation"))
      .order("desc")
      .take(store.IN_FLIGHT_LIMIT + 1);
    const open = rows.filter((row) => row.status !== "closed");
    return store.inFlightOf(open.length, open.filter((row) => row.returnOfferRule && !row.returnOfferRule.endedAt).length, { one: "return offer in progress", many: "return offers in progress" });
  },
};

/** What the notes read from the company: who is eligible today. */
async function companyFacts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<ReturnOfferFacts> {
  const candidates = await reactivationCandidates(ctx, company);
  const eligible = candidates.filter((row) => row.eligible);
  return { eligibleNow: eligible.filter((row) => !row.cancelled).length, cancelledNow: eligible.filter((row) => row.cancelled).length };
}

/** The latest offers prepared under a published revision, and where each stands. */
async function recentOffers(ctx: QueryCtx, companyId: Id<"companies">) {
  const rows = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "reactivation"))
    .order("desc")
    .take(100);
  const pinned = rows.filter((row) => row.returnOfferRule).slice(0, 10);
  const customers = await Promise.all(pinned.map((row) => ctx.db.get(row.customerId)));
  return pinned.map((row, index) => ({
    id: row._id,
    customer: customers[index]?.name ?? "A former customer",
    status: row.status,
    doing: row.doing,
    outcome: row.outcome?.code ?? null,
    openedAt: row.createdAt,
    revision: row.returnOfferRule!.revision,
  }));
}

/** Everything the "Invite former customers back" screen shows. */
export const returnOffers = companyQuery({
  args: {},
  handler: async (ctx) => {
    const company = ctx.company;
    const [state, facts] = await Promise.all([store.workflowState(ctx, company, DEF), companyFacts(ctx, company)]);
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
      facts,
      quietDays: retentionSettings(company).quietDays,
      notes: returnOfferNotes(shown, facts),
      recent: await recentOffers(ctx, company._id),
    };
  },
});

export const saveDraft = draftMutation({
  args: { settings: returnOfferSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

export const discardDraft = draftMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, RETURN_OFFERS, args.expectedVersion),
});

export const keepDraftOnLive = draftMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, DEF, args.expectedVersion),
});

export const restoreRevision = draftMutation({
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, DEF, args.revision, args.expectedVersion),
});

/** Pauses the published workflow: Retention prepares no new offer by itself; offers already open carry on. */
export const pause = controlMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.pauseWorkflow(ctx, DEF, args.expectedRevision),
});

/** Puts the workflow on hold: new work follows the Playbook, and work already started waits until it is resumed (lib/workflows/running.ts). */
export const hold = controlMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => holdWorkflow(ctx, DEF, args.expectedRevision),
});

/** Stops the workflow: new work follows the Playbook, and work already started under it ends now. */
export const stop = controlMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => stopWorkflow(ctx, DEF, args.expectedRevision),
});

/** Resumes the paused workflow: the revision already published applies again from the next daily look. */
export const resume = resumeMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => resumeRunning(ctx, DEF, args.expectedRevision, workflowsOn(ctx.company)),
});

/** Deletes the published workflow: a person writes each offer again; the revisions stay in the history. */
export const remove = deleteMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.deleteWorkflow(ctx, DEF, args.expectedRevision, { returnOfferRule: undefined }),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
async function runTests(ctx: MutationCtx & MemberAccess, settings: ReturnOfferSettings, draft: Doc<"workflowDrafts"> | null) {
  const scenarios = returnOfferScenarios({ companyName: await customerFacingName(ctx, ctx.company), timezone: ctx.company.timezone, quietDays: retentionSettings(ctx.company).quietDays, afterDays: settings.afterDays });
  const runs = scenarios.map((scenario) => simulateReturnOffer(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, segments: run.segments, costCents: run.costCents }));
  const { runId, passed } = await store.recordRun(ctx, DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/**
 * "Invite former customers back" for chat (lib/workflows/authoring.ts): the same checks, notes and Test run as the
 * screen. A request changes only the settings it names.
 */
export const RETURN_OFFER_AUTHORING: WorkflowAuthoring<ReturnOfferSettings> = {
  def: DEF,
  contract: RETURN_OFFER_CONTRACT,
  name: "return_offers",
  agentName: "Retention",
  href: "/app/agents/retention/playbook#workflows",
  fullPlan: true,
  words: (settings) => [
    { label: "Who is invited", value: afterWords(settings.afterDays) },
    { label: "How many", value: perWeekWords(settings.perWeek) },
    { label: "Follow-up", value: followUpWordsFor(settings.followUpDays) },
  ],
  edit: {
    afterDays: { type: "number", optional: true, integer: true, min: 30, max: 365, description: "Days after a former customer's last completed service before Retention invites them back (30 to 365)." },
    perWeek: { type: "number", optional: true, integer: true, min: 1, max: 25, description: "The most return offers Retention prepares in any seven days (1 to 25). Each waits for a person's approval." },
    followUpDays: { type: "number", optional: true, integer: true, min: 0, max: 30, description: "Days with no answer before Retention prepares its one follow-up (3 to 30), or 0 for no follow-up." },
  },
  apply: (current, input) => ({
    afterDays: input.afterDays === undefined ? current.afterDays : (input.afterDays as number),
    perWeek: input.perWeek === undefined ? current.perWeek : (input.perWeek as number),
    followUpDays: input.followUpDays === undefined ? current.followUpDays : (input.followUpDays as number) === 0 ? null : (input.followUpDays as number),
  }),
  notes: async (ctx, company, settings) => returnOfferNotes(settings, await companyFacts(ctx, company)),
  test: async (ctx, settings, draft) => {
    const result = await runTests(ctx, settings, draft);
    return { passed: result.passed, cases: testedCases(result.runs) };
  },
  publish: (ctx, draftVersion, note) => publishReturnOffers(ctx, draftVersion, note),
  rule: "returnOfferRule",
};

/** The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock. */
export const testRun = testMutation({
  args: { draftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const { settings, draft } = await store.settingsToTest(ctx, DEF, args.draftVersion);
    const result = await runTests(ctx, settings, draft);
    return { runId: result.runId, passed: result.passed, runs: result.runs, fingerprint: returnOffersFingerprint(settings) };
  },
});

/**
 * Publishes the reviewed draft, under the same checks as every workflow (lib/workflows/store.ts#publishable): the
 * screen's Publish and an Owner's approved chat request both come here. Offers already open keep the revision they
 * were prepared under; the next daily look follows this one.
 */
export async function publishReturnOffers(ctx: MutationCtx & MemberAccess, draftVersion: number, note?: string): Promise<{ revision: number }> {
  if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
  const ready = await store.publishable(ctx, DEF, draftVersion);
  const { afterDays, perWeek, followUpDays } = ready.settings;
  await ctx.db.patch(ctx.companyId, { returnOfferRule: { revision: ready.revision, afterDays, perWeek, ...(followUpDays !== null ? { followUpDays } : {}) } });
  await store.recordRevision(ctx, DEF, { revision: ready.revision, settings: ready.settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note });
  return { revision: ready.revision };
}

export const publish = publishMutation({
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => publishReturnOffers(ctx, args.draftVersion, args.note),
});
