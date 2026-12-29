/**
 * One-setting tests (docs/workflows/15-one-setting-tests.md). The Owner can run a tested draft that changes exactly
 * one setting on half of new records, against what is live on the other half, instead of publishing it:
 *
 *   start     Owner only, from the draft version they reviewed and its passing Test run, against the live revision
 *             they saw. One test per workflow at a time. Nothing else about the workflow changes.
 *   assign    each new record gets a side from a stable hash (lib/workflows/tests.ts) and keeps it: pinned with its rule.
 *   stop      anyone who may pause, hold and stop workflows (lib/workflows/powers.ts), any time. Records already on a side finish on it.
 *   guard     once a day: the test ends by itself when the change does clearly worse, after MAX_DAYS, when a new
 *             revision is published, or when Workflows are switched off.
 *   promote   Owner only: the change becomes the draft. It goes live only when they publish that draft, with its own
 *             Test run, as any change does. A test never rewrites what is live.
 *
 * Results per side are counted the way Results counts revisions (workflowsResults.ts), and nothing is said under
 * MIN_SAMPLE finished starts a side.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { memberMayUse } from "./lib/areas";
import { agentAccessFor } from "./lib/billing/entitlements";
import { ownerMutation, workflowBuilders, type MemberAccess } from "./lib/builders";
import { workflowPaused, workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { isOwner } from "./lib/roles";
import type { WorkflowAuthoring } from "./lib/workflows/authoring";
import { mayWorkflow } from "./lib/workflows/powers";
import { toRule, type CalloutSettings } from "./lib/workflows/callout";
import { liveApplicationReminders, type ApplicationReminderSettings } from "./lib/workflows/applicationReminders";
import { cleanDesign } from "./lib/workflows/messageDesign";
import { measureTest, type TestResults } from "./lib/workflows/measure";
import type { QuoteFollowUpSettings } from "./lib/workflows/quoteWords";
import * as store from "./lib/workflows/store";
import type { ComplaintSettings } from "./lib/clientCare/complaintRule";
import type { ReturnOfferSettings } from "./lib/retention/returnOfferRule";
import { CALLOUT_AUTHORING } from "./workflows";
import { readerFor } from "./workflowsResults";
import { QUOTE_AUTHORING } from "./workflowsSales";
import { APPLICATION_AUTHORING } from "./workflowsRecruiter";
import { COMPLAINT_AUTHORING } from "./workflowsCare";
import { RETURN_OFFER_AUTHORING } from "./workflowsRetention";

const { workflowQuery, controlMutation } = workflowBuilders();

const DAY = 24 * 60 * 60 * 1000;
/** The longest a test runs. Past it, it ends by itself and the Owner decides from what it found. */
export const MAX_DAYS = 60;

type Company = Doc<"companies">;

/**
 * What can be tested in each workflow, and the rule the change's side follows, in the shape of the company's rule.
 * A setting is testable only when it acts on one record at a time; settings that decide who is in at all, or limit
 * the whole company, would make the two sides different groups.
 */
type Testing = {
  entry: WorkflowAuthoring<unknown>;
  /** What one start is, for the words. */
  unit: string;
  untestable: Record<string, string>;
  ruleOf: (settings: unknown, company: Company) => object;
};

