/** Card forms' work with Stripe (lib/finance/cardForms.ts): making one, and reading what the customer did on it. */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { cardOf, withCard } from "./lib/finance/holdAccount";
import { cardReady, openHold } from "./lib/finance/holds";
import { cardLabel, cancelConnectedSetup, createConnectedCustomer, createConnectedSetup, retrieveConnectedSetup } from "./lib/finance/stripe";

const MINUTE = 60_000;
const BACKOFF = [5_000, 30_000, 2 * MINUTE, 10 * MINUTE];

export const rowFor = internalQuery({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args) => {
    const form = await ctx.db.get(args.formId);
    const customer = form ? await ctx.db.get(form.customerId) : null;
    return form && customer ? { form, name: customer.name, email: customer.email ?? null } : null;
  },
});

/** Makes the form at Stripe. Asked again after a lost answer, Stripe answers with the same one. */
export const create = internalAction({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args): Promise<void> => {
    const found: { form: Doc<"cardForms">; name: string; email: string | null } | null = await ctx.runQuery(internal.cardForms.rowFor, args);
    if (!found || found.form.status !== "open" || found.form.intentId || found.form.kind !== "save") return;
    const { form } = found;
    let customerId = form.stripeCustomerId;
    if (!customerId) {
      const made = await createConnectedCustomer({ accountId: form.accountId, authorizationId: form.authorizationId, companyId: form.companyId, name: found.name, email: found.email ?? undefined });
      if (made.kind !== "ok") return void (await ctx.runMutation(internal.cardForms.notMade, { formId: form._id, refused: made.kind === "refused" }));
      customerId = made.data.id;
    }
    const setup = await createConnectedSetup({ accountId: form.accountId, formId: form._id, companyId: form.companyId, customerId });
    if (setup.kind === "ok" && setup.data.client_secret) await ctx.runMutation(internal.cardForms.made, { formId: form._id, customerId, intentId: setup.data.id, clientSecret: setup.data.client_secret });
    else await ctx.runMutation(internal.cardForms.notMade, { formId: form._id, refused: setup.kind === "refused" });
  },
});

export const made = internalMutation({
  args: { formId: v.id("cardForms"), customerId: v.string(), intentId: v.string(), clientSecret: v.string() },
  handler: async (ctx, args) => {
    const form = (await ctx.db.get(args.formId))!;
    const open = form.status === "open";
    await ctx.db.patch(form._id, { stripeCustomerId: args.customerId, intentId: args.intentId, clientSecret: open ? args.clientSecret : undefined, updatedAt: Date.now() });
    const authorization = await ctx.db.get(form.authorizationId);
    if (authorization && !cardOf(authorization).customerId) await ctx.db.patch(authorization._id, { ...withCard(authorization, { customerId: args.customerId }), updatedAt: Date.now() });
    if (!open) await ctx.scheduler.runAfter(0, internal.cardForms.close, { formId: form._id });
  },
});

export const notMade = internalMutation({
  args: { formId: v.id("cardForms"), refused: v.boolean() },
  handler: async (ctx, args) => {
    const form = (await ctx.db.get(args.formId))!;
    if (form.status !== "open" || form.intentId) return;
    const tries = form.createTries + 1;
    if (args.refused || tries > BACKOFF.length) return void (await ctx.db.patch(form._id, { status: "failed", problem: "The card form couldn't be opened. Nothing was charged. Please try again.", createTries: tries, updatedAt: Date.now() }));
    await ctx.db.patch(form._id, { createTries: tries, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(BACKOFF[tries - 1]!, internal.cardForms.create, { formId: form._id });
  },
});

/** A form nobody should finish any more is ended at Stripe too. If it was finished first, that is what counts. */
export const close = internalAction({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.cardForms.rowFor, args);
    if (found?.form.intentId && found.form.kind === "save") await cancelConnectedSetup(found.form.accountId, found.form.intentId, found.form._id);
  },
});

