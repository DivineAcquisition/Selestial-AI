/**
 * Selestial Workflows › Recruiter › "Remind applicants to finish" (docs/workflows/05-application-reminders.md): read
 * it, keep a draft, test it, publish it, restore an earlier revision. Publishing writes one rule Recruiter's reminder
 * sweep reads (companies.applicationReminderRule); nothing here sends a link or a reminder itself, and nothing here
 * changes whether Recruiter may send by itself: that stays with What Recruiter sends and Permissions.
 *
 * Who: Owners and Managers read, draft and test. Only the Owner publishes, as with the rest of Recruiter's Playbook,
 * and only while Selestial staff have switched Workflows on for the company. Every plan with Recruiter may use it,
 * the Recruiter plan included (the Owner's decision of 12 December 2026: built-in templates on every plan with the
 * agent). Members whose areas leave out recruiting are refused, as everywhere in Recruiter.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { authorityFor } from "./lib/authority";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { DECLINE_FIXED } from "./lib/recruiter/decisions";
import { FOLLOW_UP, SEND_INVITATION } from "./lib/recruiter/invitations";
import type { Stage } from "./lib/recruiter/schema";
import { recruiterSettings } from "./lib/recruiter/settings";
import { isManager, isOwner } from "./lib/roles";
import {
  APPLICATION_REMINDERS,
  applicationChanges,
  applicationFingerprint,
  applicationNotes,
  applicationReminderSettingsValidator,
  checkedApplicationReminders,
  liveApplicationReminders,
  playbookHours,
  type ApplicationFacts,
  type ApplicationReminderSettings,
} from "./lib/workflows/applicationReminders";
import { applicationScenarios, simulateApplication } from "./lib/workflows/applicationSim";
import * as store from "./lib/workflows/store";

/** Recruiting area (convex/lib/areas.ts): refused to a member whose areas leave it out. */
const { companyQuery, managerMutation, ownerMutation } = areaBuilders("recruiting");

const DEF: store.WorkflowDef<ApplicationReminderSettings> = { key: APPLICATION_REMINDERS, live: liveApplicationReminders, checked: checkedApplicationReminders, fingerprint: applicationFingerprint, changes: applicationChanges };

const acts = async (ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, action: string) => {
  const authority = await authorityFor(ctx, companyId, action);
  return authority.kind === "level" && (authority.level === "execute" || authority.level === "execute_and_report");
};

/** What the Test run and the notes read from the company: who sends by itself, the sending hours and the link's life. */
async function companyFacts(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<ApplicationFacts> {
  const settings = recruiterSettings(company);
  const [links, reminders, declines] = await Promise.all([acts(ctx, company._id, SEND_INVITATION), acts(ctx, company._id, FOLLOW_UP), acts(ctx, company._id, DECLINE_FIXED)]);
  return {
    linksAutomatic: links && settings.invitationMode === "auto",
    remindersAutomatic: reminders,
    declinesAutomatic: declines,
    sendFromMinute: settings.sendFromMinute,
    sendUntilMinute: settings.sendUntilMinute,
    sendDays: settings.sendDays,
    linkTtlDays: settings.linkTtlDays,
  };
}

const RECENT_STAGES: readonly Stage[] = ["invited", "application_started", "application_submitted", "screening", "decision_pending"];

/** The latest applications invited under a published revision, and where each stands. */
async function recentApplications(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  const rows: Doc<"applications">[] = [];
  for (const stage of RECENT_STAGES) {
    rows.push(...(await ctx.db.query("applications").withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage)).order("desc").take(20)));
  }
  const pinned = rows.filter((row) => row.reminderRule !== undefined && row.invitedAt !== undefined).sort((a, b) => b.invitedAt! - a.invitedAt!).slice(0, 10);
  return Promise.all(
    pinned.map(async (row) => ({
      id: row._id,
      applicant: (await ctx.db.get(row.applicantId))?.name ?? "An applicant",
      stage: row.stage,
      invitedAt: row.invitedAt!,
      remindersSent: row.followUpsSent,
      reminders: row.reminderRule!.hours.length,
      revision: row.reminderRule!.revision,
      submittedAt: row.submittedAt ?? null,
    })),
  );
}

/** Everything the "Remind applicants to finish" screen shows. */
export const applicationReminders = companyQuery({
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
      facts,
      playbookHours: playbookHours(company),
      notes: applicationNotes(shown, facts),
      recent: await recentApplications(ctx, company._id),
    };
  },
});

export const saveDraft = managerMutation({
  args: { settings: applicationReminderSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

export const discardDraft = managerMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, APPLICATION_REMINDERS, args.expectedVersion),
});

export const keepDraftOnLive = managerMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, DEF, args.expectedVersion),
});

export const restoreRevision = managerMutation({
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, DEF, args.revision, args.expectedVersion),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
async function runTests(ctx: MutationCtx & MemberAccess, settings: ApplicationReminderSettings, draft: Doc<"workflowDrafts"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const recruiter = recruiterSettings(ctx.company);
  const scenarios = applicationScenarios({ companyName: ctx.company.name, fromName: recruiter.fromName, timezone: ctx.company.timezone, templates: ctx.company.recruiter?.templates, facts });
  const runs = scenarios.map((scenario) => simulateApplication(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, emails: run.emails, segments: run.segments, costCents: run.costCents }));
  const { runId, passed } = await store.recordRun(ctx, DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/** The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock. */
export const testRun = managerMutation({
  args: { draftVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const { settings, draft } = await store.settingsToTest(ctx, DEF, args.draftVersion);
    const result = await runTests(ctx, settings, draft);
    return { runId: result.runId, passed: result.passed, runs: result.runs, fingerprint: applicationFingerprint(settings) };
  },
});

/**
 * Publishes the reviewed draft, under the same checks as every workflow (lib/workflows/store.ts#publishable).
 * Applications already invited keep the revision they were invited under; links sent from now on follow this one.
 */
export const publish = ownerMutation({
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
    const ready = await store.publishable(ctx, DEF, args.draftVersion);
    await ctx.db.patch(ctx.companyId, { applicationReminderRule: { revision: ready.revision, hours: ready.settings.hours } });
    await store.recordRevision(ctx, DEF, { revision: ready.revision, settings: ready.settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note: args.note });
    return { revision: ready.revision };
  },
});
