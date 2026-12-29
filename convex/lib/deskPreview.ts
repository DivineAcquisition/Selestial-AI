/**
 * What a waiting approval would send, charge, book or offer, read from the record it points at, so a person decides on the
 * thing itself and not on a description of it (docs/design-system/08-approvals-desk.md). Read-only. It checks the company of
 * every record it opens, and answers null for a proposal it has no picture of: the approval's own words are enough then.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { payWords } from "./recruiter/offers";
import { openSlots } from "./recruiter/interviews";
import { quotePer, quoteService, quoteTotal } from "./sales/agentQuotes";

export type DeskItem =
  /** The words that go out, as prepared, and the customer's last message to the company when there is one. */
  | { kind: "message"; channel: "text" | "email"; to: string; subject: string | null; body: string; asked: string | null }
  | { kind: "price"; who: string; what: string; totalCents: number; wasCents: number | null; per: string | null }
  | { kind: "visit"; cleaner: string | null; customer: string; service: string; startsAt: number; endsAt: number; payCents: number | null; answerMinutes: number | null }
  | { kind: "interview"; who: string; times: number[] }
  | { kind: "offer"; who: string; role: string; pay: string; engagement: "contractor" | "employee" }
  | { kind: "person"; who: string; line: string | null };

/** Long enough for any text or first email; the whole of a longer one is in the approval's details. */
const BODY = 900;
const clip = (text: string) => (text.length > BODY ? `${text.slice(0, BODY).trimEnd()}…` : text);

type Ours = "customers" | "cleaners" | "jobs" | "salesActions" | "salesQuotes" | "bookings" | "recurringPlans" | "retentionActions" | "retentionCases" | "careSteps" | "careRequests" | "prospectorSequences" | "prospectorContacts" | "applications" | "applicants" | "interviews" | "hiringOffers" | "followUps" | "qualityRequests" | "assignments";

