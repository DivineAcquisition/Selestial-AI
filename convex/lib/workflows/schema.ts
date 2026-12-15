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
};
