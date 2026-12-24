/**
 * Selestial Workflows › Customer Care › "Handle a client's complaint" (docs/workflows/12-complaint-handling.md): read
 * it, keep a draft, test it, publish it, restore an earlier revision, pause, resume or delete it. Publishing writes one
 * rule Care's complaint path reads (companies.complaintRule); nothing here sends a message, opens a case or holds an
 * offer itself, and nothing here changes whether Care may act by itself: that stays with Permissions.
 *
 * Who: Owners and Managers read, draft and test. Only the Owner publishes, as with the rest of Care's Playbook, and
 * only while Selestial staff have switched Workflows on for the company.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authorityFor } from "./lib/authority";
import { companyQuery, workflowBuilders, type MemberAccess } from "./lib/builders";
import { complaintSettingsValidator, scheduleSummary, type ComplaintSettings } from "./lib/clientCare/complaintRule";
import { careSettings } from "./lib/clientCare/settings";
import { readProfile } from "./lib/compliance/profile";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { mayWorkflow } from "./lib/workflows/powers";
import { testedCases, type WorkflowAuthoring } from "./lib/workflows/authoring";
import { COMPLAINT_CONTRACT } from "./lib/workflows/catalog";
import { checkedComplaint, COMPLAINT_HANDLING, complaintChanges, complaintFingerprint, complaintNotes, liveComplaint, seriousWords, type ComplaintFacts } from "./lib/workflows/complaint";
import { complaintScenarios, simulateComplaint } from "./lib/workflows/complaintSim";
import { holdWorkflow, resumeRunning, stopWorkflow } from "./lib/workflows/running";
import * as store from "./lib/workflows/store";

const { draftMutation, testMutation, publishMutation, controlMutation, resumeMutation, deleteMutation } = workflowBuilders();

const DEF: store.WorkflowDef<ComplaintSettings> = {
  key: COMPLAINT_HANDLING,
  live: liveComplaint,
  checked: checkedComplaint,
  fingerprint: complaintFingerprint,
  changes: complaintChanges,
  // Complaints under review whose updates were pinned at the acknowledgment.
  inFlight: async (ctx, companyId) => {
    const waiting = await ctx.db
      .query("careRequests")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "waiting_team"))
      .take(store.IN_FLIGHT_LIMIT + 1);
    const complaints = waiting.filter((row) => row.category === "complaint");
    return store.inFlightOf(waiting.length, complaints.filter((row) => row.complaintRule).length, { one: "complaint under review", many: "complaints under review" });
  },
};

const acts = async (ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, action: string) => {
  const authority = await authorityFor(ctx, companyId, action);
  return authority.kind === "level" && (authority.level === "execute" || authority.level === "execute_and_report");
};

/** What the Test run and the notes read from the company: what Care does by itself, and whether it handles complaints. */
async function companyFacts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<ComplaintFacts> {
  const settings = careSettings(company);
  const [intake, updates] = await Promise.all([acts(ctx, company._id, "care.complaint_intake"), acts(ctx, company._id, "care.send_update")]);
  return { intakeAutomatic: intake, updatesAutomatic: updates, handlesComplaints: settings.requestTypes.includes("complaint"), updateEveryHours: settings.updateEveryHours };
}

/** The latest complaints acknowledged under a published revision, and where each stands. */
async function recentComplaints(ctx: QueryCtx, companyId: Id<"companies">) {
  const rows = await ctx.db
    .query("careRequests")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(200);
  const pinned = rows.filter((row) => row.category === "complaint" && row.complaintRule).slice(0, 10);
  return pinned.map((row) => ({
    id: row._id,
    client: row.authority.name,
    status: row.status,
    openedAt: row.createdAt,
    checkIns: row.complaintCheckIns ?? 0,
    of: row.complaintRule!.waits.length - 1,
    revision: row.complaintRule!.revision,
    promisedBy: row.promised?.by ?? null,
  }));
}

/** Everything the "Handle a client's complaint" screen shows. */
export const complaintHandling = companyQuery({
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
      notes: complaintNotes(shown, facts),
      recent: await recentComplaints(ctx, company._id),
    };
  },
});

export const saveDraft = draftMutation({
  args: { settings: complaintSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

export const discardDraft = draftMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, COMPLAINT_HANDLING, args.expectedVersion),
});

export const keepDraftOnLive = draftMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, DEF, args.expectedVersion),
});

