/**
 * Offers & Agreements. A person decides to make an offer; Recruiter drafts it from the role's approved
 * terms; a person approves sending it. The agreement is tracked separately from the offer and is
 * complete only when a signing provider reports it or a person records it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isActive, setNextAction } from "./lib/recruiter/applications";
import { revokeApplicationLinks } from "./lib/recruiter/links";
import { liveOffer, payWords, prepareOffer, requestOfferApproval } from "./lib/recruiter/offers";
import { signatureProvider } from "./lib/recruiter/signature";
import { DAY, recruiterSettings } from "./lib/recruiter/settings";
import { decideOn } from "./applications";
import { decideOne } from "./approvals";
import { openingsOf } from "./lib/recruiter/match/capacity";
import { policyFor } from "./lib/recruiter/match/policy";
import type { Doc } from "./_generated/dataModel";
import { fillSoon, leaveRoute } from "./lib/recruiter/match/route";
import { optionalText } from "./lib/text";

/** Recruiting area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { companyQuery, managerQuery, managerMutation } = areaBuilders("recruiting");

export const board = companyQuery({
  args: {},
  handler: async (ctx) => {
    const ownerSees = ctx.role === "owner";
    const rows = [];
    for (const stage of ["decision_pending", "offer_sent", "accepted", "onboarding_handoff"] as const) {
      const applications = await ctx.db
        .query("applications")
        .withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage))
        .take(200);
      for (const application of applications) {
        const applicant = await ctx.db.get(application.applicantId);
        const need = application.needId ? await ctx.db.get(application.needId) : null;
        const offers = await ctx.db
          .query("hiringOffers")
          .withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id))
          .order("desc")
          .take(5);
        const handoff = await ctx.db
          .query("onboardingHandoffs")
          .withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", application._id))
          .first();
        rows.push({
          applicationId: application._id,
          applicant: applicant?.name ?? null,
          role: need?.title ?? null,
          stage,
          // Pay is the Owner's: other roles see that terms are approved, not what they are.
          approvedTerms: need?.compensation ? { engagement: need.engagement, pay: ownerSees ? payWords(need.compensation.pay) : "pay shown to the Owner", approvedAt: need.compensation.approvedAt } : null,
          offers: offers.map((offer) => ({ offerId: offer._id, status: offer.status, pay: ownerSees ? payWords(offer.terms.pay) : "Shown to the Owner", terms: { ...offer.terms, pay: ownerSees ? offer.terms.pay : null }, approvalId: offer.approvalId ?? null, sentAt: offer.sentAt ?? null, expiresAt: offer.expiresAt ?? null, respondedAt: offer.respondedAt ?? null, agreement: offer.agreement })),
          handoff: handoff ? { handoffId: handoff._id, status: handoff.status, outstanding: handoff.requirements.filter((row) => row.status === "outstanding").map((row) => row.label), dueAt: handoff.dueAt } : null,
          nextAction: application.nextAction ?? null,
        });
      }
    }
    return { rows, signing: signatureProvider()?.name ?? null };
  },
});

/** Drafts the offer from the role's approved pay. Refused if no person decided to offer, or no pay is approved. */
export const draft = managerMutation({
  args: { applicationId: v.id("applications"), startConditions: v.string(), expectations: v.string(), agreementTemplate: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const drafted = await prepareOffer(ctx, application, { startConditions: args.startConditions, expectations: args.expectations, agreementTemplate: args.agreementTemplate }, byMember(ctx));
    if (!drafted.ok) throw userError(drafted.why);
    return drafted.offerId;
  },
});

/** What an offer for this role would say, and a mark of it: a press made on older terms is turned away. */
const termsMark = (need: Pick<Doc<"hiringNeeds">, "_id" | "title" | "engagement" | "compensation">) => JSON.stringify([need._id, need.title, need.engagement, need.compensation?.pay ?? null]);