export async function deskItem(ctx: QueryCtx, approval: Doc<"approvals">, now: number): Promise<DeskItem | null> {
  const { proposal, companyId } = approval;
  if (!proposal) return null;

  /** A record of this company's, or null. */
  async function ours<T extends Ours>(id: Id<T> | undefined): Promise<Doc<T> | null> {
    if (!id) return null;
    const doc = (await ctx.db.get(id)) as (Doc<T> & { companyId: Id<"companies"> }) | null;
    return doc && doc.companyId === companyId ? doc : null;
  }
  const customerName = async (id: Id<"customers"> | undefined) => (await ours(id))?.name ?? "A customer";
  const applicantName = async (id: Id<"applications">) => {
    const application = await ours(id);
    const applicant = application ? await ours(application.applicantId) : null;
    return applicant?.name ?? "An applicant";
  };
  /** The last thing this customer wrote, when they wrote at all. */
  const lastAsked = async (customerId: Id<"customers"> | undefined) => {
    if (!customerId) return null;
    const row = await ctx.db
      .query("inboundMessages")
      .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
      .order("desc")
      .first();
    return row && row.kind === "message" && row.body.trim() ? row.body.trim().slice(0, 240) : null;
  };
  const message = async (customerId: Id<"customers"> | undefined, words: { channel?: "sms" | "email"; subject?: string; body: string }): Promise<DeskItem> => ({
    kind: "message",
    channel: words.channel === "email" ? "email" : "text",
    to: await customerName(customerId),
    subject: words.subject ?? null,
    body: clip(words.body.replaceAll("{link}", "[link]")),
    asked: await lastAsked(customerId),
  });

  switch (proposal.kind) {
    case "offer_assignment": {
      const [job, cleaner] = [await ours(proposal.jobId), await ours(proposal.cleanerId)];
      if (!job || !cleaner) return null;
      return { kind: "visit", cleaner: cleaner.name, customer: await customerName(job.customerId), service: job.serviceType, startsAt: job.startsAt, endsAt: job.endsAt, payCents: proposal.payCents, answerMinutes: proposal.respondWithinMinutes };
    }
    case "ask_cleaner":
    case "send_reminder": {
      const assignment = await ours(proposal.assignmentId);
      const job = assignment ? await ours(assignment.jobId) : null;
      const cleaner = assignment ? await ours(assignment.cleanerId) : null;
      if (!job || !cleaner) return null;
      return { kind: "visit", cleaner: cleaner.name, customer: await customerName(job.customerId), service: job.serviceType, startsAt: job.startsAt, endsAt: job.endsAt, payCents: null, answerMinutes: null };
    }
    case "sales_action": {
      const action = await ours(proposal.actionId);
      return action?.body ? message(action.customerId, { channel: action.channel === "email" ? "email" : "sms", subject: action.subject, body: action.body }) : null;
    }
    case "sales_quote": {
      const quote = await ours(proposal.quoteId);
      // The decision is on this exact total; a quote that has moved on since is shown in the approval's own words.
      if (!quote || quoteTotal(quote) !== proposal.totalCents) return null;
      return { kind: "price", who: await customerName(quote.customerId), what: quoteService(quote), totalCents: proposal.totalCents, wasCents: null, per: quote.first ? "first visit" : quotePer(quote) };
    }
    case "sales_price_override": {
      const booking = await ours(proposal.bookingId);
      if (!booking?.override) return null;
      return { kind: "price", who: await customerName(booking.customerId), what: "First visit", totalCents: booking.override.proposedCents, wasCents: booking.override.referenceCents, per: null };
    }
    case "sales_payment_link": {
      const booking = await ours(proposal.bookingId);
      if (!booking) return null;
      return { kind: "price", who: await customerName(booking.customerId), what: "Payment link", totalCents: booking.requirements.payment.dueNowCents, wasCents: null, per: "due now" };
    }
    case "retention_action": {
      const action = await ours(proposal.actionId);
      const about = action ? await ours(action.caseId) : null;
      if (!action || !about) return null;
      if (action.message) return message(about.customerId, action.message);
      if (action.visit?.startsAt && action.visit.endsAt) return { kind: "visit", cleaner: null, customer: await customerName(about.customerId), service: "Visit back", startsAt: action.visit.startsAt, endsAt: action.visit.endsAt, payCents: null, answerMinutes: null };
      if (action.money) return { kind: "price", who: await customerName(about.customerId), what: action.kind === "refund" ? "Refund" : "Credit", totalCents: action.money.amountCents, wasCents: null, per: null };
      return null;
    }
    case "care_action": {
      const step = await ours(proposal.stepId);
      const request = step?.message ? await ours(step.requestId) : null;
      return step?.message && request ? message(request.customerId, step.message) : null;
    }
    case "prospector_outreach": {
      const sequence = await ours(proposal.sequenceId);
      if (!sequence) return null;
      const rows = await ctx.db
        .query("prospectorMessages")
        .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
        .take(20);
      const waiting = rows.find((row) => row.direction === "out" && row.state === "awaiting_approval");
      if (!waiting) return null;
      return { kind: "message", channel: "email", to: waiting.to ?? "A business", subject: waiting.subject, body: clip(waiting.body), asked: null };
    }
    case "invite_to_interview": {
      const interview = await ours(proposal.interviewId);
      if (!interview) return null;
      return { kind: "interview", who: await applicantName(interview.applicationId), times: (await openSlots(ctx, companyId, now)).slice(0, 4).map((slot) => slot.startsAt) };
    }
    case "send_hiring_offer": {
      const offer = await ours(proposal.offerId);
      return offer ? { kind: "offer", who: await applicantName(offer.applicationId), role: offer.terms.role, pay: payWords(offer.terms.pay), engagement: offer.terms.engagement } : null;
    }
    case "request_information":
      return { kind: "person", who: await applicantName(proposal.applicationId), line: proposal.question };
    case "decline_application":
      return { kind: "person", who: await applicantName(proposal.applicationId), line: proposal.criterion };
    case "send_invitation":
    case "send_follow_up":
    case "urgent_outreach":
      return { kind: "person", who: await applicantName(proposal.applicationId), line: null };
    case "send_cleaner_follow_up": {
      const followUp = await ours(proposal.followUpId);
      const cleaner = followUp ? await ours(followUp.cleanerId) : null;
      return followUp && cleaner ? { kind: "person", who: cleaner.name, line: followUp.summary } : null;
    }
    default:
      return null;
  }
}
