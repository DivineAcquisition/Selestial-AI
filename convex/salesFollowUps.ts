/**
 * The Sales agent's reminders to customers, for the Sales workspace and for the timer that brings one
 * due. A reminder coming due does not send anything by itself: it starts a run, which checks the
 * conversation as it is then and either stops the reminder with the reason or writes the message and
 * routes it by the Owner's permission.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { companyQuery, managerMutation } from "./lib/builders";
import { workflowHeld } from "./lib/dispatch/coverRule";
import { byMember, recordEvent } from "./lib/events";
import { userError } from "./lib/errors";
import { ownedFollowUp, planFollowUp, PURPOSE_WORDS, STOP_CONDITIONS } from "./lib/sales/agentFollowUps";
import { load, setNext } from "./lib/sales/agentOpportunity";
import { enqueueRun } from "./lib/sales/runs";
import { cleanDesign, designProblem, QUOTE_REMINDER_SPEC } from "./lib/workflows/messageDesign";
import { followUpOwnedBy } from "./lib/workflows/ownership";

const DAY = 24 * 60 * 60_000;

/** A reminder's time arrived. Asked twice (the timer and the sweep), it starts one run. */
export const due = internalMutation({
  args: { followUpId: v.id("salesFollowUps") },
  handler: async (ctx, args) => {
    const followUp = await ctx.db.get(args.followUpId);
    if (!followUp || followUp.status !== "scheduled" || followUp.dueAt > Date.now() + 60_000) return null;
    const opportunity = await ctx.db.get(followUp.opportunityId);
    if (!opportunity) {
      await ctx.db.patch(followUp._id, { status: "cancelled", stopReason: "The opportunity no longer exists.", doneAt: Date.now() });
      return null;
    }
    // On hold under the published workflow: it stays planned, and Sales' sweep asks again once it is resumed.
    const company = await ctx.db.get(followUp.companyId);
    if (company && followUpOwnedBy(company, followUp) && workflowHeld(company, "sales.quote_follow_up")) return null;
    return enqueueRun(ctx, opportunity, { trigger: "follow_up_due", key: `follow-up:${followUp._id}`, followUpId: followUp._id });
  },
});

/** What is planned, and what recently went or was stopped, with why each exists and what would stop it. */
export const list = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const scheduled = await ctx.db
      .query("salesFollowUps")
      .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.companyId).eq("status", "scheduled"))
      .take(200);
    const recent = [];
    for (const status of ["sent", "stopped", "skipped", "cancelled", "failed"] as const) {
      const rows = await ctx.db
        .query("salesFollowUps")
        .withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gt("dueAt", args.asOf - 14 * DAY))
        .order("desc")
        .take(40);
      recent.push(...rows);
    }
    const view = async (row: (typeof scheduled)[number]) => {
      const customer = await ctx.db.get(row.customerId);
      const opportunity = await ctx.db.get(row.opportunityId);
      return {
        followUpId: row._id,
        opportunityId: row.opportunityId,
        customer: customer?.name ?? "A prospect",
        purpose: row.purpose,
        purposeWords: PURPOSE_WORDS[row.purpose],
        attempt: row.attempt,
        maxAttempts: row.maxAttempts,
        dueAt: row.dueAt,
        status: row.status,
        reason: row.reason,
        preview: row.preview,
        stopReason: row.stopReason ?? null,
        stopsWhen: STOP_CONDITIONS[row.purpose],
        channel: opportunity?.channel ?? "sms",
        // Who sends it: the agent, unless a person is handling the conversation, in which case nothing is sent.
        by: opportunity?.followUps === "paused" ? ("held" as const) : ("sales" as const),
        doneAt: row.doneAt ?? null,
      };
    };
    return {
      scheduled: await Promise.all(scheduled.sort((a, b) => a.dueAt - b.dueAt).map(view)),
      recent: await Promise.all(recent.sort((a, b) => (b.doneAt ?? b.dueAt) - (a.doneAt ?? a.dueAt)).slice(0, 60).map(view)),
    };
  },
});