/** The offer one applicant would get now, before anything is written: for the page where a person holds to send it. */
export const forApplicant = managerQuery({
  args: { applicationId: v.id("applications") },
  handler: async (ctx, args) => {
    const application = await owned(ctx, args.applicationId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    if (!need) return null;
    const offer = await liveOffer(ctx, application);
    const policy = await policyFor(ctx, need);
    const last = await ctx.db.query("hiringOffers").withIndex("by_company_need_status", (q) => q.eq("companyId", ctx.companyId).eq("needId", need._id).eq("status", "sent")).order("desc").first();
    const from = offer?.terms ?? policy?.terms ?? last?.terms;
    const owner = ctx.role === "owner";
    return {
      mark: termsMark({ ...need, compensation: owner ? need.compensation : undefined }),
      needId: need._id,
      role: need.title,
      engagement: need.engagement,
      /** Pay is the Owner's to see. Null: none is approved, so no offer can go. */
      pay: need.compensation ? (owner ? payWords(need.compensation.pay) : "the pay the Owner approved") : null,
      startConditions: from?.startConditions ?? "After onboarding is complete.",
      expectations: from?.expectations ?? need.requiredAvailability,
      to: application.contact.address ?? null,
      answerWithinDays: recruiterSettings(ctx.company).offerTtlDays,
      openingsLeft: (await openingsOf(ctx, need, Date.now(), application._id)).left,
      status: offer?.status ?? null,
      sends: owner,
    };
  },
});

/**
 * Offers one applicant the role in one press: the decision, the offer with these words and, when the Owner presses, the
 * approval that sends it, each written as it would be from its own page and under the same rules (approvals.ts). Anything that
 * refuses undoes all of it, so there is never half an offer. Pressed by a Manager, it waits for the Owner's approval.
 */
export const offerNow = managerMutation({
  args: { applicationId: v.id("applications"), startConditions: v.string(), expectations: v.string(), mark: v.string() },
  handler: async (ctx, args): Promise<{ sent: boolean; detail: string }> => {
    const application = await owned(ctx, args.applicationId);
    const need = application.needId ? await ctx.db.get(application.needId) : null;
    if (!need) throw userError("Match them to a role first.");
    const owner = ctx.role === "owner";
    if (args.mark !== termsMark({ ...need, compensation: owner ? need.compensation : undefined })) throw userError("The role or its pay changed since you opened this. Look again before you offer it.", "conflict");
    if (!args.startConditions.trim() || !args.expectations.trim()) throw userError("Say when they start and what you expect.");
    const live = await liveOffer(ctx, application);
    if (live && live.status !== "draft" && live.status !== "awaiting_approval") throw userError(`They already have an offer: it is ${live.status.replace(/_/g, " ")}.`);
    // Words written for this press replace an earlier draft's; one already waiting for approval is taken back first.
    if (live) await ctx.db.patch(live._id, { status: "withdrawn" });
    if (live?.approvalId && live.status === "awaiting_approval") await decideOne(ctx, live.approvalId, { decision: "skipped", note: "Offered again from the applicant's page." });
    await decideOn(ctx, application, { decision: "offer" });
    const drafted = await prepareOffer(ctx, (await ctx.db.get(application._id))!, { startConditions: args.startConditions, expectations: args.expectations }, byMember(ctx));
    if (!drafted.ok) throw userError(drafted.why);
    const approvalId = await requestOfferApproval(ctx, (await ctx.db.get(drafted.offerId))!);
    if (!owner) return { sent: false, detail: "The Owner approves it before it goes." };
    const { carriedOut } = await decideOne(ctx, approvalId, { decision: "approved" });
    if (!carriedOut?.ok) throw userError(carriedOut?.detail ?? "The offer could not be sent.");
    return { sent: true, detail: carriedOut.detail };
  },
});

/** Puts the draft in the approval queue. Approving there is what sends it. */
export const requestSend = managerMutation({
  args: { offerId: v.id("hiringOffers") },
  handler: async (ctx, args) => requestOfferApproval(ctx, await owned(ctx, args.offerId)),
});

export const withdraw = managerMutation({
  args: { offerId: v.id("hiringOffers"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const offer = await owned(ctx, args.offerId);
    if (offer.status === "accepted" || offer.status === "declined" || offer.status === "withdrawn") throw userError(`This offer is already ${offer.status}.`);
    await ctx.db.patch(offer._id, { status: "withdrawn" });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "offer.withdrawn", actor: byMember(ctx), subject: { table: "hiringOffers", id: offer._id } });
    const application = await ctx.db.get(offer.applicationId);
    // The offer's link closes with it: an email still waiting for sending hours is not sent, and a later offer gets a
    // link of its own with its own deadline (platform review P2-036).
    if (application) await revokeApplicationLinks(ctx, application, "The offer was withdrawn.", byMember(ctx), "hiring-offer");
    if (application && isActive(application)) {
      if (application.stage === "offer_sent") await ctx.db.patch(application._id, { stage: "decision_pending" });
      await leaveRoute(ctx, application, `${ctx.member.name} withdrew the offer.`);
      await setNextAction(ctx, (await ctx.db.get(application._id))!, { what: `The offer was withdrawn${optionalText(args.reason, "The reason", 300) ? `: ${args.reason!.trim()}` : ""}. Decide what happens to this applicant.`, by: "owner", dueAt: Date.now() + 2 * DAY });
    }
    // The opening it held is free for whoever is next on the role's hiring path.
    await fillSoon(ctx, offer.needId);
    return null;
  },
});

