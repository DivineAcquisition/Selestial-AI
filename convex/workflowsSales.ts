/**
 * Selestial Workflows › Sales › "Follow up a sent quote" (docs/workflows/04-quote-follow-up.md): read it, keep a
 * draft, test it, publish it, restore an earlier revision. Publishing writes one rule Sales' reminder planner reads
 * (companies.quoteRule); nothing here plans, writes or sends a reminder itself.
 *
 * Who: Owners and Managers read, draft and test. Only the Owner publishes, as with the rest of the Sales Playbook,
 * and only while Selestial staff have switched Workflows on for the company. Every plan with Sales may use it (the
 * Owner's decision of 12 December 2026: built-in templates on every plan with the agent; Expand's "Advanced
 * workflow customization" is for custom workflows, not built yet).
 *
 * The reminder's wording is part of the workflow (the communication designer, docs/workflows/06-communication-designer.md):
 * Sales' standard words, the owner's exact words, a template AI personalizes or words AI writes from instructions,
 * drafted, tested and published with the waits. Reminders already planned keep the wording they were pinned with.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authorityFor } from "./lib/authority";
import { companyQuery, workflowBuilders, type MemberAccess } from "./lib/builders";
import { currentQuote, view } from "./lib/sales/agentOpportunity";
import { quoteService, quoteTotal } from "./lib/sales/agentQuotes";
import { designedQuoteReminder, quoteReminderValues } from "./lib/sales/words";
import { readProfile } from "./lib/compliance/profile";
import { agentName, agentSender } from "./lib/messaging/sender";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { mayWorkflow } from "./lib/workflows/powers";
import { FOLLOW_UP } from "./lib/sales/actions";
import { salesSettings } from "./lib/sales/settings";
import { businessSettingsOf } from "./lib/settings/business";
import { cleanDesign, compose, forDisplay, messageDesignValidator, QUOTE_REMINDER_SPEC } from "./lib/workflows/messageDesign";
import { aiWriting } from "./lib/workflows/messageWriter";
import { checkedQuoteFollowUp, liveQuoteFollowUp, playbookSteps, QUOTE_FOLLOW_UP, quoteFingerprint, quoteFollowUpSettingsValidator, quoteNotes, quoteWordingProblem } from "./lib/workflows/quoteFollowUp";
import { KIND_WORDS, QUOTE_FIELD_LABELS, quoteChanges, quoteFieldWords, type QuoteFollowUpSettings } from "./lib/workflows/quoteWords";
import { editedMessage, MESSAGE_EDIT, testedCases, type WorkflowAuthoring } from "./lib/workflows/authoring";
import { QUOTE_CONTRACT } from "./lib/workflows/catalog";
import { QUOTE_RULE_LIMITS, type QuoteStep } from "./lib/sales/quoteSteps";
import { SERVICE_KINDS, type ServiceKind } from "./lib/sales/serviceKinds";
import { quoteScenarios, simulateQuote } from "./lib/workflows/quoteSim";
import type { Level } from "./lib/workflows/simulate";
import { holdWorkflow, resumeRunning, stopWorkflow } from "./lib/workflows/running";
import * as store from "./lib/workflows/store";

const { draftMutation, testMutation, publishMutation, controlMutation, resumeMutation, deleteMutation } = workflowBuilders();

const DEF: store.WorkflowDef<QuoteFollowUpSettings> = {
  key: QUOTE_FOLLOW_UP,
  live: liveQuoteFollowUp,
  checked: checkedQuoteFollowUp,
  fingerprint: quoteFingerprint,
  changes: quoteChanges,
  // Quote reminders waiting to go under a published rule: each sequence keeps the rule it started under.
  inFlight: async (ctx, companyId) => {
    const waiting = await ctx.db
      .query("salesFollowUps")
      .withIndex("by_company_status_due", (q) => q.eq("companyId", companyId).eq("status", "scheduled"))
      .take(store.IN_FLIGHT_LIMIT + 1);
    return store.inFlightOf(waiting.length, waiting.filter((row) => row.purpose === "quote" && row.rule).length, { one: "quote reminder", many: "quote reminders" });
  },
};

/** What the Test run and the notes read from the company: its clock, hours, voice, quote terms and permission. */
async function companyFacts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">) {
  const [authority, profile] = await Promise.all([authorityFor(ctx, company._id, FOLLOW_UP), readProfile(ctx, company._id)]);
  const sales = salesSettings(company);
  const quiet = profile.messaging.quietHours;
  return {
    level: (authority.kind === "level" ? authority.level : "off") as Level,
    quietHours: quiet ? { start: quiet.start, end: quiet.end } : undefined,
    hours: businessSettingsOf(company).hours,
    voice: sales.voice,
    validDays: sales.quotes.validDays,
    playbookSteps: playbookSteps(company),
    aiWriting: aiWriting("sales"),
  };
}

