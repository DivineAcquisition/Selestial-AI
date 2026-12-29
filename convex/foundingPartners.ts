/**
 * Founding Partners: complimentary Operate, granted by Selestial staff to one named person by a signed invitation
 * (the Owner's decision of December 14, 2026; lib/billing/catalog.ts FOUNDING_PARTNER).
 *
 *   1. Staff (billing.adjust) invite a person by email, with their company's name, typing the offer version to confirm the
 *      terms. One live invitation per email address: a second is refused. The email goes once, under one idempotency key.
 *   2. The link opens /partner/<token>. The person signs in or creates an account with the invited address, sets up their
 *      company through the usual onboarding, and activates as its Owner. The verified email must be the invited one.
 *   3. Activation attaches Autumn's "operate_founding_partner" plan: Operate's items and credits with no price, so nothing
 *      can be billed. Like every plan start it needs a card that takes a $1.00 hold (convex/billingCardCheck.ts). The months start when billing sync shows the plan active, not before.
 *   4. Thirty days before the end, one reminder. At the end Selestial cancels the plan; nothing renews or charges. The Owner
 *      continues on Operate only by choosing it in Plan & Usage, a purchase they see and confirm (convex/billing.ts).
 *
 * Staff › Subscriptions › Founding partners lists every grant with its delivery, activation and end dates. The plan is $0,
 * so it is never recurring revenue (convex/subscriptionsOverview.ts, convex/staffFinance.ts, convex/lib/growth/revenue.ts).
 */
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { startIntent } from "./billing";
import { accountFor, billingState, customerIdFor } from "./lib/billing/access";
import { updateSubscription } from "./lib/billing/autumn";
import { APPROVED_INCLUDED_CREDITS, AUTUMN, FOUNDING_PARTNER, isFreeAutumnPlan, PLANS } from "./lib/billing/catalog";
import { syncAccount } from "./lib/billing/reserve";
import { ownerMutation, ownerQuery, publicQuery, staffMutation, staffQuery } from "./lib/builders";
import { siteOrigin } from "./lib/dispatch/links";
import { isSuppressed } from "./lib/growth/records";
import { invitationUnsubscribeFor } from "./lib/growth/unsubscribe";
import { emailProvider } from "./lib/email/provider";
import { platformSender } from "./lib/email/senders";
import { foundingPartnerEndingEmail, foundingPartnerInvitationEmail } from "./lib/email/templates/foundingPartner";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { addMonths, grantForCompany, grantForToken, grantLinksConfigured, grantPath, grantTokenFor, LIVE_STATES, logged, newGrantPublicId, receiptState } from "./lib/foundingPartners/grants";
import type { DeliveryState, GrantState } from "./lib/foundingPartners/schema";
import { appOrigin, emailHint } from "./lib/invitations";
import { setUpFoundingPartnerAccount } from "./partners";
import { allow } from "./lib/rateLimit";
import { isEmail, text } from "./lib/text";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Tries at sending the invitation before it is left for staff to retry. */
const MAX_SEND_ATTEMPTS = 3;
/** After a refused or unconfirmed end, it is asked again after these waits; then every 6 hours, shown to staff. */
const END_BACKOFF = [1, 3, 6].map((hours) => hours * HOUR);
/** Delivery is read back from the email service this long after it accepted the message. */
const DELIVERY_CHECKS = [2 * MINUTE, 20 * MINUTE];
const ACTIVATIONS_PER_USER = 10;
const MAX_CC = 3;

const monthlyCredits = () => APPROVED_INCLUDED_CREDITS.operate;
const normalized = (address: string) => address.trim().toLowerCase();

// ── Staff: invite, see, revoke ───────────────────────────────────────────────────────────────────

const inviteArgs = {
  email: v.string(),
  contactName: v.string(),
  companyName: v.string(),
  cc: v.array(v.string()),
  replyTo: v.optional(v.string()),
  senderName: v.optional(v.string()),
  /** How many months of Operate, 1 to 24. Left out: the offer's default (6). */
  months: v.optional(v.number()),
};

type InviteInput = { email: string; contactName: string; companyName: string; cc: string[]; replyTo?: string; senderName?: string; months?: number };

/** A length in whole months within the offer's limits, or a refusal in words. */
function checkedMonths(months: number | undefined): number {
  const value = months ?? FOUNDING_PARTNER.months;
  if (!Number.isInteger(value) || value < FOUNDING_PARTNER.minMonths || value > FOUNDING_PARTNER.maxMonths) throw userError(`Choose a length from ${FOUNDING_PARTNER.minMonths} to ${FOUNDING_PARTNER.maxMonths} months.`);
  return value;
}

