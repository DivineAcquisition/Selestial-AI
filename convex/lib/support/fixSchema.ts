/**
 * Help & Support fixes (docs/support/00-architecture.md, Phase 4): what a fix names and what Selestial keeps
 * about each one that ran. The logic is in ./fixes.ts.
 *
 * A fix is one of a short, explicit list. It names its target by id; the server checks the id belongs to the
 * caller's company and that the caller may make that change, every time, whatever the browser or the
 * assistant sent.
 *
 *  - supportFixes   one fix someone confirmed: who (a member, or staff in a support session), why, what it
 *                   looked like before and after, the result, and the request it was for. Kept with the
 *                   company; the Owner sees them in their support history.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { levelValidator } from "../permissionCatalog";
import { agentValidator } from "../statuses";

const buildItemValidator = v.union(v.literal("services"), v.literal("booking"), v.literal("agreements"), v.literal("standards"));

/** What a fix acts on. The kinds, who may run each and how, are in FIX_KINDS (./fixes.ts). */
export const fixTargetValidator = v.union(
  /** Ask the texting provider whether an unconfirmed text went; send it only if it never did. */
  v.object({ kind: v.literal("check_message"), messageId: v.id("messages") }),
  /** Try a failed or blocked piece of an agent's first work again. */
  v.object({ kind: v.literal("retry_first_work"), taskId: v.id("activationTasks") }),
  /** Prepare a failed part of the setup build again. */
  v.object({ kind: v.literal("retry_build_item"), item: buildItemValidator }),
  /** Make a worker's tax document again from their own answers. */
  v.object({ kind: v.literal("retry_tax_document"), cleanerId: v.id("cleaners") }),
  /** Resume an agent the company paused. */
  v.object({ kind: v.literal("resume_agent"), agent: agentValidator }),
  /** Change one action's level, exactly as the Permissions page does. */
  v.object({ kind: v.literal("change_level"), action: v.string(), level: levelValidator }),
  /** Run an issue's check again: it closes only if its records no longer show the problem. */
  v.object({ kind: v.literal("recheck_issue"), incidentId: v.id("incidents") }),
);
export type FixTarget = typeof fixTargetValidator.type;
export type FixKind = FixTarget["kind"];

/** One labelled value, as shown in a preview's "Now" and "After" and kept on the record. */
export const fixRowValidator = v.object({ label: v.string(), value: v.string() });
export type FixRow = typeof fixRowValidator.type;

/**
 * done: the change was made. started: it was handed to the worker or provider that does it, and its outcome
 * shows where that work is tracked. nothing: there was nothing to do any more. refused: it was not made, and
 * `words` says why.
 */
export const fixResultValidator = v.union(v.literal("done"), v.literal("started"), v.literal("nothing"), v.literal("refused"));
export type FixResult = typeof fixResultValidator.type;

/** Where the fix was confirmed. */
export const fixViaValidator = v.union(v.literal("help"), v.literal("assistant"), v.literal("issue"), v.literal("request"));

export const fixActorValidator = v.union(
  v.object({ kind: v.literal("member"), memberId: v.id("members") }),
  v.object({ kind: v.literal("staff"), staffId: v.id("staff"), sessionId: v.id("supportSessions") }),
);

export const fixTables = {
  supportFixes: defineTable({
    companyId: v.id("companies"),
    target: fixTargetValidator,
    /** What it was, in words, as the preview said it. */
    title: v.string(),
    actor: fixActorValidator,
    via: fixViaValidator,
    /** Why: required from staff, optional from the company's own people. */
    reason: v.optional(v.string()),
    requestId: v.optional(v.id("supportRequests")),
    before: v.array(fixRowValidator),
    after: v.array(fixRowValidator),
    result: fixResultValidator,
    words: v.string(),
    /** The Confirm press it came from: pressing twice runs it once. */
    clientKey: v.string(),
    at: v.number(),
  })
    .index("by_company_at", ["companyId", "at"])
    .index("by_company_key", ["companyId", "clientKey"])
    .index("by_request_at", ["requestId", "at"]),
};
