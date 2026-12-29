/**
 * The private card page (/c/protect/<token>): a customer the office booked agrees to a hold for one visit, and any customer
 * whose card needs attention gives another or approves the hold themselves. No sign-in; the link is the authorization
 * (lib/finance/protectLinks.ts), it ends by itself, and it shows one visit's payment and nothing else. Staff and agents can
 * send it. Only whoever holds it can agree.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { protectMutation, protectQuery } from "./lib/builders";
import { customerFacingName, settingsRow as bookingSettingsRow } from "./lib/booking/settings";
import { capabilityOn } from "./lib/booking/capabilities";
import { recordEvent } from "./lib/events";
import { checkedKey, closeHoldForms, enterCard, formByKey, openSaveForm } from "./lib/finance/cardForms";
import { accountFields, cardOf, PROVIDER_NAME } from "./lib/finance/holdAccount";
import { customerHold, formOf, openHoldForm } from "./lib/finance/holdCustomer";
import { cannotHold, holdHash, holdWords, type HoldTerms } from "./lib/finance/holdOffer";
import { DEFAULT_LEAD, holdDueAt } from "./lib/finance/holdRules";
import { holdForInvoice, holdsReady } from "./lib/finance/holds";
import { settingsOf, settingsRow } from "./lib/finance/settings";
import { MIN_CENTS } from "./lib/finance/provider";
import { authorizationFor, stop } from "./lib/finance/savedCard";
import { allow } from "./lib/rateLimit";

const MINUTE = 60_000;

/** The hold this customer can agree to for this invoice as it stands, or why there is none. */
async function offerFor(ctx: QueryCtx | MutationCtx, invoice: Doc<"invoices">, company: Doc<"companies">) {
  const job = invoice.jobId ? await ctx.db.get(invoice.jobId) : null;
  const customer = await ctx.db.get(invoice.customerId);
  if (invoice.status !== "open" || !job || job.status !== "scheduled" || job.startsAt <= Date.now() || !customer) return { ok: false as const, why: "There's nothing to set up for this visit any more." };
  const settings = await bookingSettingsRow(ctx, company._id);
  const ready = await holdsReady(ctx, company, settingsOf(await settingsRow(ctx, company._id)).paymentProvider);
  if (!ready.ready || !capabilityOn(settings, "holds")) return { ok: false as const, why: "This company doesn't take card holds right now. Please contact them about how to pay." };
  const rule = settings?.paymentPolicies.find((policy) => policy.hold)?.hold;
  const leadHours = rule?.leadHours ?? DEFAULT_LEAD;
  const owed = invoice.totals.balanceCents - invoice.totals.processingCents;
  const no = cannotHold({ startsAt: job.startsAt, endsAt: job.endsAt, capCents: owed, leadHours, minCents: MIN_CENTS[ready.account.provider], visits: invoice.coveredJobIds?.length ?? 1 });
  if (no) return { ok: false as const, why: no };
  const name = await customerFacingName(ctx, company);
  const now = Date.now();
  const terms: HoldTerms = { company: name, paidNowCents: 0, capCents: owed, leadHours, startsAt: job.startsAt, booked: true };
  const words = holdWords(terms, now);
  const policyVersion = rule?.version ?? 1;
  const quoteHash = `${invoice._id}:${invoice.revision}:${invoice.totals.totalCents}`;
  const hash = holdHash(words, terms, { companyId: company._id, invoiceId: invoice._id, customer: customer._id, quoteHash, accountId: ready.account.accountId, livemode: ready.account.livemode, policyVersion });
  return { ok: true as const, words, hash, capCents: owed, leadHours, placedAt: holdDueAt(job.startsAt, leadHours, now), policyVersion, quoteHash, account: ready.account, customer, company: name };
}

export const view = protectQuery({
  args: {},
  handler: async (ctx) => {
    if (!ctx.protect) return null;
    const { invoice, company, link } = ctx.protect;
    const job = invoice.jobId ? await ctx.db.get(invoice.jobId) : null;
    const customer = await ctx.db.get(invoice.customerId);
    const settings = await bookingSettingsRow(ctx, company._id);
    const hold = await customerHold(ctx, invoice);
    // Agreed already, or it ended for good: there is nothing new to agree to. After they took it back, they may agree again.
    const agreed = await authorizationFor(ctx, invoice);
    const offer = agreed?.hold || (hold && !["released", "not_needed"].includes(hold.state)) ? null : await offerFor(ctx, invoice, company);
    const tz = company.timezone;
    return {
      company: { name: await customerFacingName(ctx, company), phone: settings?.profile.phone ?? null, email: settings?.profile.email ?? null, brandColor: settings?.profile.brandColor ?? null },
      customer: customer?.name ?? null,
      /** Whose card form this page shows. */
      provider: PROVIDER_NAME[agreed ? cardOf(agreed).provider : settingsOf(await settingsRow(ctx, company._id)).paymentProvider],
      service: invoice.lines[0]?.description ?? "Your visit",
      visit: job ? { startsAt: job.startsAt, label: new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(job.startsAt)), status: job.status } : null,
      timezone: tz,
      money: { totalCents: invoice.totals.totalCents, paidCents: invoice.totals.paidCents - invoice.totals.refundedCents, creditCents: invoice.totals.creditedCents, leftCents: Math.max(0, invoice.totals.balanceCents) },
      offer: offer?.ok ? { words: offer.words, hash: offer.hash, capCents: offer.capCents, leadHours: offer.leadHours, placedAt: offer.placedAt, soon: offer.placedAt <= Date.now() } : null,
      noOffer: offer && !offer.ok ? offer.why : null,
      hold,
      expiresAt: link.expiresAt,
    };
  },
});