/** The invitation's fields, checked. Refuses rather than tidying anything that would change who receives it. */
function checkedInvite(args: InviteInput) {
  const email = normalized(args.email);
  if (!isEmail(email)) throw userError("Enter the invited person's email address.");
  const contactName = text(args.contactName, "The person's name", 120);
  const companyName = text(args.companyName, "The company's name", 160);
  const cc = [...new Set(args.cc.map(normalized).filter(Boolean))];
  if (cc.length > MAX_CC) throw userError(`Copy at most ${MAX_CC} people.`);
  for (const address of cc) if (!isEmail(address)) throw userError(`${address} isn't an email address.`);
  if (cc.includes(email)) throw userError("The invited person is already the recipient; don't copy them as well.");
  const replyTo = args.replyTo?.trim() ? normalized(args.replyTo) : undefined;
  if (replyTo && !isEmail(replyTo)) throw userError("Replies need to go to an email address.");
  const senderName = args.senderName?.trim() ? text(args.senderName, "The signature", 80) : undefined;
  return { email, contactName, companyName, cc, replyTo, senderName, months: checkedMonths(args.months) };
}

/** What stops an invitation from being sent at all on this deployment, in words, or null when it can go. */
function sendingProblem(): string | null {
  if (!billingState().connected) return "Billing isn't connected on this backend, so the complimentary plan couldn't be activated. Nothing was sent.";
  if (!appOrigin()) return "APP_ORIGIN isn't set, so the email would have no link to open. Nothing was sent.";
  if (!grantLinksConfigured()) return "ACTION_LINK_SECRET isn't set, so no secure link can be made. Nothing was sent.";
  if (!emailProvider()) return "Email isn't connected on this backend (EMAIL_PROVIDER). Nothing was sent.";
  const sender = platformSender();
  if (!sender.ok) return `${sender.words} Nothing was sent.`;
  return null;
}

/** The email exactly as it would go, with a placeholder link: for staff to read before sending. */
export const previewEmail = staffQuery({
  capability: "billing.adjust",
  args: inviteArgs,
  handler: async (ctx, args) => {
    // A mistake in the form is answered here, not thrown: a query that throws replaces the whole staff page.
    let input: ReturnType<typeof checkedInvite>;
    try {
      input = checkedInvite(args);
    } catch (error) {
      if (error instanceof ConvexError) return { problem: (error.data as { message?: string }).message ?? "Check the details." } as const;
      throw error;
    }
    const mail = foundingPartnerInvitationEmail({ origin: appOrigin(), ...input, monthlyCredits: monthlyCredits(), url: `${appOrigin() ?? "https://app.selestial.io"}/invite/partner/PREVIEW-LINK`, unsubscribeUrl: `${siteOrigin()}/g/unsubscribe`, senderName: input.senderName ?? ctx.staff.name });
    const existing = await ctx.db
      .query("foundingPartnerGrants")
      .withIndex("by_email", (q) => q.eq("email", input.email))
      .take(20);
    const live = existing.find((row) => LIVE_STATES.includes(row.state));
    return { problem: null, subject: mail.subject, preheader: mail.preheader, html: mail.html, text: mail.text, blocked: sendingProblem(), duplicate: live ? { state: live.state, invitedAt: live.invitedAt } : null, terms: { months: input.months, credits: monthlyCredits(), version: FOUNDING_PARTNER.version } };
  },
});

/**
 * Creates the grant and sends the invitation. Staff type the offer version to confirm the terms they are granting. One live
 * invitation per address: a second is refused, whatever its state, so nobody is invited twice by mistake.
 */
