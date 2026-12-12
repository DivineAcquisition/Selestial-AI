/**
 * Selestial Workflows › Sales › "Follow up a sent quote" (docs/workflows/04-quote-follow-up.md): read it, keep a
 * draft, test it, publish it, restore an earlier revision. Publishing writes one rule Sales' reminder planner reads
 * (companies.quoteRule); nothing here plans, writes or sends a reminder itself.
 *
 * Who: Owners and Managers read, draft and test. Only the Owner publishes, as with the rest of the Sales Playbook,
 * and only while Selestial staff have switched Workflows on for the company. Every plan with Sales may use it (the
 * Owner's decision of 12 December 2026: built-in templates on every plan with the agent; Expand's "Advanced
 * workflow customization" is for custom workflows, not built yet).
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authorityFor } from "./lib/authority";
import { companyQuery, managerMutation, ownerMutation, type MemberAccess } from "./lib/builders";
import { readProfile } from "./lib/compliance/profile";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { isManager, isOwner } from "./lib/roles";
import { FOLLOW_UP } from "./lib/sales/actions";
import { salesSettings } from "./lib/sales/settings";
import { businessSettingsOf } from "./lib/settings/business";
import { checkedQuoteFollowUp, liveQuoteFollowUp, playbookSteps, QUOTE_FOLLOW_UP, quoteFingerprint, quoteFollowUpSettingsValidator, quoteNotes } from "./lib/workflows/quoteFollowUp";
import { quoteChanges, type QuoteFollowUpSettings } from "./lib/workflows/quoteWords";
import { quoteScenarios, simulateQuote } from "./lib/workflows/quoteSim";
import type { Level } from "./lib/workflows/simulate";
import * as store from "./lib/workflows/store";

const DEF: store.WorkflowDef<QuoteFollowUpSettings> = { key: QUOTE_FOLLOW_UP, live: liveQuoteFollowUp, checked: checkedQuoteFollowUp, fingerprint: quoteFingerprint, changes: quoteChanges };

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
  };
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
      canPublish: isOwner(ctx.role),
      canEdit: isManager(ctx.role),
      level: facts.level,
      hoursListed: facts.hours.length > 0,
      playbookSteps: facts.playbookSteps,
      notes: quoteNotes(shown, { followUpLevel: facts.level, hoursListed: facts.hours.length > 0, validDays: facts.validDays, playbookSteps: facts.playbookSteps }),
      recent: await recentReminders(ctx, company._id),
    };
  },
});

export const saveDraft = managerMutation({
  fullPlan: true,
  args: { settings: quoteFollowUpSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

export const discardDraft = managerMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, QUOTE_FOLLOW_UP, args.expectedVersion),
});

export const keepDraftOnLive = managerMutation({
  fullPlan: true,
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, DEF, args.expectedVersion),
});

export const restoreRevision = managerMutation({
  fullPlan: true,
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, DEF, args.revision, args.expectedVersion),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
async function runTests(ctx: MutationCtx & MemberAccess, settings: QuoteFollowUpSettings, draft: Doc<"workflowDrafts"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const scenarios = quoteScenarios({ companyName: ctx.company.name, timezone: ctx.company.timezone, tone: facts.voice.tone, signature: facts.voice.signature, level: facts.level, quietHours: facts.quietHours, hours: facts.hours, playbookSteps: facts.playbookSteps, validDays: facts.validDays });
  const runs = scenarios.map((scenario) => simulateQuote(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, segments: run.segments, costCents: run.costCents }));
  const { runId, passed } = await store.recordRun(ctx, DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/** The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock. */
export const testRun = managerMutation({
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
export const publish = ownerMutation({
  fullPlan: true,
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
    const ready = await store.publishable(ctx, DEF, args.draftVersion);
    await ctx.db.patch(ctx.companyId, { quoteRule: { revision: ready.revision, kinds: ready.settings.kinds, steps: ready.settings.steps } });
    await store.recordRevision(ctx, DEF, { revision: ready.revision, settings: ready.settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note: args.note });
    return { revision: ready.revision };
  },
});
