/**
 * Card forms for Payment Protection (docs/finance/payment-protection.md): saving a card with nothing to pay today, giving
 * another card for a hold, or approving a hold the customer's bank asked about. Stripe draws and reads the form on the company's
 * own account. Being sent back from it proves nothing: only what Stripe says afterwards does (convex/cardForms.ts).
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { MAX_ATTEMPTS } from "./holdRules";
import { factsOf, start } from "./holds";
import { MIN_CENTS } from "./provider";
import { stripeConfig } from "./stripe";

type Forms = Doc<"cardForms">;

export const checkedKey = (clientKey: string): string => {
  if (!/^[\w-]{8,80}$/.test(clientKey)) throw userError("Reload the page and try again.");
  return clientKey;
};

export async function formByKey(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, clientKey: string): Promise<Forms | null> {
  return ctx.db
    .query("cardForms")
    .withIndex("by_company_clientKey", (q) => q.eq("companyId", companyId).eq("clientKey", clientKey))
    .unique();
}

/** Opens a form that saves a card for this permission. Whatever form was open for the same thing is closed. */
export async function openSaveForm(ctx: MutationCtx, input: { authorization: Doc<"paymentAuthorizations">; clientKey: string; sessionId?: Id<"bookingSessions">; holdId?: Id<"paymentHolds"> }): Promise<Id<"cardForms">> {
  const now = Date.now();
  const { authorization } = input;
  if (input.sessionId) await closeSessionForms(ctx, authorization.companyId, input.sessionId);
  if (input.holdId) await closeHoldForms(ctx, input.holdId);
  const formId = await ctx.db.insert("cardForms", {
    companyId: authorization.companyId,
    customerId: authorization.customerId,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.holdId ? { holdId: input.holdId } : {}),
    authorizationId: authorization._id,
    kind: "save",
    clientKey: input.clientKey,
    status: "open",
    accountId: authorization.stripe.accountId,
    livemode: authorization.stripe.livemode,
    ...(authorization.stripe.customerId ? { stripeCustomerId: authorization.stripe.customerId } : {}),
    createTries: 0,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.cardForms.create, { formId });
  return formId;
}

/**
 * Opens a form on which the customer places the hold themselves, with this card or another. It is one of the hold's own
 * requests to the bank, and counts as a try. While it is open nothing else is asked of the bank for this visit.
 */
export async function openApproveForm(ctx: MutationCtx, hold: Doc<"paymentHolds">, authorization: Doc<"paymentAuthorizations">, clientKey: string): Promise<Id<"cardForms">> {
  const f = await factsOf(ctx, hold);
  const amount = Math.min(f.owedCents, f.capCents);
  if (hold.operationId || hold.state !== "action_required" || hold.attempts >= MAX_ATTEMPTS || hold.visitStartsAt <= f.now || amount < MIN_CENTS.stripe) throw userError("The hold can't be placed from here right now. Please contact the company.");
  await closeHoldForms(ctx, hold._id);
  const operationId = await start(ctx, hold, "authorize", amount, { onSession: true, reason: "The customer opened the form to approve it." });
  return ctx.db.insert("cardForms", {
    companyId: hold.companyId,
    customerId: hold.customerId,
    holdId: hold._id,
    authorizationId: authorization._id,
    kind: "approve",
    operationId,
    clientKey,
    status: "open",
    accountId: hold.accountId,
    livemode: hold.livemode,
    ...(authorization.stripe.customerId ? { stripeCustomerId: authorization.stripe.customerId } : {}),
    createTries: 0,
    createdAt: f.now,
    updatedAt: f.now,
  });
}

async function closeForm(ctx: MutationCtx, form: Forms): Promise<void> {
  if (form.status !== "open" || form.kind === "approve") return;
  await ctx.db.patch(form._id, { status: "closed", clientSecret: undefined, updatedAt: Date.now() });
  if (form.intentId) await ctx.scheduler.runAfter(0, internal.cardForms.close, { formId: form._id });
}

export async function closeSessionForms(ctx: MutationCtx, companyId: Id<"companies">, sessionId: Id<"bookingSessions">): Promise<void> {
  const rows = await ctx.db
    .query("cardForms")
    .withIndex("by_company_session", (q) => q.eq("companyId", companyId).eq("sessionId", sessionId))
    .order("desc")
    .take(20);
  for (const row of rows) await closeForm(ctx, row);
}

export async function closeHoldForms(ctx: MutationCtx, holdId: Id<"paymentHolds">): Promise<void> {
  const rows = await ctx.db
    .query("cardForms")
    .withIndex("by_hold", (q) => q.eq("holdId", holdId))
    .order("desc")
    .take(20);
  for (const row of rows) await closeForm(ctx, row);
}

/** What the page needs to draw a form, and how it went. The secret only while it can still be finished. */
export function formView(form: Forms) {
  const config = stripeConfig();
  const ready = form.status === "open" && Boolean(form.intentId && form.clientSecret);
  return {
    id: form._id,
    kind: form.kind,
    status: form.status,
    preparing: form.status === "open" && !ready,
    problem: form.problem ?? null,
    clientSecret: ready ? form.clientSecret! : null,
    publishableKey: ready ? (config?.publishableKey ?? null) : null,
    accountId: ready ? form.accountId : null,
  };
}