export const invite = staffMutation({
  capability: "billing.adjust",
  args: { ...inviteArgs, confirmVersion: v.string() },
  handler: async (ctx, args) => {
    if (args.confirmVersion !== FOUNDING_PARTNER.version) throw userError(`Confirm the offer version shown (${FOUNDING_PARTNER.version}) to send the invitation.`);
    const input = checkedInvite(args);
    const existing = await ctx.db
      .query("foundingPartnerGrants")
      .withIndex("by_email", (q) => q.eq("email", input.email))
      .take(20);
    const live = existing.find((row) => LIVE_STATES.includes(row.state));
    if (live) throw userError(`${input.email} already has a Founding Partner invitation (${STATE_WORDS[live.state].toLowerCase()}, sent ${new Date(live.invitedAt).toISOString().slice(0, 10)}). It isn't sent twice; revoke it first to send a new one.`);
    const problem = sendingProblem();
    if (problem) throw userError(problem);
    const now = Date.now();
    const grantId = await ctx.db.insert("foundingPartnerGrants", {
      offerId: FOUNDING_PARTNER.offerId,
      offerVersion: FOUNDING_PARTNER.version,
      ...input,
      senderName: input.senderName ?? ctx.staff.name,
      publicId: newGrantPublicId(),
      state: "invited",
      invitedAt: now,
      invitedBy: ctx.staff._id,
      delivery: { state: "queued", at: now, sendNumber: 1, attempts: 0, cc: input.cc },
      log: [{ at: now, what: `Invited ${input.contactName} (${input.companyName}): ${input.months} months of Operate at no charge, offer ${FOUNDING_PARTNER.version}.`, by: ctx.staff.email }],
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.foundingPartners.deliver, { grantId, sendNumber: 1 });
    return grantId;
  },
});

/** Sends again an invitation whose email never went (failed, or not sent). One that went is never sent twice. */
export const retryDelivery = staffMutation({
  capability: "billing.adjust",
  args: { grantId: v.id("foundingPartnerGrants") },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant) notFound();
    if (grant.state !== "invited") throw userError("Only an invitation that hasn't been activated can be sent again.");
    if (grant.delivery.state !== "failed" && grant.delivery.state !== "not_sent") throw userError("This invitation's email already went (or is on its way). It isn't sent twice.");
    const problem = sendingProblem();
    if (problem) throw userError(problem);
    const now = Date.now();
    const sendNumber = grant.delivery.sendNumber + 1;
    await ctx.db.patch(grant._id, { delivery: { state: "queued", at: now, sendNumber, attempts: 0, cc: grant.cc }, log: logged(grant, now, "Email sent again after it didn't go.", ctx.staff.email), updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.foundingPartners.deliver, { grantId: grant._id, sendNumber });
    return null;
  },
});

/** Withdraws an invitation that hasn't been activated. Its link stops working at once. Active grants are ended in billing, not here. */
export const revoke = staffMutation({
  capability: "billing.adjust",
  args: { grantId: v.id("foundingPartnerGrants"), reason: v.string() },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant) notFound();
    if (grant.state !== "invited") throw userError("Only an invitation that hasn't been activated can be revoked.");
    const reason = text(args.reason, "The reason", 300);
    const now = Date.now();
    await ctx.db.patch(grant._id, { state: "revoked", revokedAt: now, revokedBy: ctx.staff._id, revokeReason: reason, log: logged(grant, now, `Revoked: ${reason}`, ctx.staff.email), updatedAt: now });
    return null;
  },
});

/**
 * Changes how many months a grant runs. Before activation it changes what activating gives; once active the end date
 * moves to the same day that many months after activation. A length that would end it before now is refused (it would
 * end at once); a later end clears the reminder so a new one goes 30 days before the new end. Recorded with the reason.
 */
export const changeLength = staffMutation({
  capability: "billing.adjust",
  args: { grantId: v.id("foundingPartnerGrants"), months: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant) notFound();
    if (grant.state !== "invited" && grant.state !== "activating" && grant.state !== "active") throw userError("Only an invitation or a grant that is still running can change length.");
    if (grant.endRequestedAt !== undefined) throw userError("This grant is already ending; its length can't change now.");
    const months = checkedMonths(args.months);
    const reason = text(args.reason, "The reason", 300);
    if (months === grant.months) return null;
    const now = Date.now();
    const what = `Length changed from ${grant.months} to ${months} months: ${reason}`;
    if (grant.state === "active" && grant.activatedAt !== undefined) {
      const endsAt = addMonths(grant.activatedAt, months);
      if (endsAt <= now) throw userError(`${months} months from activation has already passed. Choose a longer length.`);
      const remindAgain = grant.reminderSentAt !== undefined && endsAt - now > FOUNDING_PARTNER.reminderDays * DAY;
      await ctx.db.patch(grant._id, { months, endsAt, ...(remindAgain ? { reminderSentAt: undefined } : {}), log: logged(grant, now, `${what} Now ends ${new Date(endsAt).toISOString().slice(0, 10)}.`, ctx.staff.email), updatedAt: now });
      return null;
    }
    await ctx.db.patch(grant._id, { months, log: logged(grant, now, what, ctx.staff.email), updatedAt: now });
    return null;
  },
});

