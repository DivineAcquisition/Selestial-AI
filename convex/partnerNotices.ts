/**
 * Selestial Partners notices: branded email for each program event (convex/partners.ts). One email per event,
 * deduplicated by an idempotency key made from the occurrence that caused it (its audit row), so the same kind of
 * event twice sends twice and a retry sends once; commission emails are batched to at most one a day per partner.
 * The portal shows the same facts from the ledger, so a partner who opts out of email misses nothing.
 * Never sent from tests or the presenter demo (convex/lib/email/provider.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalQuery } from "./_generated/server";
import { emailLayout, emailText, escapeHtml } from "./lib/email/layout";
import { PLATFORM, platformClosing } from "./lib/email/platformIdentity";
import { emailProvider } from "./lib/email/provider";
import { platformSender } from "./lib/email/senders";

export const NOTICE_KINDS = ["application_received", "welcome_active", "approved", "changes_requested", "rejected", "suspended", "payout_setup_incomplete", "commission_earned", "commission_reversed", "payout_sent", "payout_failed", "program_update"] as const;
type Kind = (typeof NOTICE_KINDS)[number];

const DAY = 86_400_000;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function portal(path: string): string {
  const origin = (process.env.PARTNERS_ORIGIN ?? "").trim().replace(/\/+$/, "");
  if (origin) return `${origin}${path}`;
  const site = (process.env.NEXT_PUBLIC_SITE_ORIGIN ?? "https://selestial.io").trim().replace(/\/+$/, "");
  return `${site}/partners${path}`;
}

/** The words of each notice. Plain, factual, no promises of earnings. */
export function noticeCopy(kind: Kind, facts: { name: string; cents?: number; note?: string }): { subject: string; heading: string; lines: string[]; action: { label: string; url: string } } {
  const hi = `Hi ${facts.name},`;
  switch (kind) {
    case "application_received":
      return { subject: "We received your Selestial Partners application", heading: "Application received", lines: [hi, "Thanks for applying to Selestial Partners. Our team reviews every application, usually within a few business days.", "We'll email you when there's a decision. You can check the status at any time."], action: { label: "View application", url: portal("/application") } };
    case "welcome_active":
    case "approved":
      return { subject: "Your Selestial Partners link is ready", heading: "You're in", lines: [hi, "Your partner account is active and your referral link is ready to share.", "Set up payouts with Stripe whenever you're ready. Commissions are tracked either way."], action: { label: "Get your link", url: portal("/dashboard") } };
    case "changes_requested":
      return { subject: "Your Selestial Partners application needs a change", heading: "A change is needed", lines: [hi, "Before we can approve your application, please update it:", facts.note ?? ""], action: { label: "Update application", url: portal("/onboarding") } };
    case "rejected":
      return { subject: "Your Selestial Partners application", heading: "Application not approved", lines: [hi, "Thanks for your interest. We're not able to approve this application.", facts.note ?? ""], action: { label: "View details", url: portal("/application") } };
    case "suspended":
      return { subject: "Your Selestial Partners account is paused", heading: "Account paused", lines: [hi, "Your partner account is paused while our team reviews it. Your earned balance is kept and shown in your portal.", `Questions? Write to ${PLATFORM.supportEmail}.`], action: { label: "Open portal", url: portal("/dashboard") } };
    case "payout_setup_incomplete":
      return { subject: "Finish your payout setup", heading: "Payout setup needs attention", lines: [hi, "Stripe needs more information before we can send your payouts. Your commissions are still tracked."], action: { label: "Finish setup", url: portal("/payouts") } };
    case "commission_earned":
      return { subject: "You earned a Selestial Partners commission", heading: "New commission", lines: [hi, `A business you referred paid for Selestial. You earned ${money(facts.cents ?? 0)}.`, "It becomes available after the holding period, and can be reversed if the payment is refunded."], action: { label: "See earnings", url: portal("/earnings") } };
    case "commission_reversed":
      return { subject: "A commission was adjusted", heading: "Commission adjusted", lines: [hi, "A referred business's payment was refunded, so the matching commission was reversed. The details are in your earnings."], action: { label: "See earnings", url: portal("/earnings") } };
    case "payout_sent":
      return { subject: "Your Selestial Partners payout is on its way", heading: "Payout sent", lines: [hi, `We sent ${money(facts.cents ?? 0)} to your Stripe account. Stripe pays it out to your bank on your Stripe payout schedule.`], action: { label: "View payouts", url: portal("/payouts") } };
    case "payout_failed":
      return { subject: "Your Selestial Partners payout didn't go through", heading: "Payout not completed", lines: [hi, "Your payout couldn't be completed. The amount is back in your available balance.", facts.note ?? ""], action: { label: "See what to do", url: portal("/payouts") } };
    case "program_update":
      return { subject: "Selestial Partners program update", heading: "Program update", lines: [hi, facts.note ?? "We've updated the program terms."], action: { label: "Read the terms", url: portal("/terms") } };
  }
}

