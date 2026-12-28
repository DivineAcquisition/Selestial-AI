/**
 * Follow-ups: one planned reminder at a time, each with a reason, a number in a sequence that ends, and
 * the conditions that stop it. The agent never restarts a sequence by itself: when the last reminder has
 * gone unanswered, the opportunity goes to a person with that fact.
 *
 * A reminder is a row first and a message later. When it comes due it is held against the conversation
 * as it is then (`dueProblem`): a reply, a decline, an opt-out, a booking, a revised or expired quote, or
 * a person stepping in each stop it, with the reason kept. Only then does the agent write the message, and
 * that message goes through the same permission and the same sending policy as any other.
 *
 * One opportunity is followed up on one channel, the one the person used, so nobody is chased by text
 * and by email for the same thing.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { recordEvent, type Actor } from "../events";
import { quietUntil } from "../messaging/policy";
import { workflowsOn } from "../dispatch/coverRule";
import { businessSettingsOf } from "../settings/business";
import type { FollowUpPurpose } from "./agentSchema";
import { currentQuote, isOpen, type Opp } from "./agentOpportunity";
import { reminderProblem } from "./decide";
import { quoteRuleFor, stepDueAt } from "./quoteRule";
import type { QuotePin } from "./quoteSteps";
import { LIMITS, salesSettings } from "./settings";
import { claimedBy } from "../workflows/custom/claims";
import type { Owned } from "../workflows/ownership";

type Ctx = QueryCtx | MutationCtx;
const HOUR = 60 * 60_000;

export { PURPOSE_WORDS, STOP_CONDITIONS } from "./followUpWords";

/**
 * The Owner's waits for a sequence. Booking details asked for after a quote was accepted are a
 * `missing_info` reminder that names the quote; they follow the Playbook's "after a quote is accepted"
 * timing (`bookingHours`), which is what the Playbook has always said they do.
 */
export function sequenceHours(company: Doc<"companies">, purpose: FollowUpPurpose, options: { quoteId?: unknown } = {}): number[] {
  const settings = salesSettings(company).followUp;
  if (purpose === "missing_info") return options.quoteId !== undefined ? settings.bookingHours : settings.missingInfoHours;
  if (purpose === "quote") return settings.quoteHours;
  if (purpose === "agreement" || purpose === "deposit") return settings.bookingHours;
  return [];
}

export async function openFollowUps(ctx: Ctx, opportunity: Pick<Doc<"salesOpportunities">, "_id" | "companyId">): Promise<Doc<"salesFollowUps">[]> {
  const rows = await ctx.db
    .query("salesFollowUps")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", opportunity.companyId).eq("opportunityId", opportunity._id))
    .take(100);
  return rows.filter((row) => row.status === "scheduled");
}

/**
 * The owner's quote follow-up rule a quote reminder follows, or null for the Playbook's timing. A sequence keeps the
 * rule it started under (`pinned`, from the reminder before; null when that one followed the Playbook), and a new
 * sequence takes the rule for this kind of work. With Workflows switched off, no rule applies at all.
 */
export function quoteRuleUsed(company: Doc<"companies">, opportunity: Pick<Opp, "agent"> & { _id?: string }, pinned: QuotePin | null | undefined): QuotePin | null {
  if (!workflowsOn(company)) return null;
  return pinned !== undefined ? pinned : quoteRuleFor(company, opportunity.agent.kind, opportunity._id);
}

/** The company's own workflow that has this kind of reminder for this opportunity (lib/workflows/custom/claims.ts), or null. A date a customer named is not one of them. */
export async function workflowFollowsUp(ctx: Ctx, company: Doc<"companies">, opportunity: Pick<Opp, "_id">, purpose: FollowUpPurpose, quoteId: Id<"salesQuotes"> | undefined): Promise<Owned | null> {
  if (purpose === "quote") return claimedBy(ctx, company, quoteId, "quote.follow_up");
  return purpose === "missing_info" && quoteId === undefined ? claimedBy(ctx, company, opportunity._id, "inquiry.follow_up") : null;
}