const shortDate = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));

/** Open quotes a reminder could go to now, for a preview with their own details. Nothing is sent. */
async function previewable(ctx: QueryCtx, companyId: Id<"companies">) {
  const rows = await ctx.db.query("salesOpportunities").withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", "quoting")).order("desc").take(30);
  const out: { id: Id<"salesOpportunities">; label: string }[] = [];
  for (const row of rows) {
    if (row.milestone !== "quote_sent" || !row.customerId || out.length >= 10) continue;
    out.push({ id: row._id, label: `${(await ctx.db.get(row.customerId))?.name ?? "A prospect"} · by ${row.channel === "email" ? "email" : "text"}` });
  }
  return out;
}

/** The latest quote reminders that ran under a published revision, and how each ended. */
async function recentReminders(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  const rows: Doc<"salesFollowUps">[] = [];
  for (const status of ["scheduled", "sent", "stopped", "skipped", "cancelled", "failed"] as const) {
    rows.push(...(await ctx.db.query("salesFollowUps").withIndex("by_company_status_due", (q) => q.eq("companyId", companyId).eq("status", status)).order("desc").take(20)));
  }
  const ruled = rows.filter((row) => row.purpose === "quote" && row.rule !== undefined).sort((a, b) => b.dueAt - a.dueAt).slice(0, 10);
  return Promise.all(
    ruled.map(async (row) => ({ id: row._id, opportunityId: row.opportunityId, customer: (await ctx.db.get(row.customerId))?.name ?? "A prospect", status: row.status, dueAt: row.dueAt, attempt: row.attempt, maxAttempts: row.maxAttempts, revision: row.rule!.revision, stopReason: row.stopReason ?? null })),
  );
}

/** Everything the "Follow up a sent quote" screen shows. */
export const quoteFollowUp = companyQuery({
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
      level: facts.level,
      hoursListed: facts.hours.length > 0,
      playbookSteps: facts.playbookSteps,
      notes: quoteNotes(shown, { followUpLevel: facts.level, hoursListed: facts.hours.length > 0, validDays: facts.validDays, playbookSteps: facts.playbookSteps, aiWriting: facts.aiWriting }),
      recent: await recentReminders(ctx, company._id),
      message: { company: await agentSender(ctx, company), signature: facts.voice.signature, ai: facts.aiWriting },
      previewable: await previewable(ctx, company._id),
    };
  },
});

/**
 * One open quote's reminder under the wording being edited, with the customer's own details: what it would say, and
 * what their record is missing. The link shows as "[secure link]"; where AI would write, a labeled example stands in.
 * Nothing is sent, saved or charged.
 */
