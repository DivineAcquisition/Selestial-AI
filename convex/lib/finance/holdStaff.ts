/**
 * What staff see of a hold: a word and what happens next for anyone who sees the visit, and everything about it for whoever
 * sees the company's money. Cleaners see none of it.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { MemberAccess } from "../builders";
import { byMember } from "../events";
import { PROVIDER_NAME } from "./holdAccount";
import { badgeOf, isProtected, RESERVED } from "./holdRules";
import { factsOf, holdForInvoice, holdForJob, permittedActions } from "./holds";
import { whyNotYet } from "./savedCard";

/** What happened to a hold, by the name of its event. */
export const HOLD_HISTORY: Record<string, string> = {
  scheduled: "Hold scheduled",
  authorizing: "Asked the bank for the hold",
  authorized: "Held on the card",
  expiring: "Hold needs attention",
  action_required: "The hold didn't go through",
  capture_pending: "Asked to collect from the hold",
  captured: "Collected from the hold",
  release_pending: "Asked to release the hold",
  released: "Hold released",
  expired: "Hold expired",
  failed: "No hold could be placed",
  reconciliation_required: "The bank's answer was lost. Checking",
  not_needed: "No hold needed",
  capture_refused: "Refused to collect",
  release_refused: "Refused to release",
  gone_ahead: "The visit goes ahead without a hold",
  link_sent: "Card link made for the customer",
};

/** What a person without access to money sees of a visit's payment: a word and what happens next. No amount, no card. */
export async function readinessOf(ctx: QueryCtx | MutationCtx, job: Doc<"jobs">) {
  const hold = await holdForJob(ctx, job);
  if (!hold) return null;
  const now = Date.now();
  const f = await factsOf(ctx, hold);
  const badge = badgeOf(hold, f.owedCents, hold.visitEndsAt, now);
  const decide = ["failed", "expired", "action_required"].includes(hold.state) && job.status === "scheduled" && f.owedCents > 0;
  return { state: hold.state, ...badge, protected: isProtected(hold, f.owedCents, hold.visitEndsAt, now), needsDecision: decide && !hold.goAhead, goAhead: hold.goAhead ? { at: hold.goAhead.at, reason: hold.goAhead.reason, risk: hold.goAhead.risk } : null };
}

export async function invoiceHold(ctx: QueryCtx & MemberAccess, invoice: Doc<"invoices">) {
  const hold = await holdForInvoice(ctx, invoice);
  if (!hold) return null;
  const now = Date.now();
  const f = await factsOf(ctx, hold);
  const notYet = await whyNotYet(ctx, invoice, byMember(ctx));
  const events = await ctx.db
    .query("events")
    .withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.companyId).eq("subjectId", hold._id))
    .order("desc")
    .take(40);
  return {
    id: hold._id,
    state: hold.state,
    ...badgeOf(hold, f.owedCents, hold.visitEndsAt, now),
    protected: isProtected(hold, f.owedCents, hold.visitEndsAt, now),
    heldCents: RESERVED.has(hold.state) || hold.state === "capture_pending" || hold.state === "release_pending" ? (hold.capturableCents ?? 0) : 0,
    owedCents: f.owedCents,
    capCents: f.capCents,
    capturedCents: hold.capturedCents ?? 0,
    dueAt: hold.state === "scheduled" || (hold.state === "action_required" && hold.refusal === "temporary" && hold.dueAt > now) ? hold.dueAt : null,
    captureBefore: hold.captureBefore ?? null,
    checkedAt: hold.checkedAt ?? null,
    attempts: hold.attempts,
    problem: hold.problem ?? null,
    method: hold.methodLabel ?? null,
    words: f.authorization?.words ?? null,
    agreedAt: f.authorization?.grantedAt ?? null,
    permission: f.authorization?.status ?? "stopped",
    livemode: hold.livemode,
    provider: PROVIDER_NAME[hold.provider],
    reference: hold.intentId ? { payment: hold.intentId, account: hold.accountId } : null,
    goAhead: hold.goAhead ? { at: hold.goAhead.at, reason: hold.goAhead.reason, risk: hold.goAhead.risk } : null,
    // Collecting is offered once the server would do it, never as a button that can only refuse.
    actions: (hold.operationId ? (["check"] as const).slice() : permittedActions(hold)).filter((action) => action !== "collect" || !notYet),
    history: events.map((event) => ({ id: event._id, at: event.at, title: HOLD_HISTORY[event.type.replace("payment_hold.", "")] ?? "Updated", detail: typeof event.data?.reason === "string" ? event.data.reason : null, amountCents: typeof event.data?.amountCents === "number" ? event.data.amountCents : null })),
  };
}