/**
 * Plans the reminder numbered `attempt` in a sequence, if the sequence has one. Returns null when it
 * does not: the sequence is over. Planning the same reminder twice plans it once. One that already went is not sent
 * again: the next in the sequence is planned. One that was stopped or cancelled is planned afresh, never handed back
 * as if it were still coming (a conversation a person took and gave back was promised a reminder that never went).
 */
export async function planFollowUp(
  ctx: MutationCtx,
  company: Doc<"companies">,
  opportunity: Opp,
  input: { purpose: FollowUpPurpose; attempt: number; reason: string; preview: string; quoteId?: Id<"salesQuotes">; at?: number; actor: Actor; pinned?: QuotePin | null },
): Promise<Doc<"salesFollowUps"> | null> {
  // The company's own workflow follows up on this quote, or on this inquiry: nothing of Sales' own is planned beside it.
  if (await workflowFollowsUp(ctx, company, opportunity, input.purpose, input.quoteId)) return null;
  // A quote reminder follows the owner's published rule for its kind of work, when there is one (lib/sales/quoteRule.ts).
  const rule = input.purpose === "quote" ? quoteRuleUsed(company, opportunity, input.pinned) : null;
  const hours = sequenceHours(company, input.purpose, { quoteId: input.quoteId });
  // Never more than the limit, whatever a sequence saved or published before it was three.
  const count = Math.min(LIMITS.reminders, rule ? rule.steps.length : hours.length);
  const now = Date.now();
  // A date the customer named is its own single reminder; the others follow the Owner's timing.
  const dated = input.purpose === "requested_date" || input.purpose === "deferred";
  // One check-in, as the customer was promised: a second was planned for a month later, never went, and kept the lead waiting on them.
  if (input.attempt > (dated ? 1 : count)) return null;
  const wanted = dated ? (input.at ?? now + 30 * 24 * HOUR) : rule ? stepDueAt(rule.steps[input.attempt - 1], now, company.timezone, businessSettingsOf(company).hours) : now + hours[input.attempt - 1] * HOUR;
  // A reminder is Sales reaching out, not answering. It waits for the end of the company's quiet hours even when
  // the company lets work messages through at night. The customer's own time zone is not known, so the company's is used.
  const quiet = (await readProfile(ctx, company._id)).messaging.quietHours;
  const dueAt = quiet ? (quietUntil(wanted, company.timezone, quiet) ?? wanted) : wanted;
  const key = `${opportunity._id}:${input.purpose}:${input.attempt}:${input.quoteId ?? ""}:${dated ? dueAt : (opportunity.lastInboundAt ?? 0)}`;
  const existing = await ctx.db
    .query("salesFollowUps")
    .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key))
    .first();
  if (existing?.status === "scheduled") return existing;
  if (existing && (existing.status === "sent" || existing.status === "skipped")) return dated ? null : planFollowUp(ctx, company, opportunity, { ...input, attempt: input.attempt + 1 });
  if (existing) await ctx.db.patch(existing._id, { key: `${key}:${existing._id}` });
  // One sequence at a time: a new kind of reminder replaces what was planned for an earlier step.
  for (const row of await openFollowUps(ctx, opportunity)) await ctx.db.patch(row._id, { status: "cancelled", stopReason: "Replaced by a later step.", doneAt: now });
  const followUpId = await ctx.db.insert("salesFollowUps", {
    companyId: company._id,
    opportunityId: opportunity._id,
    customerId: opportunity.customerId,
    purpose: input.purpose,
    attempt: input.attempt,
    maxAttempts: dated ? 1 : count,
    dueAt,
    status: "scheduled",
    reason: input.reason.slice(0, 300),
    preview: input.preview.slice(0, 1200),
    // The key belongs to the reminder that is planned: one that was stopped gives it up.
    key,
    basis: { lastInboundAt: opportunity.lastInboundAt, ...(input.quoteId ? { quoteId: input.quoteId } : {}) },
    ...(rule ? { rule } : {}),
    createdBy: input.actor,
    createdAt: now,
  });
  await ctx.scheduler.runAt(dueAt, internal.salesFollowUps.due, { followUpId });
  await recordEvent(ctx, { companyId: company._id, type: "follow_up.scheduled", actor: input.actor, subject: { table: "salesFollowUps", id: followUpId }, data: { purpose: input.purpose, attempt: input.attempt, dueAt, ...(rule ? { ruleRevision: rule.revision } : {}) } });
  return (await ctx.db.get(followUpId))!;
}