const STATE_WORDS: Record<GrantState, string> = {
  invited: "Invited",
  activating: "Activating",
  active: "Active",
  ended: "Ended",
  converted: "Subscribed",
  revoked: "Revoked",
};

/** Every grant, newest first, with what billing says now. The super-admin view (Staff › Subscriptions › Founding partners). */
export const list = staffQuery({
  capability: "billing.adjust",
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("foundingPartnerGrants").order("desc").take(500);
    const billing = billingState();
    const now = Date.now();
    const grants = await Promise.all(
      rows.map(async (row) => {
        const company = row.companyId ? await ctx.db.get(row.companyId) : null;
        const account = row.companyId && billing.connected ? await accountFor(ctx, row.companyId, billing.env) : null;
        const inviter = await ctx.db.get(row.invitedBy);
        const partner = row.userId
          ? await ctx.db
              .query("partners")
              .withIndex("by_user", (q) => q.eq("userId", row.userId!))
              .first()
          : null;
        return {
          _id: row._id,
          state: row.state,
          stateWords: STATE_WORDS[row.state],
          contactName: row.contactName,
          email: row.email,
          companyName: row.companyName,
          companyId: row.companyId ?? null,
          workspaceName: company?.name ?? null,
          cc: row.cc,
          replyTo: row.replyTo ?? null,
          offerVersion: row.offerVersion,
          months: row.months,
          invitedAt: row.invitedAt,
          invitedBy: inviter?.name ?? inviter?.email ?? "Staff",
          delivery: { state: row.delivery.state, at: row.delivery.at, problem: row.delivery.problem ?? null, checkedAt: row.delivery.checkedAt ?? null, sendNumber: row.delivery.sendNumber },
          activationRequestedAt: row.activationRequestedAt ?? null,
          activatedAt: row.activatedAt ?? null,
          endsAt: row.endsAt ?? null,
          daysLeft: row.state === "active" && row.endsAt ? Math.max(0, Math.ceil((row.endsAt - now) / DAY)) : null,
          reminderSentAt: row.reminderSentAt ?? null,
          endedAt: row.endedAt ?? null,
          endReason: row.endReason ?? null,
          endProblem: row.endProblem ?? null,
          revokedAt: row.revokedAt ?? null,
          revokeReason: row.revokeReason ?? null,
          billingPlan: account ? (account.autumnPlanId ?? null) : null,
          /** Their Selestial Partners referral account, set up at activation. */
          partner: partner ? { code: partner.code, status: partner.status, rateBps: partner.rateBps ?? null } : null,
          /** Always zero: a complimentary grant is never recurring revenue. */
          mrrCents: 0,
          log: row.log.slice(-20).reverse(),
        };
      }),
    );
    const count = (state: GrantState) => rows.filter((row) => row.state === state).length;
    return {
      grants,
      summary: {
        invited: count("invited"),
        activating: count("activating"),
        active: count("active"),
        converted: count("converted"),
        ended: count("ended"),
        revoked: count("revoked"),
        /** What the active grants would bill at Operate's price: shown as value given, never as revenue. */
        complimentaryValueCents: count("active") * PLANS.operate.monthlyCents,
      },
      terms: { months: FOUNDING_PARTNER.months, minMonths: FOUNDING_PARTNER.minMonths, maxMonths: FOUNDING_PARTNER.maxMonths, credits: monthlyCredits(), version: FOUNDING_PARTNER.version, partnerRateBps: FOUNDING_PARTNER.partnerRateBps },
      blocked: sendingProblem(),
    };
  },
});

// ── The person invited: the link, and activation ───────────────────────────────────────────────

export type GrantPreview =
  | { state: "not_found" }
  | { state: "invited" | "activating" | "active" | "ended" | "converted" | "revoked"; firstName: string; companyName: string; emailHint: string; months: number; monthlyCredits: number; activatedAt: number | null; endsAt: number | null };

/**
 * What the invitation page shows for a valid signed link: the person's first name, the company named on the invitation,
 * the terms and the state. Nothing for any other token. Opening it changes nothing; activation is a separate, signed-in step.
 */
export const preview = publicQuery({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<GrantPreview> => {
    const grant = await grantForToken(ctx, args.token);
    if (!grant) return { state: "not_found" };
    return {
      state: grant.state,
      firstName: grant.contactName.split(" ")[0] ?? grant.contactName,
      companyName: grant.companyName,
      emailHint: emailHint(grant.email),
      months: grant.months,
      monthlyCredits: monthlyCredits(),
      activatedAt: grant.activatedAt ?? null,
      endsAt: grant.endsAt ?? null,
    };
  },
});