const TESTS: Record<string, Testing> = {
  callout_cover: {
    entry: CALLOUT_AUTHORING as unknown as WorkflowAuthoring<unknown>,
    unit: "lost places",
    untestable: {},
    ruleOf: (settings) => ({ ...toRule(settings as CalloutSettings), offerMinutes: (settings as CalloutSettings).offerMinutes }),
  },
  quote_follow_up: {
    entry: QUOTE_AUTHORING as unknown as WorkflowAuthoring<unknown>,
    unit: "quotes",
    untestable: { kinds: "it decides which quotes follow the workflow at all, so the two sides would be different quotes." },
    ruleOf: (raw) => {
      const settings = raw as QuoteFollowUpSettings;
      const message = cleanDesign(settings.message);
      return { kinds: settings.kinds, steps: settings.steps, ...(message.mode === "standard" ? {} : { message }) };
    },
  },
  application_reminders: {
    entry: APPLICATION_AUTHORING as unknown as WorkflowAuthoring<unknown>,
    unit: "applicants",
    untestable: {},
    ruleOf: (raw, company) => {
      const settings = raw as ApplicationReminderSettings;
      return { hours: settings.hours, message: cleanDesign(settings.message ?? liveApplicationReminders(company).settings.message) };
    },
  },
  complaint_handling: {
    entry: COMPLAINT_AUTHORING as unknown as WorkflowAuthoring<unknown>,
    unit: "complaints",
    untestable: {},
    ruleOf: (raw) => {
      const settings = raw as ComplaintSettings;
      return { waits: settings.waits, seriousHours: settings.seriousHours };
    },
  },
  return_offers: {
    entry: RETURN_OFFER_AUTHORING as unknown as WorkflowAuthoring<unknown>,
    unit: "former customers",
    untestable: {
      afterDays: "it decides who is invited, before anyone could be given a side.",
      perWeek: "it is one limit for the whole company, not something each customer can have their own of.",
    },
    ruleOf: (raw) => {
      const { afterDays, perWeek, followUpDays } = raw as ReturnOfferSettings;
      return { afterDays, perWeek, ...(followUpDays !== null ? { followUpDays } : {}) };
    },
  },
};

function testingFor(ctx: MemberAccess, workflow: string): Testing {
  const testing = TESTS[workflow];
  if (!testing) throw userError("There is no workflow by that name.");
  const { entry } = testing;
  const reachable = agentAccessFor(ctx.company, entry.contract.agent as Parameters<typeof agentAccessFor>[1]).executable && memberMayUse(ctx.member, ctx.role, entry.area);
  if (!reachable) throw userError("This workflow isn't available to you.", "not_allowed");
  return testing;
}

async function testsOf(ctx: QueryCtx, companyId: Id<"companies">, key: Doc<"workflowTests">["workflowKey"], take: number) {
  return ctx.db
    .query("workflowTests")
    .withIndex("by_company_key_started", (q) => q.eq("companyId", companyId).eq("workflowKey", key))
    .order("desc")
    .take(take);
}

/** Why the draft can't be started as a test now, or the change it would test. */
async function candidateOf(ctx: QueryCtx, company: Company, testing: Testing) {
  const { def } = testing.entry;
  const live = def.live(company);
  if (!workflowsOn(company)) return { blocked: "Workflows aren’t switched on for your company yet, so nothing can be tested on real work." };
  if (live.revision === 0) return { blocked: "Publish this workflow first: a test runs one change against what is live." };
  if (workflowPaused(company, def.key)) return { blocked: "Resume the workflow first: nothing new starts while it is paused." };
  const draft = await store.draftOf(ctx, company._id, def.key);
  if (!draft) return { blocked: `To test a change, edit the workflow and run the test on that draft. Then you can try it on half of new ${testing.unit} instead of publishing it.` };
  if (draft.basedOn.fingerprint !== def.fingerprint(live.settings)) return { blocked: "What is live changed since this draft started. Bring the draft up to date first." };
  const settings = store.settingsOf<unknown>(draft);
  const changes = def.changes(live.settings, settings);
  if (changes.length === 0) return { blocked: "This draft is the same as what is live, so there is nothing to test." };
  if (changes.length > 1) return { blocked: `A test changes one setting at a time. This draft changes ${changes.length}: ${changes.map((row) => row.label).join(", ")}.` };
  const [change] = changes;
  const why = testing.untestable[change.field];
  if (why) return { blocked: `“${change.label}” can’t be tested: ${why}` };
  const print = def.fingerprint(settings);
  const run = (await store.latestRuns(ctx, company._id, def.key, 10)).find((row) => row.draftId === draft._id && row.draftVersion === draft.version && row.fingerprint === print);
  if (!run) return { blocked: "Run the test on this draft first." };
  if (!run.passed) return { blocked: "The last test of this draft didn’t pass. Fix what it found and test again." };
  return { candidate: { draftVersion: draft.version, liveRevision: live.revision, field: change.field, label: change.label, before: change.before, after: change.after } };
}

