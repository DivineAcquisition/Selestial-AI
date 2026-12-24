/**
 * Selestial Workflows' own records (docs/workflows/03-callout-cover.md §Data). A workflow's live behaviour is not
 * stored here: it is read from the settings the agent already uses, so it cannot drift from them. These tables
 * keep what supervising a change needs:
 *
 *  - workflowDrafts     one editable draft per company and workflow, with the live settings it started from
 *  - workflowRevisions  every published revision, never edited: who, when, what changed and the test it passed
 *  - workflowTestRuns   each Test run: the exact settings it ran on and how every case ended. Kept apart from
 *                       business analytics; a run sends, charges and changes nothing
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { complaintSettingsValidator } from "../clientCare/complaintRule";
import { returnOfferSettingsValidator } from "../retention/returnOfferRule";
import { applicationReminderSettingsValidator } from "./applicationReminders";
import { calloutSettingsValidator } from "./callout";
import { quoteFollowUpSettingsValidator } from "./quoteFollowUp";

/** Every workflow Selestial offers. Each has its own settings; a row's key says which shape its settings have. */
export const workflowKeyValidator = v.union(v.literal("dispatch.callout_cover"), v.literal("sales.quote_follow_up"), v.literal("recruiter.application_reminders"), v.literal("care.complaint_handling"), v.literal("retention.return_offers"));
export type WorkflowKey = typeof workflowKeyValidator.type;
const settingsValidator = v.union(calloutSettingsValidator, quoteFollowUpSettingsValidator, applicationReminderSettingsValidator, complaintSettingsValidator, returnOfferSettingsValidator);

const runCaseValidator = v.object({
  scenario: v.string(),
  title: v.string(),
  outcome: v.string(),
  words: v.string(),
  passed: v.boolean(),
  broken: v.array(v.string()),
  texts: v.number(),
  /** Emails a case would send. Absent for workflows that only text. */
  emails: v.optional(v.number()),
  segments: v.number(),
  costCents: v.number(),
  /** AI writes a case would be charged for in live use. The Test run itself never calls AI. */
  aiWrites: v.optional(v.number()),
});

export const workflowTables = {
  workflowDrafts: defineTable({
    companyId: v.id("companies"),
    workflowKey: workflowKeyValidator,
    settings: settingsValidator,
    /** The live settings when the draft started (or was last brought up to date), so a change made elsewhere since is seen. */
    basedOn: v.object({ revision: v.number(), fingerprint: v.string() }),
    /** Goes up on every save. A test run and a publish are bound to the version they were made on. */
    version: v.number(),
    /** Where the draft came from: a person's edit, an earlier revision restored, or Selestial AI. */
    origin: v.union(v.literal("edit"), v.literal("restore"), v.literal("chat")),
    restoredFrom: v.optional(v.number()),
    createdBy: v.id("members"),
    createdAt: v.number(),
    updatedBy: v.id("members"),
    updatedAt: v.number(),
  }).index("by_company_key", ["companyId", "workflowKey"]),

  workflowRevisions: defineTable({
    companyId: v.id("companies"),
    workflowKey: workflowKeyValidator,
    revision: v.number(),
    settings: settingsValidator,
    /** What this revision changed from the one before it, in the owner's words. */
    changes: v.array(v.object({ label: v.string(), before: v.string(), after: v.string() })),
    note: v.optional(v.string()),
    publishedBy: v.id("members"),
    publishedAt: v.number(),
    testRunId: v.id("workflowTestRuns"),
    restoredFrom: v.optional(v.number()),
  }).index("by_company_key_revision", ["companyId", "workflowKey", "revision"]),

  workflowTestRuns: defineTable({
    companyId: v.id("companies"),
    workflowKey: workflowKeyValidator,
    settings: settingsValidator,
    fingerprint: v.string(),
    /** The draft and version it ran on, when it ran on a draft. Publishing needs a passing run of that exact pair. */
    draftId: v.optional(v.id("workflowDrafts")),
    draftVersion: v.optional(v.number()),
    cases: v.array(runCaseValidator),
    passed: v.boolean(),
    by: v.id("members"),
    at: v.number(),
  }).index("by_company_key_at", ["companyId", "workflowKey", "at"]),

  /**
   * A one-setting test (docs/workflows/15-one-setting-tests.md): the Owner's draft that changes one setting, run on
   * half of new records ("b") against what is live ("a") on the other half. Started only by the Owner, from the draft
   * version they reviewed; stopped by a person, by its guardrail, after its full length, or by a new revision. Its
   * winner becomes a draft only when the Owner promotes it, and goes live only when they publish that draft.
   */
  workflowTests: defineTable({
    companyId: v.id("companies"),
    workflowKey: workflowKeyValidator,
    /** The live revision it runs against: "a" is this revision, "b" is it with one setting changed. */
    revision: v.number(),
    field: v.string(),
    label: v.string(),
    before: v.string(),
    after: v.string(),
    /** The draft's whole settings, so promoting the change rebuilds exactly that draft. */
    settings: settingsValidator,
    draftVersion: v.number(),
    testRunId: v.id("workflowTestRuns"),
    status: v.union(v.literal("running"), v.literal("ended")),
    startedAt: v.number(),
    startedBy: v.id("members"),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.id("members")),
    /** Why it ended: a person stopped it, its guardrail, its full length, a new revision, Workflows switched off, or promoted. */
    endReason: v.optional(v.union(v.literal("stopped"), v.literal("guardrail"), v.literal("full_length"), v.literal("new_revision"), v.literal("workflows_off"), v.literal("promoted"))),
    /** The guardrail's words, when it stopped the test. */
    guardWords: v.optional(v.string()),
    /** The draft version promoting it wrote, if the Owner promoted it. */
    promotedAt: v.optional(v.number()),
  })
    .index("by_company_key_started", ["companyId", "workflowKey", "startedAt"])
    .index("by_status", ["status"]),
};
