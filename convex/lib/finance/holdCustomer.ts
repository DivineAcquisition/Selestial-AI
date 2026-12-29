/**
 * What a customer sees and can do about the hold on their card, on their booking's page and on a private card link. An
 * amount that is held is never shown as paid, and nothing is said to have happened before the provider confirmed it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { customerFacingName } from "../booking/settings";
import { userError } from "../errors";
import { formByKey, formView, openApproveForm, openSaveForm } from "./cardForms";
import { holdDueAt, MAX_ATTEMPTS, RESERVED, type HoldState } from "./holdRules";
import { factsOf, holdForInvoice } from "./holds";
import { amountRequested } from "./invoiceState";
import { payToken, payUrl } from "./payLinks";
import { dollars } from "./money";

type Ctx = QueryCtx | MutationCtx;

/** What the customer can still do themselves. `card`: save another for later. `approve`: place the hold now, on this or another card. */
function canDo(hold: Doc<"paymentHolds">, now: number, job: Doc<"jobs"> | null): "card" | "approve" | null {
  // Square has no form on which the customer places a hold themselves: they give a card, with whatever their bank asks, and it is tried at once.
  if (hold.provider === "square") return hold.operationId || hold.visitStartsAt <= now || job?.status !== "scheduled" || hold.letGo || !(hold.state === "scheduled" || (hold.state === "action_required" && hold.attempts < MAX_ATTEMPTS)) ? null : "card";
  if (hold.operationId || hold.visitStartsAt <= now || job?.status !== "scheduled" || hold.letGo) return null;
  if (hold.state === "scheduled") return "card";
  if (hold.state !== "action_required" || hold.attempts >= MAX_ATTEMPTS) return null;
  return holdDueAt(hold.visitStartsAt, hold.leadHours, 0) <= now ? "approve" : "card";
}

/** The approval form the customer has open for the request that is under way, if that is what it waits for. */
async function openApproval(ctx: Ctx, hold: Doc<"paymentHolds">): Promise<Doc<"cardForms"> | null> {
  if (!hold.operationId) return null;
  const form = await ctx.db
    .query("cardForms")
    .withIndex("by_hold", (q) => q.eq("holdId", hold._id))
    .order("desc")
    .first();
  return form?.status === "open" && form.operationId === hold.operationId ? form : null;
}