const END_WORDS: Record<NonNullable<Doc<"workflowTests">["endReason"]>, string> = {
  stopped: "Stopped by a person.",
  guardrail: "Stopped by its guardrail.",
  full_length: `Ran its full ${MAX_DAYS} days.`,
  new_revision: "Ended when a new revision was published.",
  workflows_off: "Ended when Workflows were switched off.",
  promoted: "Ended when the Owner made the change the draft.",
};

async function view(ctx: QueryCtx, company: Company, testing: Testing, test: Doc<"workflowTests">): Promise<{ id: Id<"workflowTests">; revision: number; label: string; before: string; after: string; status: "running" | "ended"; startedAt: number; startedBy: string | null; endedAt: number | null; endWords: string | null; guardWords: string | null; promotedAt: number | null; days: number; results: TestResults }> {
  const reader = readerFor(testing.entry.name)!;
  const { rows } = await reader.rows(ctx, company._id, test.startedAt);
  const results = measureTest(rows, { testId: test._id, revision: test.revision, textCents: reader.textCents(Date.now()), outcomeWords: reader.outcomeWords });
  return {
    id: test._id,
    revision: test.revision,
    label: test.label,
    before: test.before,
    after: test.after,
    status: test.status,
    startedAt: test.startedAt,
    startedBy: await store.memberName(ctx, test.startedBy),
    endedAt: test.endedAt ?? null,
    endWords: test.endReason ? END_WORDS[test.endReason] : null,
    guardWords: test.guardWords ?? null,
    promotedAt: test.promotedAt ?? null,
    days: MAX_DAYS,
    results,
  };
}

/** Everything the Tests panel shows for one workflow. */
export const state = workflowQuery({
  args: { workflow: v.string() },
  handler: async (ctx, args) => {
    const testing = testingFor(ctx, args.workflow);
    const tests = await testsOf(ctx, ctx.companyId, testing.entry.def.key, 6);
    const running = tests.find((row) => row.status === "running") ?? null;
    const found = running ? { blocked: "A test is running on this workflow. Stop it, or let it finish, before you start another." } : await candidateOf(ctx, ctx.company, testing);
    const draft = await store.draftOf(ctx, ctx.companyId, testing.entry.def.key);
    return {
      unit: testing.unit,
      outcomeWords: readerFor(testing.entry.name)!.outcomeWords,
      maxDays: MAX_DAYS,
      canOwn: isOwner(ctx.role),
      canStop: mayWorkflow(ctx.member, ctx.role, "control"),
      liveRevision: testing.entry.def.live(ctx.company).revision,
      draftVersion: draft?.version ?? null,
      candidate: "candidate" in found ? found.candidate : null,
      blocked: "blocked" in found ? found.blocked : null,
      running: running ? await view(ctx, ctx.company, testing, running) : null,
      past: await Promise.all(tests.filter((row) => row.status === "ended").slice(0, 5).map((row) => view(ctx, ctx.company, testing, row))),
    };
  },
});