/** Reads a form back from Stripe: the customer returned from it, Stripe said it changed, or it was left open a while. */
export const sync = internalAction({
  args: { formId: v.id("cardForms") },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.cardForms.rowFor, args);
    if (!found) return;
    const { form } = found;
    if (form.kind === "approve") return void (form.holdId ? await ctx.runAction(internal.paymentHolds.check, { holdId: form.holdId }) : null);
    if (form.status !== "open") return;
    // Square says nothing about a form nobody finished. A card already typed is asked about again under its own key.
    if (form.square) return void (form.square.source ? await ctx.runAction(internal.squareCards.save, { formId: form._id, tries: form.square.tries }) : null);
    if (!form.intentId) return void (await ctx.runAction(internal.cardForms.create, args));
    const answer = await retrieveConnectedSetup(form.accountId, form.intentId);
    if (answer.kind !== "ok") return;
    const setup = answer.data;
    const method = setup.payment_method;
    await ctx.runMutation(internal.cardForms.read, {
      formId: form._id,
      status: setup.status,
      livemode: setup.livemode === true,
      customerId: typeof setup.customer === "string" ? setup.customer : (setup.customer?.id ?? null),
      paymentMethodId: typeof method === "string" ? method : (method?.id ?? null),
      methodLabel: typeof method === "object" ? (cardLabel(method?.card) ?? null) : null,
      problem: setup.last_setup_error?.message?.slice(0, 200) ?? null,
    });
  },
});

export const read = internalMutation({
  args: { formId: v.id("cardForms"), status: v.string(), livemode: v.boolean(), customerId: v.union(v.string(), v.null()), paymentMethodId: v.union(v.string(), v.null()), methodLabel: v.union(v.string(), v.null()), problem: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const form = (await ctx.db.get(args.formId))!;
    if (form.status !== "open") return;
    const now = Date.now();
    if (args.status === "canceled") return void (await ctx.db.patch(form._id, { status: "closed", clientSecret: undefined, updatedAt: now }));
    if (args.status !== "succeeded") {
      if (args.problem && args.problem !== form.problem) await ctx.db.patch(form._id, { problem: args.problem, updatedAt: now });
      return;
    }
    // A card saved for somebody else, or in the other mode, is no card for this.
    if (!args.paymentMethodId || args.customerId !== (form.square?.customerId ?? form.stripeCustomerId) || args.livemode !== form.livemode) return void (await ctx.db.patch(form._id, { status: "failed", clientSecret: undefined, problem: "The card couldn't be saved. Please try again.", updatedAt: now }));
    await ctx.db.patch(form._id, { status: "done", clientSecret: undefined, ...(form.square ? { square: { ...form.square, source: undefined } } : {}), problem: undefined, updatedAt: now });
    const authorization = (await ctx.db.get(form.authorizationId))!;
    // Taken back while the form was open: the card is saved at Stripe, and there is no permission to use it.
    if (authorization.status === "stopped" || authorization.status === "unavailable") return;
    await ctx.db.patch(authorization._id, { status: "active", ...withCard(authorization, { customerId: args.customerId!, paymentMethodId: args.paymentMethodId, ...(args.methodLabel ? { methodLabel: args.methodLabel } : {}) }), updatedAt: now });
    await recordEvent(ctx, { companyId: form.companyId, type: authorization.status === "active" ? "payment_authorization.card_changed" : "payment_authorization.active", actor: { kind: "system" }, subject: { table: "customers", id: form.customerId }, data: { scope: authorization.scope.kind, maxCents: authorization.maxCents, hold: true } });
    if (form.holdId) {
      const hold = await ctx.db.get(form.holdId);
      if (hold) {
        if (args.methodLabel) await ctx.db.patch(hold._id, { methodLabel: args.methodLabel });
        await cardReady(ctx, (await ctx.db.get(hold._id))!);
      }
    } else if (authorization.scope.kind === "invoice") {
      const invoice = await ctx.db.get(authorization.scope.invoiceId);
      const job = invoice?.jobId ? await ctx.db.get(invoice.jobId) : null;
      if (invoice?.status === "open" && job) await openHold(ctx, { authorization: (await ctx.db.get(authorization._id))!, job, invoiceId: invoice._id });
    } else if (form.sessionId) await ctx.scheduler.runAfter(0, internal.bookingOps.finalize, { sessionId: form.sessionId });
  },
});

/** Every ten minutes: a form somebody left is read, in case they finished it and Stripe's notice never came, then ended after a day. */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()), before: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const before = args.before ?? Date.now() - 10 * MINUTE;
    const page = await ctx.db
      .query("cardForms")
      .withIndex("by_status_updated", (q) => q.eq("status", "open").lte("updatedAt", before))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    for (const form of page.page) {
      if (form.kind === "save" && before - form.createdAt > 24 * 60 * MINUTE) {
        await ctx.db.patch(form._id, { status: "closed", clientSecret: undefined, updatedAt: Date.now() });
        if (form.intentId) await ctx.scheduler.runAfter(0, internal.cardForms.close, { formId: form._id });
      } else await ctx.scheduler.runAfter(0, internal.cardForms.sync, { formId: form._id });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.cardForms.sweep, { cursor: page.continueCursor, before });
    return page.page.length;
  },
});