export type Activation =
  | { status: "activating" | "active" }
  | { status: "wrong_account"; emailHint: string }
  | { status: "unverified" | "not_found" | "revoked" | "used" | "ended" | "has_plan" | "has_grant" | "busy" | "billing_off" | "limited" | "support" };

/**
 * Activates the grant for the Owner's company. The signed-in person's verified email must be the invited one; the company
 * must not already pay for a plan or hold a grant. Attaches the complimentary plan through the usual billing request: no
 * preview and no confirmation, because there is nothing to pay. The months start when billing shows the plan active.
 */
export const activate = ownerMutation({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<Activation> => {
    if (ctx.support) return { status: "support" };
    const userId = ctx.identity.subject;
    if (!(await allow(ctx, `founding-partner:activate:${userId}`, ACTIVATIONS_PER_USER, HOUR))) return { status: "limited" };
    const grant = await grantForToken(ctx, args.token);
    if (!grant) return { status: "not_found" };
    if (grant.state === "revoked") return { status: "revoked" };
    if (grant.state !== "invited") {
      if (grant.companyId !== ctx.companyId) return { status: "used" };
      if (grant.state === "activating" || grant.state === "active") return { status: grant.state };
      return { status: "ended" };
    }
    const email = ctx.identity.email?.trim().toLowerCase() ?? "";
    if (!email || ctx.identity.emailVerified !== true) return { status: "unverified" };
    if (email !== grant.email) return { status: "wrong_account", emailHint: emailHint(grant.email) };
    const billing = billingState();
    if (!billing.connected) return { status: "billing_off" };
    if (await grantForCompany(ctx, ctx.companyId)) return { status: "has_grant" };
    const account = await accountFor(ctx, ctx.companyId, billing.env);
    // A paid plan is never replaced silently mid-cycle: staff sort that out with the Owner. Recruiter Free can be upgraded.
    if (account?.plan && !isFreeAutumnPlan(account.autumnPlanId)) return { status: "has_plan" };
    const now = Date.now();
    const busy = (
      await ctx.db
        .query("billingIntents")
        .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gt("createdAt", now - DAY))
        .take(30)
    ).some((row) => row.env === billing.env && row.kind === "plan_change" && (row.stage === "previewing" || row.stage === "awaiting_confirmation" || row.stage === "card_needed" || row.stage === "checking_card" || row.stage === "submitting" || row.stage === "payment_needed"));
    if (busy) return { status: "busy" };
    const intentId = await startIntent(ctx, { kind: "plan_change", planId: FOUNDING_PARTNER.plan, stage: "submitting", offer: "founding_partner" });
    await ctx.db.patch(grant._id, { state: "activating", companyId: ctx.companyId, env: billing.env, userId, intentId, activationRequestedAt: now, log: logged(grant, now, `Activation requested for ${ctx.company.name}.`, email), updatedAt: now });
    // Their Selestial Partners referral account, at once, at the Founding Partner rate (the activation page says so).
    const referral = await setUpFoundingPartnerAccount(ctx, { userId, issuer: ctx.identity.issuer, email, name: ctx.identity.name ?? grant.contactName, grantId: grant._id, rateBps: FOUNDING_PARTNER.partnerRateBps });
    const fresh = await ctx.db.get(grant._id);
    if (fresh) await ctx.db.patch(grant._id, { log: logged(fresh, now, referral.active ? `Referral account ${referral.created ? "created" : "set"}: active at ${FOUNDING_PARTNER.partnerRateBps / 100}%.` : `Referral account rate set to ${FOUNDING_PARTNER.partnerRateBps / 100}%; it stays as staff left it until they review it.`) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "billing.founding_partner_activation_requested", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "foundingPartnerGrants", id: grant._id }, data: { version: grant.offerVersion, months: grant.months } });
    return { status: "activating" };
  },
});

/** This company's grant, for its Owner: the in-app status page and Plan & Usage. */
export const mine = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const grant = await grantForCompany(ctx, ctx.companyId);
    if (!grant) return null;
    // While activating: the purchase, which waits for a card on file and its $1.00 check (convex/billingCardCheck.ts).
    const intent = grant.state === "activating" && grant.intentId ? await ctx.db.get(grant.intentId) : null;
    return { state: grant.state, months: grant.months, monthlyCredits: monthlyCredits(), activatedAt: grant.activatedAt ?? null, endsAt: grant.endsAt ?? null, endedAt: grant.endedAt ?? null, companyName: grant.companyName, intentId: intent && intent.companyId === ctx.companyId ? intent._id : null };
  },
});