export async function customerHold(ctx: Ctx, invoice: Doc<"invoices">) {
  const hold = await holdForInvoice(ctx, invoice);
  if (!hold) return null;
  const now = Date.now();
  const f = await factsOf(ctx, hold);
  const company = await customerFacingName(ctx, f.company);
  const day = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: f.company.timezone, weekday: "long", month: "long", day: "numeric" }).format(new Date(at));
  const held = dollars(hold.capturableCents ?? hold.authorizedCents ?? 0);
  const cap = dollars(f.capCents);
  const card = hold.methodLabel ?? "your card";
  const WORDS: Record<HoldState, { kind: "planned" | "held" | "attention" | "done" | "ended" | "checking"; title: string; body: string }> = {
    scheduled: { kind: "planned", title: "A card hold is planned", body: `Around ${day(hold.dueAt)}, ${company} places a temporary hold of up to ${cap} on ${card}. Nothing is charged then.` },
    authorizing: { kind: "checking", title: "Asking your bank", body: "Your bank is being asked for the temporary hold. This usually takes a few seconds." },
    action_required: { kind: "attention", title: "Your card needs attention", body: `${hold.refusal === "authentication" ? (hold.provider === "square" ? "Your bank wants to check it is you. Enter your card again, or use another one." : "Your bank wants you to approve the temporary hold yourself.") : "Your bank didn't approve the temporary hold."} Nothing was charged and your visit is still booked.` },
    authorized: { kind: "held", title: `${held} is held on ${card}`, body: `This is a temporary hold, not a payment. After your finished visit is reviewed, ${company} collects what you owe, up to that amount, and lets the rest go.` },
    expiring: { kind: "held", title: `${held} is held on ${card}`, body: `This is a temporary hold, not a payment. ${company} is still reviewing your visit. If it isn't collected in time, your bank lets it go.` },
    capture_pending: { kind: "checking", title: "Your payment is being confirmed", body: "The amount you owe is being collected from the hold. There's nothing more to pay now." },
    captured: { kind: "done", title: `${dollars(hold.capturedCents ?? 0)} was collected from ${card}`, body: "Anything held beyond that was let go." },
    release_pending: { kind: "checking", title: "The hold is being released", body: "Your bank is being told to let the hold go. No money was taken from it." },
    released: { kind: "ended", title: "The hold was released", body: "No money was taken from it. Your bank decides when it stops showing on your account." },
    expired: { kind: "ended", title: "The hold ended", body: "No money was taken from it. Your bank decides when it stops showing on your account." },
    failed: { kind: "attention", title: "There is no hold on your card", body: `${company} will arrange with you how the rest is paid. Nothing was charged.` },
    reconciliation_required: { kind: "checking", title: "Checking with your bank", body: "We're confirming what your bank answered. Please don't pay again: nothing is charged twice." },
    not_needed: { kind: "ended", title: "No hold is needed", body: "Nothing was held on your card." },
  };
  // Their own form to approve it is still open, here or after a reload: it is theirs to finish, not the bank's to answer yet.
  const open = await openApproval(ctx, hold);
  const action = open ? ("approve" as const) : canDo(hold, now, f.job);
  const token = !invoice.protection && amountRequested(invoice) > 0 ? await payToken(invoice) : null;
  return {
    id: hold._id,
    state: hold.state,
    ...(open ? { kind: "attention" as const, title: "Approve the temporary hold", body: `Finish it in the secure form. Nothing is charged, and your visit is still booked.` } : WORDS[hold.state]),
    heldCents: RESERVED.has(hold.state) ? (hold.capturableCents ?? 0) : 0,
    method: hold.methodLabel ?? null,
    words: f.authorization?.words ?? null,
    agreedAt: f.authorization?.grantedAt ?? null,
    action,
    /** A card the bank refused is replaced; a hold the bank asked them about is approved. The form takes either card. */
    actionLabel: open || (action === "approve" && hold.refusal === "authentication") ? "Approve the hold" : "Use another card",
    /** Nothing can be updated here any more, and what to do instead. */
    noAction: action || !["action_required", "failed"].includes(hold.state) ? null : `The card can't be changed here any more. ${token ? "You can pay with the link below, or contact" : "Please contact"} ${company}.`,
    canStop: f.authorization?.status === "active" && !["captured", "capture_pending"].includes(hold.state) && f.job?.status !== "cancelled",
    payUrl: token ? payUrl(token) : null,
    askedCents: token ? amountRequested(invoice) : 0,
  };
}

/** Opens the form that fits: approving the hold now, or saving another card for it. The same key opens the same form. */
export async function openHoldForm(ctx: MutationCtx, invoice: Doc<"invoices">, clientKey: string): Promise<Id<"cardForms">> {
  const repeat = await formByKey(ctx, invoice.companyId, clientKey);
  if (repeat) {
    if (repeat.customerId !== invoice.customerId) throw userError("Reload the page and try again.");
    return repeat._id;
  }
  const hold = await holdForInvoice(ctx, invoice);
  const authorization = hold ? await ctx.db.get(hold.authorizationId) : null;
  const job = hold ? await ctx.db.get(hold.jobId) : null;
  // Two tabs: the form that is already open is the one to finish.
  const open = hold ? await openApproval(ctx, hold) : null;
  if (open) return open._id;
  const action = hold ? canDo(hold, Date.now(), job) : null;
  if (!hold || !authorization?.hold || authorization.status !== "active" || !action) throw userError("There's nothing to change on this card right now. Reload the page to see where it stands.");
  return action === "approve" ? openApproveForm(ctx, hold, authorization, clientKey) : openSaveForm(ctx, { authorization, clientKey, holdId: hold._id });
}

export async function formOf(ctx: Ctx, invoice: Doc<"invoices">, formId: Id<"cardForms">) {
  const form = await ctx.db.get(formId);
  return form && form.companyId === invoice.companyId && form.customerId === invoice.customerId ? { form, view: formView(form) } : null;
}