/** A person cancels one planned reminder. The opportunity then waits on them, not on the agent. */
export const cancel = managerMutation({
  fullPlan: true,
  args: { followUpId: v.id("salesFollowUps"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const followUp = await ownedFollowUp(ctx, ctx.companyId, args.followUpId);
    if (!followUp || followUp.status !== "scheduled") return null;
    const now = Date.now();
    await ctx.db.patch(followUp._id, { status: "cancelled", stopReason: args.note?.trim().slice(0, 300) || "Cancelled by a person.", doneAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "follow_up.cancelled", actor: byMember(ctx), subject: { table: "salesFollowUps", id: followUp._id }, data: { purpose: followUp.purpose, attempt: followUp.attempt } });
    const opportunity = await load(ctx, followUp.opportunityId).catch(() => null);
    if (opportunity) {
      await ctx.db.patch(opportunity._id, { humanTouches: opportunity.agent.humanTouches + 1 });
      await setNext(ctx, await load(ctx, opportunity._id), { what: "You cancelled the agent's reminder. Decide the next step, or have the agent pick it back up.", by: "owner", dueAt: now + DAY }, byMember(ctx));
    }
    return null;
  },
});

/**
 * A waiting quote reminder a person can still change: scheduled, a quote reminder, and the company's own. The
 * reminder's own checks still run when it is due, and sending still follows the Owner's permission for follow-ups.
 */
async function waitingQuoteReminder(ctx: Parameters<typeof ownedFollowUp>[0], companyId: Parameters<typeof ownedFollowUp>[1], followUpId: Parameters<typeof ownedFollowUp>[2]) {
  const followUp = await ownedFollowUp(ctx, companyId, followUpId);
  if (!followUp) throw userError("That reminder isn't your company's.", "not_found");
  if (followUp.status !== "scheduled") throw userError("That reminder has already been sent, stopped or cancelled, so it can't be changed.");
  if (followUp.purpose !== "quote") throw userError("Only a quote reminder can be changed here.");
  return followUp;
}

/**
 * A person writes this one reminder's words before it is due, or (body null) goes back to the workflow's wording.
 * The words are checked like a published "exact" design: the quote link, and {price} instead of a typed price. Nothing
 * else about the reminder changes, nothing is sent now, and no AI writes any of it.
 */
export const editWording = managerMutation({
  fullPlan: true,
  args: { followUpId: v.id("salesFollowUps"), subject: v.optional(v.string()), body: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const followUp = await waitingQuoteReminder(ctx, ctx.companyId, args.followUpId);
    if (args.body === null) {
      if (!followUp.personWording) return null;
      await ctx.db.patch(followUp._id, { personWording: undefined });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "follow_up.wording_reset", actor: byMember(ctx), subject: { table: "salesFollowUps", id: followUp._id }, data: { attempt: followUp.attempt } });
      return null;
    }
    const design = cleanDesign({ mode: "exact", subject: args.subject?.trim() || QUOTE_REMINDER_SPEC.standard.subject, body: args.body });
    const problem = designProblem(design, QUOTE_REMINDER_SPEC);
    if (problem) throw userError(problem);
    await ctx.db.patch(followUp._id, { personWording: { subject: design.subject!, body: design.body!, by: ctx.member._id, at: Date.now() } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "follow_up.wording_edited", actor: byMember(ctx), subject: { table: "salesFollowUps", id: followUp._id }, data: { attempt: followUp.attempt, ...(followUp.rule ? { ruleRevision: followUp.rule.revision } : {}) } });
    return null;
  },
});

/**
 * A person skips this one reminder. The next reminder in the sequence is planned under the same revision, its wait
 * counted from now. The last reminder can't be skipped: there would be nothing after it, so a person cancels it instead.
 */
export const skip = managerMutation({
  fullPlan: true,
  args: { followUpId: v.id("salesFollowUps") },
  handler: async (ctx, args) => {
    const followUp = await waitingQuoteReminder(ctx, ctx.companyId, args.followUpId);
    if (followUp.attempt >= followUp.maxAttempts) throw userError("This is the last reminder, so there is nothing to skip to. Cancel it instead.");
    const opportunity = await load(ctx, followUp.opportunityId).catch(() => null);
    if (!opportunity || opportunity.agent.stage !== "quote_sent") throw userError("The quote is no longer waiting on the customer, so this reminder will stop by itself.");
    const now = Date.now();
    await ctx.db.patch(followUp._id, { status: "skipped", stopReason: "Skipped by a person.", doneAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "follow_up.skipped", actor: byMember(ctx), subject: { table: "salesFollowUps", id: followUp._id }, data: { purpose: followUp.purpose, attempt: followUp.attempt } });
    const next = await planFollowUp(ctx, ctx.company, opportunity, { purpose: "quote", attempt: followUp.attempt + 1, reason: followUp.reason, preview: followUp.preview, quoteId: followUp.basis.quoteId, actor: byMember(ctx), pinned: followUp.rule ?? null });
    return { nextDueAt: next?.dueAt ?? null };
  },
});
