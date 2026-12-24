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
import { areaBuilders, workflowBuilders, type MemberAccess } from "./lib/builders";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { firstName } from "./lib/recruiter/applications";
import { DECLINE_FIXED } from "./lib/recruiter/decisions";
import { FOLLOW_UP, SEND_INVITATION } from "./lib/recruiter/invitations";
import { REMINDER_LIMITS, reminderDesignFor } from "./lib/recruiter/reminderRule";
import { AWAITING_FORM, type Stage } from "./lib/recruiter/schema";
import { recruiterSettings } from "./lib/recruiter/settings";
import { designedFollowUpEmail, footer, reminderValues } from "./lib/recruiter/words";
import { mayWorkflow } from "./lib/workflows/powers";
import {
  APPLICATION_REMINDERS,
  applicationChanges,
  applicationFingerprint,
  applicationNotes,
  applicationReminderSettingsValidator,
  checkedApplicationReminders,
  liveApplicationReminders,
  playbookHours,
  remindersSummary,
  type ApplicationFacts,
  type ApplicationReminderSettings,
} from "./lib/workflows/applicationReminders";
import { applicationScenarios, simulateApplication } from "./lib/workflows/applicationSim";
import { APPLICATION_REMINDER_SPEC, cleanDesign, compose, designSummary, forDisplay, messageDesignValidator, withoutPersonalLine } from "./lib/workflows/messageDesign";
import { aiWriting } from "./lib/workflows/messageWriter";
import { editedMessage, MESSAGE_EDIT, testedCases, type WorkflowAuthoring } from "./lib/workflows/authoring";
import { APPLICATION_CONTRACT } from "./lib/workflows/catalog";
import { holdWorkflow, resumeRunning, stopWorkflow } from "./lib/workflows/running";
import * as store from "./lib/workflows/store";

/** Recruiting area (convex/lib/areas.ts): refused to a member whose areas leave it out. */
const { companyQuery } = areaBuilders("recruiting");
const { draftMutation, testMutation, publishMutation, controlMutation, resumeMutation, deleteMutation } = workflowBuilders("recruiting");

const DEF: store.WorkflowDef<ApplicationReminderSettings> = {
  key: APPLICATION_REMINDERS,
  live: liveApplicationReminders,
  checked: checkedApplicationReminders,
  fingerprint: applicationFingerprint,
  changes: applicationChanges,
  // Invited applicants whose reminders were pinned at the invitation.
  inFlight: async (ctx, companyId) => {
    const invited = await ctx.db
      .query("applications")
      .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", "invited"))
      .take(store.IN_FLIGHT_LIMIT + 1);
    return store.inFlightOf(invited.length, invited.filter((row) => row.reminderRule && !row.reminderRule.endedAt).length, { one: "applicant's reminders", many: "applicants' reminders" });
  },
};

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
    aiWriting: aiWriting("recruiter"),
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
      canPublish: mayWorkflow(ctx.member, ctx.role, "publish"),
      canEdit: mayWorkflow(ctx.member, ctx.role, "draft"),
      canTest: mayWorkflow(ctx.member, ctx.role, "test"),
      canControl: mayWorkflow(ctx.member, ctx.role, "control"),
      canResume: mayWorkflow(ctx.member, ctx.role, "resume"),
      canDelete: mayWorkflow(ctx.member, ctx.role, "delete"),
      facts,
      playbookHours: playbookHours(company),
      notes: applicationNotes(shown, facts),
      recent: await recentApplications(ctx, company._id),
      message: {
        company: company.name,
        sender: `${recruiterSettings(company).fromName} (${company.name})`,
        replyTo: recruiterSettings(company).replyTo ?? "your hiring inbox once Gmail is connected",
        footer: footer({ fromName: recruiterSettings(company).fromName, company: company.name }),
        ai: facts.aiWriting!,
      },
      previewable: await previewable(ctx, company._id),
    };
  },
});

/** Applicants a reminder could go to now, for a preview with their own details. Nothing is sent. */
async function previewable(ctx: QueryCtx, companyId: Id<"companies">) {
  const rows: Doc<"applications">[] = [];
  for (const stage of AWAITING_FORM) rows.push(...(await ctx.db.query("applications").withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage)).order("desc").take(10)));
  const latest = rows.sort((a, b) => b._creationTime - a._creationTime).slice(0, 8);
  return Promise.all(
    latest.map(async (row) => {
      const need = row.needId ? await ctx.db.get(row.needId) : null;
      return { id: row._id, label: `${(await ctx.db.get(row.applicantId))?.name ?? "An applicant"}, ${need?.title ?? "no role"}` };
    }),
  );
}