async function endTest(ctx: MutationCtx, test: Doc<"workflowTests">, reason: NonNullable<Doc<"workflowTests">["endReason"]>, extra: { by?: Id<"members">; guardWords?: string } = {}) {
  if (test.status !== "running") return;
  const now = Date.now();
  await ctx.db.patch(test._id, { status: "ended", endedAt: now, endReason: reason, ...(extra.by ? { endedBy: extra.by } : {}), ...(extra.guardWords ? { guardWords: extra.guardWords } : {}) });
  const company = await ctx.db.get(test.companyId);
  if (company?.workflowTests?.some((row) => row.testId === test._id)) {
    const rest = company.workflowTests.filter((row) => row.testId !== test._id);
    await ctx.db.patch(company._id, { workflowTests: rest.length ? rest : undefined });
  }
  await recordEvent(ctx, { companyId: test.companyId, type: "workflow.test_ended", actor: extra.by ? { kind: "member", memberId: extra.by } : { kind: "system" }, subject: { table: "companies", id: test.companyId }, data: { workflow: test.workflowKey, revision: test.revision, field: test.field, reason, ...(extra.guardWords ? { guard: extra.guardWords } : {}) } });
}

/**
 * The Owner starts a test of the draft they reviewed: its version, its passing Test run, and the live revision they
 * saw. Starting is not approval of any message the workflow sends: every approval the workflow waits for still waits.
 */
export const start = ownerMutation({
  fullPlan: true,
  args: { workflow: v.string(), draftVersion: v.number(), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const testing = testingFor(ctx, args.workflow);
    const { def } = testing.entry;
    if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet, so nothing can be tested on real work.", "not_allowed");
    if (workflowPaused(ctx.company, def.key)) throw userError("Resume the workflow before you start a test.");
    const live = def.live(ctx.company);
    if (live.revision === 0) throw userError("Publish this workflow first: a test runs one change against what is live.");
    if (live.revision !== args.expectedRevision) throw userError("A new revision was published since you looked. Review what is live, then start the test.");
    const [running] = (await testsOf(ctx, ctx.companyId, def.key, 6)).filter((row) => row.status === "running");
    if (running) throw userError("A test is already running on this workflow. Stop it before you start another.");
    // The same checks as publishing: this draft version, up to date with live, with a passing Test run of it.
    const ready = await store.publishable(ctx, def, args.draftVersion);
    if (ready.changes.length !== 1) throw userError(`A test changes one setting at a time. This draft changes ${ready.changes.length}.`);
    const [change] = ready.changes;
    const why = testing.untestable[change.field];
    if (why) throw userError(`“${change.label}” can’t be tested: ${why}`);
    const now = Date.now();
    const testId = await ctx.db.insert("workflowTests", {
      companyId: ctx.companyId,
      workflowKey: def.key,
      revision: live.revision,
      field: change.field,
      label: change.label,
      before: change.before,
      after: change.after,
      settings: ready.settings as Doc<"workflowTests">["settings"],
      draftVersion: ready.draft.version,
      testRunId: ready.run._id,
      status: "running",
      startedAt: now,
      startedBy: ctx.member._id,
    });
    const entry = { key: def.key, testId, revision: live.revision, rule: JSON.stringify(testing.ruleOf(ready.settings, ctx.company)) };
    await ctx.db.patch(ctx.companyId, { workflowTests: [...(ctx.company.workflowTests ?? []).filter((row) => row.key !== def.key), entry] });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.test_started", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision: live.revision, field: change.field, draftVersion: ready.draft.version } });
    return { testId };
  },
});

/** The test running on a workflow now, or null. At most one runs per workflow. */
export async function runningTestOf(ctx: QueryCtx, companyId: Id<"companies">, key: Doc<"workflowTests">["workflowKey"]) {
  const [running] = (await testsOf(ctx, companyId, key, 6)).filter((row) => row.status === "running");
  return running ?? null;
}

/** Ends a running test as stopped by this person: the screen's Stop button and chat's approved stop both come here. */
export async function stopTest(ctx: MutationCtx, test: Doc<"workflowTests">, by: Id<"members">) {
  if (test.status !== "running") throw userError("That test has already ended.");
  await endTest(ctx, test, "stopped", { by });
}