export const reminderPreview = companyQuery({
  args: { opportunityId: v.id("salesOpportunities"), message: messageDesignValidator },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.opportunityId);
    const opportunity = row && row.companyId === ctx.companyId ? view(row) : null;
    if (!opportunity) return null;
    const quote = await currentQuote(ctx, opportunity);
    if (!quote || quote.status !== "sent") return { to: null, channel: opportunity.agent.channel, subject: null, body: null, missing: [], note: "This quote isn't out with the customer any more, so no reminder would go." };
    const problem = quoteWordingProblem(args.message);
    const design = cleanDesign(args.message);
    const customer = await ctx.db.get(opportunity.customerId);
    const voice = { company: await agentSender(ctx, ctx.company), assistant: await agentName(ctx, ctx.company), tone: salesSettings(ctx.company).voice.tone, signature: salesSettings(ctx.company).voice.signature, firstContact: false, channel: opportunity.agent.channel };
    const input = { service: quoteService(quote), totalCents: quoteTotal(quote), validUntil: shortDate(quote.expiresAt, ctx.company.timezone) };
    const example = problem ? undefined : design.mode === "personalize" ? { line: QUOTE_REMINDER_SPEC.fixtures.line } : design.mode === "instructions" ? { body: QUOTE_REMINDER_SPEC.fixtures.body } : undefined;
    const words = designedQuoteReminder(customer?.name ?? "", voice, input, problem ? undefined : design, example);
    const missing = problem || design.mode === "standard" ? [] : compose(design, QUOTE_REMINDER_SPEC, quoteReminderValues(customer?.name ?? "", voice, input), example).missing;
    return {
      to: customer?.name ?? "A prospect",
      channel: opportunity.agent.channel,
      subject: opportunity.agent.channel === "email" ? words.subject : null,
      body: forDisplay(words.body),
      missing,
      note: problem ? `${problem} Until it's fixed, this shows Sales' standard words.` : example ? "The highlighted part is a labeled example: AI writes each customer's own when the reminder is due." : null,
    };
  },
});

export const saveDraft = draftMutation({
  fullPlan: true,
  args: { settings: quoteFollowUpSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

export const discardDraft = draftMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, QUOTE_FOLLOW_UP, args.expectedVersion),
});

export const keepDraftOnLive = draftMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, DEF, args.expectedVersion),
});

export const restoreRevision = draftMutation({
  fullPlan: true,
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, DEF, args.revision, args.expectedVersion),
});

/**
 * Pauses the published workflow (docs/workflows/08-running-work.md): new work follows the agent's Playbook; work
 * already started keeps its revision. Named with the live revision the person saw.
 */
export const pause = controlMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.pauseWorkflow(ctx, DEF, args.expectedRevision),
});

/** Puts the workflow on hold: new work follows the Playbook, and work already started waits until it is resumed (lib/workflows/running.ts). */
export const hold = controlMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => holdWorkflow(ctx, DEF, args.expectedRevision),
});

/** Stops the workflow: new work follows the Playbook, and work already started under it ends now. */
export const stop = controlMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => stopWorkflow(ctx, DEF, args.expectedRevision),
});

/** Resumes the paused workflow: the revision already published applies to new work again. */
export const resume = resumeMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => resumeRunning(ctx, DEF, args.expectedRevision, workflowsOn(ctx.company)),
});