// ── Sending the invitation ───────────────────────────────────────────────────────────────────────

type ToSend = { ready: false; stopped?: boolean } | { ready: true; to: string; cc: string[]; replyTo: string | null; contactName: string; companyName: string; months: number; senderName: string | null; publicId: string; attempts: number };

export const forDelivery = internalQuery({
  args: { grantId: v.id("foundingPartnerGrants"), sendNumber: v.number() },
  handler: async (ctx, args): Promise<ToSend> => {
    const grant = await ctx.db.get(args.grantId);
    // Revoked, sent again since, or already settled: this email is nobody's to send.
    if (!grant || grant.state !== "invited" || grant.delivery.sendNumber !== args.sendNumber || grant.delivery.state !== "queued") return { ready: false };
    // Checked as it goes, on every try: someone who stopped Selestial's sales email isn't invited by it.
    if (await isSuppressed(ctx, grant.email, "email")) return { ready: false, stopped: true };
    return { ready: true, to: grant.email, cc: grant.cc, replyTo: grant.replyTo ?? null, contactName: grant.contactName, companyName: grant.companyName, months: grant.months, senderName: grant.senderName ?? null, publicId: grant.publicId, attempts: grant.delivery.attempts };
  },
});

const outcomeValidator = v.union(v.object({ kind: v.literal("sent"), providerMessageId: v.string() }), v.object({ kind: v.literal("failed"), retryable: v.boolean(), problem: v.string() }), v.object({ kind: v.literal("not_sent"), problem: v.string() }));
type Outcome = typeof outcomeValidator.type;

export const settleDelivery = internalMutation({
  args: { grantId: v.id("foundingPartnerGrants"), sendNumber: v.number(), outcome: outcomeValidator },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || grant.delivery.sendNumber !== args.sendNumber || grant.delivery.state !== "queued") return null;
    const now = Date.now();
    const attempts = grant.delivery.attempts + 1;
    const outcome = args.outcome;
    if (outcome.kind === "sent") {
      await ctx.db.patch(grant._id, { delivery: { ...grant.delivery, state: "sent", at: now, attempts, providerMessageId: outcome.providerMessageId, problem: undefined }, log: logged(grant, now, `Email accepted by the email service (to ${grant.email}${grant.cc.length ? `, cc ${grant.cc.join(", ")}` : ""}).`), updatedAt: now });
      // Read delivery back from the email service, in case its delivery reports don't reach this backend.
      if (!outcome.providerMessageId.startsWith("mock-")) for (const wait of DELIVERY_CHECKS) await ctx.scheduler.runAfter(wait, internal.foundingPartners.checkDelivery, { grantId: grant._id, providerMessageId: outcome.providerMessageId });
      return null;
    }
    if (outcome.kind === "failed" && outcome.retryable && attempts < MAX_SEND_ATTEMPTS) {
      await ctx.db.patch(grant._id, { delivery: { ...grant.delivery, attempts, problem: outcome.problem }, updatedAt: now });
      await ctx.scheduler.runAfter(attempts * 30_000, internal.foundingPartners.deliver, { grantId: grant._id, sendNumber: args.sendNumber });
      return null;
    }
    const state: DeliveryState = outcome.kind === "not_sent" ? "not_sent" : "failed";
    await ctx.db.patch(grant._id, { delivery: { ...grant.delivery, state, at: now, attempts, problem: outcome.problem }, log: logged(grant, now, `Email ${state === "not_sent" ? "not sent" : "failed"}: ${outcome.problem}`), updatedAt: now });
    return null;
  },
});