/** Stops a running test. New records follow what is live; records already on a side finish on it. */
export const stop = controlMutation({
  args: { workflow: v.string(), testId: v.id("workflowTests") },
  handler: async (ctx, args) => {
    const testing = testingFor(ctx, args.workflow);
    const test = await ctx.db.get(args.testId);
    if (!test || test.companyId !== ctx.companyId || test.workflowKey !== testing.entry.def.key) throw userError("That test isn't this workflow's.");
    await stopTest(ctx, test, ctx.member._id);
    return null;
  },
});

/**
 * The Owner makes the tested change the draft, ending the test if it is still running. Nothing goes live: they
 * publish the draft as any other, after its own Test run.
 */
export const promote = ownerMutation({
  fullPlan: true,
  args: { workflow: v.string(), testId: v.id("workflowTests"), expectedDraftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const testing = testingFor(ctx, args.workflow);
    const { def } = testing.entry;
    const test = await ctx.db.get(args.testId);
    if (!test || test.companyId !== ctx.companyId || test.workflowKey !== def.key) throw userError("That test isn't this workflow's.");
    if (test.promotedAt) throw userError("That change is already the draft.");
    if (def.live(ctx.company).revision !== test.revision) throw userError("A newer revision is live than the one this test ran against. Draft the change again on top of what is live.");
    const version = await store.writeDraft(ctx, def, store.settingsOf<unknown>(test), { expectedVersion: args.expectedDraftVersion, origin: "edit" });
    await endTest(ctx, test, "promoted", { by: ctx.member._id });
    await ctx.db.patch(test._id, { promotedAt: Date.now() });
    return { version };
  },
});

/**
 * Once a day: ends tests whose revision is no longer live, whose company switched Workflows off, that ran their full
 * length, or whose guardrail found the change doing clearly worse. Every running test, each in a step of its own: what a
 * test is judged by is read from its company's whole record.
 */
export const guard = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ checked: number; ended: number }> => {
    const running = await ctx.db
      .query("workflowTests")
      .withIndex("by_status", (q) => q.eq("status", "running"))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    if (!running.isDone) await ctx.scheduler.runAfter(0, internal.workflowsTests.guard, { cursor: running.continueCursor });
    let ended = 0;
    const [first, ...others] = running.page;
    if (first) {
      try {
        if (await ctx.runMutation(internal.workflowsTests.guardOne, { testId: first._id })) ended += 1;
      } catch {
        // Tried again in a step of its own, where its error is seen and stops nobody else's.
        others.unshift(first);
      }
    }
    for (const { _id: testId } of others) await ctx.scheduler.runAfter(0, internal.workflowsTests.guardOne, { testId });
    return { checked: running.page.length, ended };
  },
});

/** One running test: ended when its workflow is off or has a new revision, after its full length, or when the change does clearly worse. */
export const guardOne = internalMutation({
  args: { testId: v.id("workflowTests") },
  handler: async (ctx, args): Promise<boolean> => {
    const now = Date.now();
    const test = await ctx.db.get(args.testId);
    const company = test ? await ctx.db.get(test.companyId) : null;
    const testing = Object.values(TESTS).find((row) => row.entry.def.key === test?.workflowKey);
    if (!test || test.status !== "running" || !company || !testing) return false;
    const reason = !workflowsOn(company) ? "workflows_off" : testing.entry.def.live(company).revision !== test.revision ? "new_revision" : now - test.startedAt >= MAX_DAYS * DAY ? "full_length" : null;
    if (reason) {
      await endTest(ctx, test, reason);
      return true;
    }
    const reader = readerFor(testing.entry.name)!;
    const { rows } = await reader.rows(ctx, company._id, test.startedAt);
    const results = measureTest(rows, { testId: test._id, revision: test.revision, textCents: null, outcomeWords: reader.outcomeWords });
    if (!results.guard) return false;
    await endTest(ctx, test, "guardrail", { guardWords: results.guard });
    return true;
  },
});