/** Deletes the published workflow: the agent follows its Playbook for new work; the revisions stay in the history. */
export const remove = deleteMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.deleteWorkflow(ctx, DEF, args.expectedRevision, { quoteRule: undefined }),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
async function runTests(ctx: MutationCtx & MemberAccess, settings: QuoteFollowUpSettings, draft: Doc<"workflowDrafts"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const scenarios = quoteScenarios({ companyName: await agentSender(ctx, ctx.company), assistant: await agentName(ctx, ctx.company), timezone: ctx.company.timezone, tone: facts.voice.tone, signature: facts.voice.signature, level: facts.level, quietHours: facts.quietHours, hours: facts.hours, playbookSteps: facts.playbookSteps, validDays: facts.validDays });
  const runs = scenarios.map((scenario) => simulateQuote(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, segments: run.segments, costCents: run.costCents, ...(run.aiWrites ? { aiWrites: run.aiWrites } : {}) }));
  const { runId, passed } = await store.recordRun(ctx, DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/**
 * "Follow up a sent quote" for chat (lib/workflows/authoring.ts): the same checks, notes and Test run as the screen.
 * A request changes only the settings it names.
 */
export const QUOTE_AUTHORING: WorkflowAuthoring<QuoteFollowUpSettings> = {
  def: DEF,
  contract: QUOTE_CONTRACT,
  name: "quote_follow_up",
  agentName: "Sales",
  href: "/app/agents/sales/playbook#workflows",
  fullPlan: true,
  words: (settings) => (["kinds", "steps", "message"] as const).map((field) => ({ label: QUOTE_FIELD_LABELS[field], value: quoteFieldWords(field, settings) })),
  edit: {
    kinds: {
      type: "array",
      optional: true,
      minItems: 1,
      maxItems: SERVICE_KINDS.length,
      items: { type: "string", enum: SERVICE_KINDS },
      description: `Which quotes these reminders are for: ${SERVICE_KINDS.map((kind) => `${kind} (${KIND_WORDS[kind]})`).join(", ")}. Residential means homes. Quotes for the others keep the Playbook's timing.`,
    },
    steps: {
      type: "array",
      optional: true,
      minItems: 1,
      maxItems: QUOTE_RULE_LIMITS.steps,
      description: `Every reminder after the quote, in order; each wait counts from the message before it. Units: hours (${QUOTE_RULE_LIMITS.hours.min} to ${QUOTE_RULE_LIMITS.hours.max}), days (${QUOTE_RULE_LIMITS.days.min} to ${QUOTE_RULE_LIMITS.days.max}) or business_days (${QUOTE_RULE_LIMITS.business_days.min} to ${QUOTE_RULE_LIMITS.business_days.max}; "the next business day" is 1 business_days). Give the whole list, including reminders that stay the same.`,
      items: { type: "object", properties: { wait: { type: "number", integer: true, min: 1 }, unit: { type: "string", enum: ["hours", "days", "business_days"] } } },
    },
    message: MESSAGE_EDIT,
  },
  apply: (current, input) => {
    const message = editedMessage(current.message, input);
    return {
      kinds: input.kinds === undefined ? current.kinds : (input.kinds as ServiceKind[]),
      steps: input.steps === undefined ? current.steps : (input.steps as QuoteStep[]),
      ...(message ? { message } : {}),
    };
  },
  notes: async (ctx, company, settings) => {
    const facts = await companyFacts(ctx, company);
    return quoteNotes(settings, { followUpLevel: facts.level, hoursListed: facts.hours.length > 0, validDays: facts.validDays, playbookSteps: facts.playbookSteps, aiWriting: facts.aiWriting });
  },
  test: async (ctx, settings, draft) => {
    const result = await runTests(ctx, settings, draft);
    return { passed: result.passed, cases: testedCases(result.runs) };
  },
  publish: (ctx, draftVersion, note) => publishQuoteFollowUp(ctx, draftVersion, note),
  rule: "quoteRule",
};

/** The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock. */
export const testRun = testMutation({
  fullPlan: true,
  args: { draftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const { settings, draft } = await store.settingsToTest(ctx, DEF, args.draftVersion);
    const result = await runTests(ctx, settings, draft);
    return { runId: result.runId, passed: result.passed, runs: result.runs, fingerprint: quoteFingerprint(settings) };
  },
});

/**
 * Publishes the reviewed draft, under the same checks as every workflow (lib/workflows/store.ts#publishable). Quotes
 * already being followed up keep the revision they started under; quotes sent from now on follow this one.
 */
/** Publishes the reviewed draft: the screen's Publish and an Owner's approved chat request both come here. */
export async function publishQuoteFollowUp(ctx: MutationCtx & MemberAccess, draftVersion: number, note?: string): Promise<{ revision: number }> {
  if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
  const ready = await store.publishable(ctx, DEF, draftVersion);
  // Standard wording is stored as none, so reminders pinned before wording was part of the rule read the same.
  const message = cleanDesign(ready.settings.message);
  await ctx.db.patch(ctx.companyId, { quoteRule: { revision: ready.revision, kinds: ready.settings.kinds, steps: ready.settings.steps, ...(message.mode === "standard" ? {} : { message }) } });
  await store.recordRevision(ctx, DEF, { revision: ready.revision, settings: ready.settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note: note });
  return { revision: ready.revision };
}

export const publish = publishMutation({
  fullPlan: true,
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => publishQuoteFollowUp(ctx, args.draftVersion, args.note),
});