export const restoreRevision = draftMutation({
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, DEF, args.revision, args.expectedVersion),
});

/** Pauses the published workflow: new complaints follow Care's Playbook; complaints already acknowledged keep their revision. */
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

/** Resumes the paused workflow: the revision already published applies to new complaints again. */
export const resume = resumeMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => resumeRunning(ctx, DEF, args.expectedRevision, workflowsOn(ctx.company)),
});

/** Deletes the published workflow: Care follows its Playbook for new complaints; the revisions stay in the history. */
export const remove = deleteMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.deleteWorkflow(ctx, DEF, args.expectedRevision, { complaintRule: undefined }),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
async function runTests(ctx: MutationCtx & MemberAccess, settings: ComplaintSettings, draft: Doc<"workflowDrafts"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const profile = await readProfile(ctx, ctx.companyId);
  const scenarios = complaintScenarios({ companyName: ctx.company.name, sender: profile.messaging.senderName?.trim() || ctx.company.name, tone: careSettings(ctx.company).tone, timezone: ctx.company.timezone, facts });
  const runs = scenarios.map((scenario) => simulateComplaint(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, segments: run.segments, costCents: run.costCents }));
  const { runId, passed } = await store.recordRun(ctx, DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/**
 * "Handle a client's complaint" for chat (lib/workflows/authoring.ts): the same checks, notes and Test run as the
 * screen. A request changes only the settings it names.
 */
export const COMPLAINT_AUTHORING: WorkflowAuthoring<ComplaintSettings> = {
  def: DEF,
  contract: COMPLAINT_CONTRACT,
  name: "complaint_handling",
  agentName: "Customer Care",
  href: "/app/agents/customer-care/care-setup#workflows",
  fullPlan: true,
  words: (settings) => [
    { label: "Updates to the client", value: scheduleSummary(settings.waits) },
    { label: "Serious concerns", value: seriousWords(settings.seriousHours) },
  ],
  edit: {
    waits: {
      type: "array",
      optional: true,
      minItems: 1,
      maxItems: 7,
      items: { type: "number", integer: true, min: 1, max: 72 },
      description:
        "Hours to each promised update, in order: the first is after Care acknowledges the complaint, each later one after a check-in (1 to 72 each). One entry: no check-ins, it comes to a person when the first update is due. Give the whole list, including waits that stay the same.",
    },
    seriousHours: { type: "number", optional: true, integer: true, min: 1, max: 24, description: "Hours within which the Owner's check on a serious concern (safety, damage, theft, injury or conduct) is due (1 to 24)." },
  },
  apply: (current, input) => ({
    waits: input.waits === undefined ? current.waits : (input.waits as number[]),
    seriousHours: input.seriousHours === undefined ? current.seriousHours : (input.seriousHours as number),
  }),
  notes: async (ctx, company, settings) => complaintNotes(settings, await companyFacts(ctx, company)),
  test: async (ctx, settings, draft) => {
    const result = await runTests(ctx, settings, draft);
    return { passed: result.passed, cases: testedCases(result.runs) };
  },
  publish: (ctx, draftVersion, note) => publishComplaintHandling(ctx, draftVersion, note),
  rule: "complaintRule",
};

/** The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock. */
export const testRun = testMutation({
  args: { draftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const { settings, draft } = await store.settingsToTest(ctx, DEF, args.draftVersion);
    const result = await runTests(ctx, settings, draft);
    return { runId: result.runId, passed: result.passed, runs: result.runs, fingerprint: complaintFingerprint(settings) };
  },
});

/**
 * Publishes the reviewed draft, under the same checks as every workflow (lib/workflows/store.ts#publishable): the
 * screen's Publish and an Owner's approved chat request both come here. Complaints already acknowledged keep the
 * revision they were acknowledged under; complaints from now on follow this one.
 */
export async function publishComplaintHandling(ctx: MutationCtx & MemberAccess, draftVersion: number, note?: string): Promise<{ revision: number }> {
  if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
  const ready = await store.publishable(ctx, DEF, draftVersion);
  await ctx.db.patch(ctx.companyId, { complaintRule: { revision: ready.revision, waits: ready.settings.waits, seriousHours: ready.settings.seriousHours } });
  await store.recordRevision(ctx, DEF, { revision: ready.revision, settings: ready.settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note });
  return { revision: ready.revision };
}

export const publish = publishMutation({
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => publishComplaintHandling(ctx, args.draftVersion, args.note),
});
