/**
 * Finance › Team Pay: the two notes an Owner sends a contractor about being paid.
 *
 *  bank     how to set up the bank they're paid to: their own Selestial link, where Stripe asks for it (convex/connectPay.ts)
 *  receipt  asking whether a payment that was sent reached them, with their earnings statement
 *
 * Each is previewed, sent only when the Owner presses Send, once, and through the shared door: the sending policy decides
 * (permission, the do-not-contact list, quiet hours). Neither changes any pay. An answer comes back as a message; a payment
 * counts as paid only when the Owner confirms it.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { cleanerLinks, issuePortalLink, portalLinksConfigured, portalLinkState } from "./lib/cleaners/portal";
import { queueCleanerMessage } from "./lib/cleaners/outbox";
import { cleanersSettings } from "./lib/cleaners/settings";
import { money } from "./lib/dispatch/pay";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireFinance } from "./lib/finance/authority";
import { canSendTo, queueCleanerStatement } from "./lib/finance/cleanerOutbox";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { livesHere, payeeRow } from "./lib/finance/connectRuns";
import { payeeCanFinish, payeeWords } from "./lib/finance/connectWords";
import { localDateKey } from "./lib/finance/settings";
import { issueStatementLink, liveStatementLink, statementLinksConfigured } from "./lib/finance/statementLinks";
import { payOpenTo, payPlace, placeWords } from "./lib/finance/ownStripe";

const { ownerMutation, ownerQuery } = areaBuilders("finance");
type Ctx = (QueryCtx | MutationCtx) & MemberAccess;
const DAY = 86_400_000;

const about = v.union(v.object({ kind: v.literal("bank"), cleanerId: v.id("cleaners") }), v.object({ kind: v.literal("receipt"), paymentId: v.id("teamPayments") }));
type About = { kind: "bank"; cleanerId: Id<"cleaners"> } | { kind: "receipt"; paymentId: Id<"teamPayments"> };
const channelValidator = v.union(v.literal("sms"), v.literal("email"));

const dayWords = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Who it goes to and what it says, or why it isn't one to send. */
async function plan(ctx: Ctx, to: About): Promise<{ cleaner: Doc<"cleaners">; payment: Doc<"teamPayments"> | null; sms: string; email: { subject: string; body: string }; problem: string | null }> {
  const company = ctx.company.name;
  if (to.kind === "bank") {
    const cleaner = await owned(ctx, to.cleanerId);
    const first = cleaner.name.trim().split(/\s+/)[0];
    const place = await payPlace(ctx, ctx.companyId);
    const row = await payeeRow(ctx, ctx.companyId, cleaner._id);
    // One made in another Stripe account can't be paid from here, so they set it up again.
    const theirs = row && place.ok && livesHere(row, place.platform) ? row : null;
    const problem = cleaner.status === "ended" ? "This engagement has ended." : cleaner.engagement !== "contractor" ? "Only a contractor sets up a bank for bank transfers." : !payOpenTo(ctx.companyId) ? "Bank transfers aren't open to your company yet." : !place.ok ? `${placeWords(place.problem).words} ${placeWords(place.problem).next}` : theirs?.status === "ready" ? `${first} has already set up their bank.` : !payeeCanFinish(theirs?.code) ? `${payeeWords(theirs!.code!).words} ${payeeWords(theirs!.code!).next ?? ""}`.trim() : !portalLinksConfigured() ? "Private links aren't switched on for this deployment yet." : null;
    return {
      cleaner, payment: null, problem,
      sms: `${company}: Hi ${first}, we can pay you straight to your bank. Add it here, under Pay: {link} Stripe keeps the number private. We never see it. Reply STOP to stop texts.`,
      email: { subject: `Get paid to your bank by ${company}`, body: `Hi ${first},\n\nWe can pay you straight to your bank. Open your link and choose Pay to add it:\n\n{link}\n\nStripe, the company that moves the money, asks who you are, your bank and your tax details. We never see your bank login or account number.\n\nThank you,\n${company}` },
    };
  }
  const payment = await owned(ctx, to.paymentId);
  const cleaner = await owned(ctx, payment.cleanerId);
  const first = cleaner.name.trim().split(/\s+/)[0];
  // The day the money went to them. A run is approved a week or more before that.
  const words = `${money(payment.amountCents)} on ${dayWords(localDateKey(payment.provider?.submittedAt ?? payment.startedAt, ctx.company.timezone))}`;
  const problem = payment.status === "paid" ? "You've already confirmed this one arrived." : payment.status === "canceled" ? "This payment was canceled, so there is nothing to ask about." : payment.provider && !["submitted", "arrived"].includes(payment.provider.state) ? "It hasn't been sent yet, so there is nothing to ask about." : !statementLinksConfigured() ? "Private links aren't switched on for this deployment yet." : null;
  return {
    cleaner, payment, problem,
    sms: `${company}: Hi ${first}, we sent you ${words}. Did it reach you? Your pay and payments are here: {link} Reply STOP to stop texts.`,
    email: { subject: `Did your ${money(payment.amountCents)} from ${company} arrive?`, body: `Hi ${first},\n\nWe sent you ${words}. Did it reach you? Reply to this email either way.\n\nYour pay and payments are here:\n\n{link}\n\nThank you,\n${company}` },
  };
}