export const deliver = internalAction({
  args: { grantId: v.id("foundingPartnerGrants"), sendNumber: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const record = async (outcome: Outcome): Promise<null> => {
      await ctx.runMutation(internal.foundingPartners.settleDelivery, { grantId: args.grantId, sendNumber: args.sendNumber, outcome });
      return null;
    };
    const found: ToSend = await ctx.runQuery(internal.foundingPartners.forDelivery, args);
    if (!found.ready) return found.stopped ? record({ kind: "not_sent", problem: "This address asked Selestial to stop emailing it, so the invitation wasn't sent." }) : null;
    const origin = appOrigin();
    if (!origin) return record({ kind: "not_sent", problem: "APP_ORIGIN isn't set, so the email would have no link to open." });
    const token = await grantTokenFor(found.publicId);
    if (!token) return record({ kind: "not_sent", problem: "ACTION_LINK_SECRET isn't set, so no secure link can be made." });
    const provider = emailProvider();
    if (!provider) return record({ kind: "not_sent", problem: "Email isn't connected on this backend." });
    const sender = platformSender();
    if (!sender.ok) return record({ kind: "not_sent", problem: sender.words });
    const optOut = await invitationUnsubscribeFor(args.grantId);
    if (!optOut) return record({ kind: "not_sent", problem: "Unsubscribe links aren't set up on this backend, so the invitation wasn't sent." });
    const mail = foundingPartnerInvitationEmail({ origin, unsubscribeUrl: optOut.pageUrl, contactName: found.contactName, companyName: found.companyName, email: found.to, months: found.months, monthlyCredits: monthlyCredits(), url: `${origin}${grantPath(token)}`, senderName: found.senderName });
    let outcome: Outcome;
    try {
      // One key per send: a retry of the same send can never deliver it twice.
      const result = await provider.send({ to: found.to, cc: found.cc, subject: mail.subject, html: mail.html, text: mail.text, from: sender.from, replyTo: found.replyTo ?? sender.replyTo, headers: optOut.headers, idempotencyKey: `founding-partner-${args.grantId}-${args.sendNumber}` });
      outcome = result.ok ? { kind: "sent", providerMessageId: result.providerMessageId } : { kind: "failed", retryable: result.retryable, problem: result.problem };
    } catch {
      // Nothing about the error is kept: it could carry the address or the link.
      outcome = { kind: "failed", retryable: false, problem: "The email service did not answer, so it is not known whether the email went. Check the email service before sending again." };
    }
    return record(outcome);
  },
});

/** Reads the message's last event back from the email service (Resend) and records delivery. Never sends anything. */
export const checkDelivery = internalAction({
  args: { grantId: v.id("foundingPartnerGrants"), providerMessageId: v.string() },
  handler: async (ctx, args): Promise<null> => {
    if (process.env.EMAIL_PROVIDER?.trim().toLowerCase() !== "resend") return null;
    const key = process.env.RESEND_API_KEY?.trim();
    if (!key || !/^[A-Za-z0-9-]{8,64}$/.test(args.providerMessageId)) return null;
    let event: string | null = null;
    try {
      const response = await fetch(`https://api.resend.com/emails/${args.providerMessageId}`, { headers: { Authorization: `Bearer ${key}` } });
      if (response.ok) event = String(((await response.json()) as { last_event?: unknown }).last_event ?? "") || null;
    } catch {
      return null;
    }
    if (event) await ctx.runMutation(internal.foundingPartners.deliveryChecked, { grantId: args.grantId, providerMessageId: args.providerMessageId, event });
    return null;
  },
});

export const deliveryChecked = internalMutation({
  args: { grantId: v.id("foundingPartnerGrants"), providerMessageId: v.string(), event: v.string() },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || grant.delivery.providerMessageId !== args.providerMessageId) return null;
    // Opened or clicked means it was delivered.
    const outcome = args.event === "opened" || args.event === "clicked" ? "delivered" : args.event === "delivery_delayed" ? "delayed" : args.event;
    const next = receiptState(grant.delivery.state, outcome);
    const now = Date.now();
    if (next && next !== grant.delivery.state) await ctx.db.patch(grant._id, { delivery: { ...grant.delivery, state: next, checkedAt: now }, log: logged(grant, now, `Email ${next} (read back from the email service).`), updatedAt: now });
    else await ctx.db.patch(grant._id, { delivery: { ...grant.delivery, checkedAt: now } });
    return null;
  },
});

// ── The reminder, and the end of the months ─────────────────────────────────────────────────────

/** Hourly (convex/crons.ts), a page of active grants at a time. Each step is idempotent: a second run changes nothing twice. */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const now = Date.now();
    const active = await ctx.db
      .query("foundingPartnerGrants")
      .withIndex("by_state", (q) => q.eq("state", "active"))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    if (!active.isDone) await ctx.scheduler.runAfter(0, internal.foundingPartners.sweep, { cursor: active.continueCursor });
    for (const grant of active.page) {
      if (!grant.endsAt || !grant.companyId) continue;
      // One reminder, about 30 days before the end. Marked before it is scheduled, so it goes at most once.
      if (!grant.reminderSentAt && grant.endsAt - now <= FOUNDING_PARTNER.reminderDays * DAY && grant.endsAt > now) {
        await ctx.db.patch(grant._id, { reminderSentAt: now, log: logged(grant, now, "Reminder sent: the complimentary months end soon. Nothing is charged automatically."), updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.foundingPartners.sendReminder, { grantId: grant._id });
      }
      if (grant.endsAt <= now && (grant.endNextAt ?? 0) <= now) {
        const attempts = grant.endAttempts ?? 0;
        const fresh = (await ctx.db.get(grant._id))!;
        await ctx.db.patch(grant._id, { endRequestedAt: grant.endRequestedAt ?? now, endNextAt: now + (END_BACKOFF[attempts] ?? 6 * HOUR), log: attempts === 0 ? logged(fresh, now, "The complimentary months are over: ending the plan. Nothing is charged.") : fresh.log, updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.foundingPartners.endPlan, { grantId: grant._id });
      }
    }
  },
});