/**
 * Picks a sequence back up where a person's turn in the conversation stopped it: the reminder after the last one that
 * went, under the rule the sequence started with. "over" when the last reminder has gone and only a person can decide.
 */
export async function resumeFollowUps(ctx: MutationCtx, company: Doc<"companies">, opportunity: Opp, input: { purpose: FollowUpPurpose; quoteId: Id<"salesQuotes">; reason: string; preview: string; actor: Actor }): Promise<Doc<"salesFollowUps"> | "over" | null> {
  const rows = (await ctx.db
    .query("salesFollowUps")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", opportunity._id))
    .take(100)).filter((row) => row.purpose === input.purpose && row.basis.quoteId === input.quoteId);
  const planned = rows.find((row) => row.status === "scheduled");
  if (planned) return planned;
  // Details are chased only once they were asked for: a first message still waiting for approval has no reminder yet.
  if (!rows.length && input.purpose !== "quote") return null;
  const gone = rows.filter((row) => row.status === "sent" || row.status === "skipped").sort((a, b) => b.attempt - a.attempt)[0];
  if (gone && gone.attempt >= gone.maxAttempts) return "over";
  const before = gone ?? rows.at(-1);
  return planFollowUp(ctx, company, opportunity, { ...input, attempt: (gone?.attempt ?? 0) + 1, ...(before && input.purpose === "quote" ? { pinned: before.rule ?? null } : {}) });
}

/** Ends every planned reminder for an opportunity, with why. Called the moment a stop condition is met, not only when one comes due. */
export async function stopFollowUps(ctx: MutationCtx, opportunity: Pick<Doc<"salesOpportunities">, "_id" | "companyId">, why: string, actor: Actor, status: "stopped" | "cancelled" = "stopped"): Promise<number> {
  const rows = await openFollowUps(ctx, opportunity);
  const now = Date.now();
  for (const row of rows) {
    await ctx.db.patch(row._id, { status, stopReason: why.slice(0, 300), doneAt: now });
    await recordEvent(ctx, { companyId: row.companyId, type: `follow_up.${status}`, actor, subject: { table: "salesFollowUps", id: row._id }, data: { purpose: row.purpose, attempt: row.attempt } });
  }
  return rows.length;
}

/**
 * Why a reminder that has come due must not go, or null when it still should. Read from the
 * conversation and the opportunity as they are at that moment, never as they were when it was planned.
 */
export async function dueProblem(ctx: Ctx, opportunity: Opp, followUp: Doc<"salesFollowUps">): Promise<string | null> {
  const company = await ctx.db.get(opportunity.companyId);
  const owned = company ? await workflowFollowsUp(ctx, company, opportunity, followUp.purpose, followUp.basis.quoteId) : null;
  if (owned) return `“${owned.workflow}” follows up from here.`;
  // The quote is read only for a quote reminder, as before; the decision itself is lib/sales/decide.ts, shared with replay.
  const quote = followUp.purpose === "quote" ? await currentQuote(ctx, opportunity) : null;
  return reminderProblem({
    stage: opportunity.agent.stage,
    takeover: Boolean(opportunity.agent.takeover),
    nextBy: opportunity.agent.next?.by ?? null,
    lastInboundAt: opportunity.lastInboundAt ?? null,
    open: isOpen(opportunity.agent.stage),
    followUp: { purpose: followUp.purpose, basis: { lastInboundAt: followUp.basis.lastInboundAt, ...(followUp.basis.quoteId !== undefined ? { quoteId: followUp.basis.quoteId } : {}) } },
    quote: quote ? { id: quote._id, status: quote.status, expiresAt: quote.expiresAt } : null,
    now: Date.now(),
  });
}

export async function ownedFollowUp(ctx: Ctx, companyId: Id<"companies">, followUpId: Id<"salesFollowUps">): Promise<Doc<"salesFollowUps"> | null> {
  const row = await ctx.db.get(followUpId);
  return row && row.companyId === companyId ? row : null;
}