/** They ticked the box beside these exact words and asked for the card form. Nothing is charged by it. */
export const agree = protectMutation({
  args: { hash: v.string(), clientKey: v.string() },
  handler: async (ctx, args) => {
    const clientKey = checkedKey(args.clientKey);
    const repeat = await formByKey(ctx, ctx.companyId, clientKey);
    if (repeat && repeat.customerId === ctx.invoice.customerId) return { formId: repeat._id };
    if (repeat || !(await allow(ctx, `protect-agree:${ctx.invoice._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    const offer = await offerFor(ctx, ctx.invoice, ctx.company);
    if (!offer.ok) return { refused: offer.why };
    if (offer.hash !== args.hash) return { refused: "What you would agree to changed. Please read it again." };
    const now = Date.now();
    const mine = await ctx.db
      .query("paymentAuthorizations")
      .withIndex("by_company_scope_invoice", (q) => q.eq("companyId", ctx.companyId).eq("scope.invoiceId", ctx.invoice._id))
      .order("desc")
      .take(20);
    if (mine.some((row) => row.status === "active")) return { refused: "You already agreed to this. Reload the page to see where it stands." };
    let authorization = mine.find((row) => row.status === "pending" && row.wordsHash === offer.hash) ?? null;
    if (!authorization) {
      for (const row of mine) if (row.status === "pending") await ctx.db.patch(row._id, { status: "stopped", updatedAt: now });
      const id = await ctx.db.insert("paymentAuthorizations", {
        companyId: ctx.companyId,
        customerId: ctx.invoice.customerId,
        scope: { kind: "invoice", invoiceId: ctx.invoice._id },
        words: offer.words,
        wordsHash: offer.hash,
        hold: { leadHours: offer.leadHours, termsHash: offer.hash, policyVersion: offer.policyVersion, currency: "usd", quoteHash: offer.quoteHash, companyName: offer.company, customerName: offer.customer.name },
        maxCents: offer.capCents,
        status: "pending",
        ...accountFields(offer.account),
        grantedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      authorization = (await ctx.db.get(id))!;
      await recordEvent(ctx, { companyId: ctx.companyId, type: "payment_authorization.agreed", actor: { kind: "system" }, subject: { table: "customers", id: ctx.invoice.customerId }, data: { scope: "invoice", maxCents: offer.capCents, by: "customer", linkId: ctx.link._id } });
    }
    return { formId: await openSaveForm(ctx, { authorization, clientKey }) };
  },
});

/** Another card for the hold, or approving the hold themselves. */
export const openCard = protectMutation({
  args: { clientKey: v.string() },
  handler: async (ctx, args) => {
    const clientKey = checkedKey(args.clientKey);
    if (!(await allow(ctx, `protect-card:${ctx.invoice._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    return { formId: await openHoldForm(ctx, ctx.invoice, clientKey) };
  },
});

export const form = protectQuery({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args) => (ctx.protect ? ((await formOf(ctx, ctx.protect.invoice, args.formId))?.view ?? null) : null),
});

/** Square's own form gave the page a one-time token for the card the customer typed. */
export const cardEntered = protectMutation({
  args: { formId: v.id("cardForms"), source: v.string() },
  handler: async (ctx, args) => {
    const found = await formOf(ctx, ctx.invoice, args.formId);
    if (!found) return { refused: "This card form is no longer open. Reload the page and try again." };
    if (!(await allow(ctx, `card-entered:${ctx.invoice._id}`, 10, 15 * MINUTE))) return { refused: "Too many tries. Please wait a few minutes and try again." };
    return enterCard(ctx, found.form, args.source);
  },
});

/** Back from the card form: Stripe is asked now. Being back proves nothing. */
export const returned = protectMutation({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args) => {
    const found = await formOf(ctx, ctx.invoice, args.formId);
    if (!found || !(await allow(ctx, `protect-return:${args.formId}`, 20, 10 * MINUTE))) return { ok: false };
    await ctx.scheduler.runAfter(0, internal.cardForms.sync, { formId: args.formId });
    return { ok: true };
  },
});

/** The customer takes their permission back. A hold that is in place is released; money already collected isn't undone here. */
export const withdraw = protectMutation({
  args: {},
  handler: async (ctx) => {
    const authorization = await authorizationFor(ctx, ctx.invoice);
    if (!authorization?.hold) return { ok: true };
    const hold = await holdForInvoice(ctx, ctx.invoice);
    if (hold) await closeHoldForms(ctx, hold._id);
    await stop(ctx, authorization, "customer");
    return { ok: true };
  },
});