/**
 * The reminder as it would read for one real applicant, under the wording being edited: their name and role filled in,
 * the link shown as "[secure link]", and what their record is missing. Nothing is sent, saved or charged, and no AI
 * writes anything: where AI would write, the preview says so.
 */
export const reminderPreview = companyQuery({
  args: { applicationId: v.id("applications"), message: messageDesignValidator },
  handler: async (ctx, args) => {
    const application = await ctx.db.get(args.applicationId);
    if (!application || application.companyId !== ctx.companyId) throw userError("That application isn't in your company.", "not_found");
    const applicant = await ctx.db.get(application.applicantId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    if (!applicant || !need) throw userError("That application has no role, so there's nothing to preview.");
    const settings = recruiterSettings(ctx.company);
    const parts = { company: ctx.company.name, fromName: settings.fromName, name: applicant.name, role: need.title, templates: ctx.company.recruiter?.templates };
    const design = cleanDesign(args.message);
    const ai = design.mode === "personalize" ? { line: "[AI writes one sentence here for this applicant when the reminder is due]" } : undefined;
    const email = designedFollowUpEmail(parts, design, ai);
    // Standard words greet without a name instead ("Hello,"); every other mode uses the field's fallback.
    const missing = design.mode === "standard" ? (firstName(applicant.name) ? [] : [{ token: "{first_name}", label: "Applicant first name", used: "no name: \"Hello,\"" }]) : compose(design, APPLICATION_REMINDER_SPEC, reminderValues(parts)).missing;
    return {
      to: applicant.name ?? "This applicant",
      subject: email.subject,
      body: forDisplay(email.body),
      missing,
      note: design.mode === "instructions" ? "AI writes this reminder from your instructions when it is due. Shown here: Recruiter's standard reminder, which goes if AI's words can't be used." : null,
      invitedUnder: application.invitedAt ? reminderDesignFor(ctx.company, application).revision : null,
    };
  },
});

export const saveDraft = draftMutation({
  args: { settings: applicationReminderSettingsValidator, expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => ({ version: await store.writeDraft(ctx, DEF, args.settings, { expectedVersion: args.expectedVersion, origin: "edit" }) }),
});

export const discardDraft = draftMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.discardDraft(ctx, APPLICATION_REMINDERS, args.expectedVersion),
});

export const keepDraftOnLive = draftMutation({
  args: { expectedVersion: v.number() },
  handler: async (ctx, args) => store.keepDraftOnLive(ctx, DEF, args.expectedVersion),
});

export const restoreRevision = draftMutation({
  args: { revision: v.number(), expectedVersion: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => store.restoreRevision(ctx, DEF, args.revision, args.expectedVersion),
});

/**
 * Pauses the published workflow (docs/workflows/08-running-work.md): new work follows the agent's Playbook; work
 * already started keeps its revision. Named with the live revision the person saw.
 */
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

/** Resumes the paused workflow: the revision already published applies to new work again. */
export const resume = resumeMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => resumeRunning(ctx, DEF, args.expectedRevision, workflowsOn(ctx.company)),
});

/** Deletes the published workflow: the agent follows its Playbook for new work; the revisions stay in the history. */
export const remove = deleteMutation({
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => store.deleteWorkflow(ctx, DEF, args.expectedRevision, { applicationReminderRule: undefined }),
});

/** Runs every case against these settings and keeps the result. Sends, charges and changes nothing. */
async function runTests(ctx: MutationCtx & MemberAccess, settings: ApplicationReminderSettings, draft: Doc<"workflowDrafts"> | null) {
  const facts = await companyFacts(ctx, ctx.company);
  const recruiter = recruiterSettings(ctx.company);
  const scenarios = applicationScenarios({ companyName: ctx.company.name, fromName: recruiter.fromName, timezone: ctx.company.timezone, templates: ctx.company.recruiter?.templates, facts });
  const runs = scenarios.map((scenario) => simulateApplication(settings, scenario));
  const cases = runs.map((run) => ({ scenario: run.scenario, title: run.title, outcome: run.outcome.kind, words: run.outcome.words, passed: run.passed, broken: run.broken, texts: run.texts, emails: run.emails, segments: run.segments, costCents: run.costCents, aiWrites: run.aiWrites }));
  const { runId, passed } = await store.recordRun(ctx, DEF, settings, draft, cases);
  return { runId, passed, runs };
}