const facts = (to: About, channel: "sms" | "email", check: { address: string | null; ok: boolean }, body: string) => ({ kind: to.kind, about: to.kind === "bank" ? to.cleanerId : to.paymentId, channel, to: check.address, ok: check.ok, body });

export const preview = ownerQuery({
  args: { about, channel: channelValidator },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const note = await plan(ctx, args.about);
    const check = await canSendTo(ctx, ctx.companyId, note.cleaner, args.channel);
    const body = args.channel === "sms" ? note.sms : note.email.body;
    const problem = note.problem ?? (check.ok ? null : check.words);
    return { name: note.cleaner.name, to: check.address, subject: args.channel === "email" ? note.email.subject : null, preview: body.replace("{link}", "[private link]"), problem, bindsTo: await bindsTo("pay_text", facts(args.about, args.channel, check, body)) };
  },
});

/** Sends exactly what was previewed. The same press again, or a retry after a lost answer, sends nothing new. */
export const send = ownerMutation({
  args: { about, channel: channelValidator, bindsTo: v.string(), clientKey: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const note = await plan(ctx, args.about);
    if (note.problem) throw userError(note.problem);
    const check = await canSendTo(ctx, ctx.companyId, note.cleaner, args.channel);
    const body = args.channel === "sms" ? note.sms : note.email.body;
    await requireSame(args.bindsTo, "pay_text", facts(args.about, args.channel, check, body));
    const key = args.clientKey.slice(0, 80), subject = args.channel === "email" ? note.email.subject : undefined, actor = byMember(ctx);
    if (args.about.kind === "receipt") {
      if (!(await liveStatementLink(ctx, ctx.companyId, note.cleaner._id))) await issueStatementLink(ctx, { companyId: ctx.companyId, cleanerId: note.cleaner._id, by: ctx.member._id });
      const message = await queueCleanerStatement(ctx, { company: ctx.company, cleaner: note.cleaner, channel: args.channel, subject, body, replyTo: ctx.member.email, dedupeKey: `pay.receipt:${note.payment!._id}:${args.channel}:${key}`, actor });
      return { status: message.status, problem: message.problem ?? null };
    }
    const now = Date.now();
    // The link they already have keeps working: a new one would close it. One about to run out would be no use by the time they read it.
    const live = (await cleanerLinks(ctx, ctx.companyId, note.cleaner._id)).find((link) => link.purpose === "portal" && portalLinkState(link, now) === "active" && link.expiresAt > now + 7 * DAY);
    const link = live ?? (await issuePortalLink(ctx, { companyId: ctx.companyId, holder: { cleanerId: note.cleaner._id }, purpose: "portal", expiresAt: now + cleanersSettings(ctx.company).portalLinkDays * DAY, issuedBy: { kind: "member", memberId: ctx.member._id }, actor }));
    const message = await queueCleanerMessage(ctx, { company: ctx.company, cleaner: note.cleaner, channel: args.channel, purpose: "portal_invitation", subject, body, dedupeKey: `pay.bank:${note.cleaner._id}:${args.channel}:${key}`, link, actor });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.portal_invited", actor, subject: { table: "cleaners", id: note.cleaner._id }, data: { channel: args.channel, messageStatus: message.status } });
    return { status: message.status, problem: message.problem ?? null };
  },
});