// ── The agreement ────────────────────────────────────────────────────────────────────────────────

/** Sends the company's own agreement template for signing, when a signing provider is connected. */
export const sendAgreement = managerMutation({
  args: { offerId: v.id("hiringOffers") },
  handler: async (ctx, args) => {
    const offer = await owned(ctx, args.offerId);
    if (offer.status !== "accepted") throw userError("The agreement is sent after the applicant accepts the offer.");
    if (offer.agreement.status !== "not_started") throw userError(`The agreement is already ${offer.agreement.status}.`);
    if (!signatureProvider()) throw userError("No signing service is connected. Have the agreement signed your usual way, then record it here.");
    if (!offer.terms.agreementTemplate) throw userError("This offer names no agreement template.");
    await ctx.scheduler.runAfter(0, internal.hiringOffers.sendEnvelope, { offerId: offer._id });
    return null;
  },
});

/** A person records that the agreement was completed outside Selestial. */
export const recordAgreement = managerMutation({
  args: { offerId: v.id("hiringOffers") },
  handler: async (ctx, args) => {
    const offer = await owned(ctx, args.offerId);
    if (offer.status !== "accepted") throw userError("The agreement is recorded after the applicant accepts the offer.");
    await ctx.db.patch(offer._id, { agreement: { ...offer.agreement, status: "completed", completedAt: Date.now(), recordedBy: ctx.member._id } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "agreement.recorded", actor: byMember(ctx), subject: { table: "hiringOffers", id: offer._id } });
    return null;
  },
});

export const envelopeFor = internalQuery({
  args: { offerId: v.id("hiringOffers") },
  handler: async (ctx, args) => {
    const offer = await ctx.db.get(args.offerId);
    const application = offer ? await ctx.db.get(offer.applicationId) : null;
    const applicant = application ? await ctx.db.get(application.applicantId) : null;
    if (!offer || !application || !applicant || offer.status !== "accepted" || offer.agreement.status !== "not_started" || !offer.terms.agreementTemplate || !application.contact.address) return null;
    return { template: offer.terms.agreementTemplate, signerName: applicant.name ?? "", signerEmail: application.contact.address };
  },
});

export const envelopeSent = internalMutation({
  args: { offerId: v.id("hiringOffers"), provider: v.string(), envelopeId: v.string() },
  handler: async (ctx, args) => {
    const offer = await ctx.db.get(args.offerId);
    if (!offer || offer.agreement.status !== "not_started") return null;
    await ctx.db.patch(offer._id, { agreement: { status: "sent", provider: args.provider, envelopeId: args.envelopeId } });
    await recordEvent(ctx, { companyId: offer.companyId, type: "agreement.sent", actor: { kind: "system" }, subject: { table: "hiringOffers", id: offer._id } });
    return null;
  },
});

export const sendEnvelope = internalAction({
  args: { offerId: v.id("hiringOffers") },
  handler: async (ctx, args) => {
    const envelope = await ctx.runQuery(internal.hiringOffers.envelopeFor, args);
    const provider = signatureProvider();
    if (!envelope || !provider) return null;
    const sent = await provider.send({ ...envelope, idempotencyKey: args.offerId });
    if (sent.ok) await ctx.runMutation(internal.hiringOffers.envelopeSent, { offerId: args.offerId, provider: provider.name, envelopeId: sent.envelopeId });
    return null;
  },
});

/** What a signing provider's webhook will call when the agreement is signed by everyone. */
export const agreementCompleted = internalMutation({
  args: { provider: v.string(), envelopeId: v.string() },
  handler: async (ctx, args) => {
    const offers = await ctx.db
      .query("hiringOffers")
      .withIndex("by_envelope", (q) => q.eq("agreement.envelopeId", args.envelopeId))
      .take(20);
    for (const offer of offers) {
      if (offer.agreement.provider !== args.provider || offer.agreement.status !== "sent") continue;
      await ctx.db.patch(offer._id, { agreement: { ...offer.agreement, status: "completed", completedAt: Date.now() } });
      await recordEvent(ctx, { companyId: offer.companyId, type: "agreement.completed", actor: { kind: "system" }, subject: { table: "hiringOffers", id: offer._id } });
      return "completed" as const;
    }
    return "ignored" as const;
  },
});