/**
 * "Remind applicants to finish" for chat (lib/workflows/authoring.ts): the same checks, notes and Test run as the
 * screen. A request changes only the settings it names.
 */
export const APPLICATION_AUTHORING: WorkflowAuthoring<ApplicationReminderSettings> = {
  def: DEF,
  contract: APPLICATION_CONTRACT,
  name: "application_reminders",
  agentName: "Recruiter",
  href: "/app/agents/recruiter/playbook#workflows",
  area: "recruiting",
  fullPlan: false,
  words: (settings) => [
    { label: "Reminders", value: remindersSummary(settings.hours) },
    { label: "Reminder wording", value: designSummary(settings.message) },
  ],
  edit: {
    hours: {
      type: "array",
      optional: true,
      maxItems: REMINDER_LIMITS.reminders,
      items: { type: "number", integer: true, min: REMINDER_LIMITS.minHours, max: REMINDER_LIMITS.maxHours },
      description: `Hours after the application link for each reminder, in order (${REMINDER_LIMITS.minHours} to ${REMINDER_LIMITS.maxHours}, each later than the one before; one day is 24). An empty list sends no reminders. Give the whole list, including reminders that stay the same. Reminders only ever go to applicants who haven't finished.`,
    },
    message: MESSAGE_EDIT,
  },
  apply: (current, input) => {
    const message = editedMessage(current.message, input);
    return { hours: input.hours === undefined ? current.hours : (input.hours as number[]), ...(message ? { message } : {}) };
  },
  notes: async (ctx, company, settings) => applicationNotes(settings, await companyFacts(ctx, company)),
  test: async (ctx, settings, draft) => {
    const result = await runTests(ctx, settings, draft);
    return { passed: result.passed, cases: testedCases(result.runs) };
  },
  publish: (ctx, draftVersion, note) => publishApplicationReminders(ctx, draftVersion, note),
  rule: "applicationReminderRule",
};

/** The Test run: every case against the draft (or, with no draft, what is live), on a virtual clock. */
export const testRun = testMutation({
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
/** Publishes the reviewed draft: the screen's Publish and an Owner's approved chat request both come here. */
export async function publishApplicationReminders(ctx: MutationCtx & MemberAccess, draftVersion: number, note?: string): Promise<{ revision: number }> {
  if (!workflowsOn(ctx.company)) throw userError("Workflows aren't switched on for your company yet. Selestial will switch them on when your rollout starts; until then you can draft and test.", "not_allowed");
  const ready = await store.publishable(ctx, DEF, draftVersion);
  const message = cleanDesign(ready.settings.message ?? liveApplicationReminders(ctx.company).settings.message);
  await ctx.db.patch(ctx.companyId, { applicationReminderRule: { revision: ready.revision, hours: ready.settings.hours, message } });
  // Recruiter's own reminder template says the same, so the Playbook shows these words and they are what goes if
  // Workflows are switched off. AI's part has no place there: a personalized template is kept without its line, and
  // instructions leave the template as it was.
  if (message.mode !== "instructions") {
    const own = ctx.company.recruiter ?? {};
    const templates = { ...(own.templates ?? {}) };
    if (message.mode === "standard") delete templates.followUp;
    else templates.followUp = { subject: message.subject!, body: message.mode === "personalize" ? withoutPersonalLine(message.body!) : message.body! };
    if (JSON.stringify(templates.followUp ?? null) !== JSON.stringify(own.templates?.followUp ?? null)) {
      await ctx.db.patch(ctx.companyId, { recruiter: { ...own, templates } });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "company.recruiter_settings_changed", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { templates: "followUp", via: "workflow", revision: ready.revision } });
    }
  }
  await store.recordRevision(ctx, DEF, { revision: ready.revision, settings: ready.settings, changes: ready.changes, draft: ready.draft, runId: ready.run._id, note: note });
  return { revision: ready.revision };
}

export const publish = publishMutation({
  args: { draftVersion: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, args) => publishApplicationReminders(ctx, args.draftVersion, args.note),
});