export const noticeFacts = internalQuery({
  args: { partnerId: v.id("partners"), commissionId: v.optional(v.id("partnerCommissions")), payoutId: v.optional(v.id("partnerPayouts")) },
  handler: async (ctx, args) => {
    const partner = await ctx.db.get(args.partnerId);
    if (!partner) return null;
    const commission = args.commissionId ? await ctx.db.get(args.commissionId) : null;
    const payout = args.payoutId ? await ctx.db.get(args.payoutId) : null;
    return {
      email: partner.email,
      name: partner.name.split(" ")[0] || partner.name,
      optOut: partner.emailOptOut ?? false,
      note: partner.statusNote ?? payout?.problem ?? undefined,
      cents: commission?.cents ?? payout?.cents,
      dayKey: `${args.partnerId}-${Math.floor(Date.now() / DAY)}`,
    };
  },
});

export const send = internalAction({
  args: {
    partnerId: v.id("partners"),
    kind: v.union(...NOTICE_KINDS.map((k) => v.literal(k))),
    commissionId: v.optional(v.id("partnerCommissions")),
    payoutId: v.optional(v.id("partnerPayouts")),
    /** What caused this notice, once: the partnerAudit row (or another per-occurrence id). Part of the idempotency key. */
    occurrence: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<string> => {
    const facts = await ctx.runQuery(internal.partnerNotices.noticeFacts, { partnerId: args.partnerId, commissionId: args.commissionId, payoutId: args.payoutId });
    if (!facts || !facts.email) return "no_partner";
    // Account and payment notices always go; commission news respects the opt-out and goes at most once a day.
    const optional = args.kind === "commission_earned" || args.kind === "commission_reversed" || args.kind === "program_update";
    if (optional && facts.optOut) return "opted_out";
    const provider = emailProvider();
    const sender = platformSender();
    if (!provider || !sender.ok) return "email_off";
    const copy = noticeCopy(args.kind, { name: facts.name, cents: facts.cents, note: facts.note });
    const lines = copy.lines.filter(Boolean);
    // The provider drops a repeated key, so a second commission the same day sends nothing more. Every other notice is
    // keyed by the occurrence that caused it: a second "changes requested" sends again, a retry of the same one never.
    // Without an occurrence (a call scheduled before it was passed) the key is the payout, commission or partner.
    const subject = args.occurrence ? `${args.partnerId}-${args.occurrence}` : (args.payoutId ?? args.commissionId ?? args.partnerId);
    const key = args.kind === "commission_earned" ? `partner-commission-${facts.dayKey}` : `partner-${args.kind}-${subject}`;
    // Account and payment notices always go, so they never offer to turn themselves off.
    const footnote = optional ? "You're receiving this because you're a Selestial Partner. You can turn commission and program news off in your partner settings." : "You're receiving this because you have a Selestial Partners account. Account and payout notices are always sent.";
    const closing = platformClosing(optional ? [{ label: "Partner settings", url: portal("/settings") }] : []);
    const result = await provider.send({
      to: facts.email,
      subject: copy.subject,
      html: emailLayout({ preheader: lines[1] ?? copy.heading, heading: copy.heading, bodyHtml: lines.map((l) => `<p style="margin:0 0 14px 0;">${escapeHtml(l)}</p>`).join(""), action: copy.action, footnote, closing }),
      text: emailText({ heading: copy.heading, lines, action: copy.action, footnote, closing }),
      idempotencyKey: key,
      from: sender.from,
    });
    return result.ok ? "sent" : "failed";
  },
});