export const endContext = internalQuery({
  args: { grantId: v.id("foundingPartnerGrants") },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || grant.state !== "active" || !grant.companyId || !grant.endsAt || grant.endsAt > Date.now()) return null;
    const billing = billingState();
    if (!billing.connected || (grant.env && grant.env !== billing.env)) return null;
    const account = await accountFor(ctx, grant.companyId, billing.env);
    return { companyId: grant.companyId, onPlan: account?.autumnPlanId === AUTUMN.foundingPartnerPlan && account.plan !== null, attempts: grant.endAttempts ?? 0 };
  },
});

/**
 * Ends the complimentary plan at once (Autumn ends a plan with no price immediately, never "at the end of the cycle").
 * Nothing is attached in its place, so nothing is charged. Billing sync then marks the grant ended.
 */
export const endPlan = internalAction({
  args: { grantId: v.id("foundingPartnerGrants") },
  handler: async (ctx, args): Promise<void> => {
    const target = await ctx.runQuery(internal.foundingPartners.endContext, args);
    if (!target) return;
    if (target.onPlan) {
      const answer = await updateSubscription({ customerId: customerIdFor(target.companyId), planId: AUTUMN.foundingPartnerPlan, cancelAction: "cancel_immediately" }, `founding-partner-end:${args.grantId}:${target.attempts}`);
      if (answer.kind !== "ok" && answer.kind !== "replayed") {
        await ctx.runMutation(internal.foundingPartners.endAnswered, { grantId: args.grantId, problem: answer.kind === "refused" || answer.kind === "unavailable" ? answer.message : "Billing did not confirm the end." });
        return;
      }
    }
    await ctx.runMutation(internal.foundingPartners.endAnswered, { grantId: args.grantId });
    await syncAccount(ctx, target.companyId);
  },
});

export const endAnswered = internalMutation({
  args: { grantId: v.id("foundingPartnerGrants"), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || grant.state !== "active") return null;
    const now = Date.now();
    await ctx.db.patch(grant._id, { endAttempts: (grant.endAttempts ?? 0) + 1, endProblem: args.problem?.slice(0, 300), ...(args.problem ? { log: logged(grant, now, `Ending the plan didn't go through yet: ${args.problem.slice(0, 200)} It is tried again.`) } : {}), updatedAt: now });
    return null;
  },
});

export const reminderContext = internalQuery({
  args: { grantId: v.id("foundingPartnerGrants") },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || grant.state !== "active" || !grant.endsAt || !grant.companyId) return null;
    const company = await ctx.db.get(grant.companyId);
    if (!company) return null;
    return { to: grant.email, replyTo: grant.replyTo ?? null, contactName: grant.contactName, companyName: company.name, endsAt: grant.endsAt, timezone: company.timezone };
  },
});

export const sendReminder = internalAction({
  args: { grantId: v.id("foundingPartnerGrants") },
  handler: async (ctx, args): Promise<null> => {
    const found = await ctx.runQuery(internal.foundingPartners.reminderContext, args);
    const origin = appOrigin();
    const provider = emailProvider();
    const sender = platformSender();
    if (!found || !origin || !provider || !sender.ok) return null;
    const mail = foundingPartnerEndingEmail({ origin, contactName: found.contactName, companyName: found.companyName, endsAt: found.endsAt, timezone: found.timezone, billingUrl: `${origin}/app/settings/billing` });
    try {
      await provider.send({ to: found.to, subject: mail.subject, html: mail.html, text: mail.text, from: sender.from, replyTo: found.replyTo ?? sender.replyTo, idempotencyKey: `founding-partner-ending-${args.grantId}` });
    } catch {
      // The reminder is a courtesy: the plan still ends without a charge.
    }
    return null;
  },
});

