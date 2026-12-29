/**
 * Payment Protection's work with the provider, its sweep, and what staff can do with a hold (docs/finance/payment-protection.md).
 * What a hold does next is decided in lib/finance/holds.ts and nowhere else.
 *
 * Every request goes claim → ask → write the answer. The claim and the answer are transactions of their own, so losing this
 * worker at any point leaves a request that the next one finishes under the same key. No answer is ever guessed.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, companyQuery, type MemberAccess } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireFinance } from "./lib/finance/authority";
import { paymentSettled } from "./financeStripe";
import { REFUSAL_WORDS, refusalOf, RESERVED } from "./lib/finance/holdRules";
import { answered, factsOf, holdForInvoice, holdsAllowed, LEASE, letGo, letGoPayment, look, permittedActions, refused, stripped } from "./lib/finance/holds";
import { invoiceHold, readinessOf } from "./lib/finance/holdStaff";
import { dollars } from "./lib/finance/money";
import { queueProtectionMessage, addressFor } from "./lib/finance/outbox";
import { issueProtectLink, protectUrl, revokeProtectLinks } from "./lib/finance/protectLinks";
import { requestByLink } from "./lib/finance/savedCard";
import { captureHold, holdFacts, listHolds, placeHold, releaseHold, retrievePaymentIntent, type Answer, type HoldAnswer, type RawPaymentIntent } from "./lib/finance/stripe";
import { allow } from "./lib/rateLimit";
import { liveTaskByKey, openTask, setTaskState } from "./lib/taskState";
import { optionalText, text } from "./lib/text";
import { bookingSettingsOf } from "./lib/booking/settings";
import { greetingName } from "./lib/greeting";

const { ownerMutation, ownerQuery } = areaBuilders("finance");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Stripe replays an answer for the same request key for 24 hours. After that the hold is looked up. */
const REPLAY_WINDOW = 23 * HOUR;
/** Waits before asking again about an answer that was lost. */
const BACKOFF = [30_000, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE];

// ── One request ──────────────────────────────────────────────────────────────────────────────────────

const answerValidator = v.object({
  intentId: v.string(),
  status: v.union(v.literal("held"), v.literal("captured"), v.literal("released"), v.literal("needs_customer"), v.literal("declined"), v.literal("processing")),
  amountCents: v.number(),
  capturableCents: v.number(),
  receivedCents: v.number(),
  currency: v.string(),
  livemode: v.boolean(),
  captureBefore: v.optional(v.number()),
  methodLabel: v.optional(v.string()),
  feeCents: v.optional(v.number()),
  customerId: v.optional(v.string()),
  paymentMethodId: v.optional(v.string()),
  operationId: v.optional(v.string()),
  problem: v.optional(v.string()),
  declineCode: v.optional(v.string()),
});

const resultValidator = v.union(
  v.object({ kind: v.literal("answer"), answer: answerValidator }),
  /** `held`: refused, and the provider still holds the money. */
  v.object({ kind: v.literal("refused"), status: v.number(), code: v.union(v.string(), v.null()), message: v.string(), declineCode: v.optional(v.string()), adviceCode: v.optional(v.string()), held: v.optional(answerValidator) }),
  v.object({ kind: v.literal("lost") }),
  /** The provider has no record of it, long after it was asked. */
  v.object({ kind: v.literal("never") }),
  /** The customer has to approve it on their page. */
  v.object({ kind: v.literal("opened"), intentId: v.string(), clientSecret: v.string() }),
);
type Result = typeof resultValidator.type;

/**
 * Takes a turn at one request. Null when somebody else has it, or it is over. The first time, everything it was planned on is
 * read again: once the provider was asked, the same request is finished whatever changed, because the lost answer may be a yes.
 */
export const begin = internalMutation({
  args: { operationId: v.id("holdOperations"), lease: v.number() },
  handler: async (ctx, args): Promise<Claim | null> => {
    const operation = await ctx.db.get(args.operationId);
    if (!operation || operation.lease !== args.lease || !["pending", "unknown"].includes(operation.status)) return null;
    const hold = await ctx.db.get(operation.holdId);
    if (!hold || hold.operationId !== operation._id) return null;
    const now = Date.now();
    const authorization = await ctx.db.get(hold.authorizationId);
    if (operation.tries === 0 && operation.kind === "authorize") {
      const f = await factsOf(ctx, hold);
      const amount = Math.min(f.owedCents, f.capCents);
      if (f.authorization?.status !== "active" || f.job?.status !== "scheduled" || f.job.startsAt !== hold.visitStartsAt || f.job.startsAt <= now || amount !== operation.amountCents || hold.letGo || !holdsAllowed(hold.livemode)) {
        // Nothing was asked, so it wasn't a try. The hold is looked at again as things are now.
        await ctx.db.patch(operation._id, { status: "refused", problem: "What it was for changed before the bank was asked.", updatedAt: now });
        await ctx.db.patch(hold._id, { attempts: Math.max(0, hold.attempts - 1), state: "scheduled", operationId: undefined, ...(hold.attempts <= 1 ? { firstTryAt: undefined, lastTryAt: undefined } : {}), dueAt: Math.max(now, hold.dueAt), updatedAt: now });
        const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
        if (invoice?.protection) await ctx.db.patch(invoice._id, { protection: { holdId: hold._id, stage: "scheduled" } });
        await look(ctx, hold._id);
        return null;
      }
    }
    await ctx.db.patch(operation._id, { tries: operation.tries + 1, leaseUntil: now + LEASE, updatedAt: now });
    const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
    const company = (await ctx.db.get(hold.companyId))!;
    return {
      kind: operation.kind,
      first: operation.tries === 0,
      late: now - operation.createdAt > REPLAY_WINDOW,
      accountId: operation.accountId,
      requestKey: operation.requestKey,
      amountCents: operation.amountCents,
      intentId: operation.intentId ?? null,
      onSession: operation.onSession === true,
      customerId: authorization?.stripe.customerId ?? null,
      paymentMethodId: authorization?.stripe.paymentMethodId ?? null,
      description: `Hold for ${invoice?.number ?? "a visit"} · ${company.name}`.slice(0, 200),
      tags: { operationId: operation._id as string, holdId: hold._id as string, companyId: hold.companyId as string, invoiceId: (hold.invoiceId ?? "") as string },
    };
  },
});

type Claim = {
  kind: Doc<"holdOperations">["kind"];
  /** Nobody asked the provider yet. */
  first: boolean;
  /** Asked so long ago that the provider no longer replays its first answer. */
  late: boolean;
  accountId: string;
  requestKey: string;
  amountCents: number;
  intentId: string | null;
  onSession: boolean;
  customerId: string | null;
  paymentMethodId: string | null;
  description: string;
  tags: { operationId: string; holdId: string; companyId: string; invoiceId: string };
};

const toResult = (answer: Answer<RawPaymentIntent>): Result =>
  answer.kind === "ok"
    ? { kind: "answer", answer: holdFacts(answer.data) }
    : answer.kind === "unavailable"
      ? { kind: "lost" }
      : { kind: "refused", status: answer.status, code: answer.code, message: answer.message, ...(answer.declineCode ? { declineCode: answer.declineCode } : {}), ...(answer.adviceCode ? { adviceCode: answer.adviceCode } : {}) };

async function askToPlace(claim: Claim): Promise<Result> {
  if (!claim.customerId || (!claim.onSession && !claim.paymentMethodId)) return { kind: "refused", status: 400, code: "resource_missing", message: REFUSAL_WORDS.no_card };
  // Asked before: it is looked for first, because the answer that was lost may be a hold.
  if (!claim.first) {
    const list = await listHolds(claim.accountId, claim.customerId);
    if (list.kind === "unavailable") return { kind: "lost" };
    const made = list.kind === "ok" ? list.data.data.find((pi) => pi.metadata?.selestial_hold_operation === claim.tags.operationId) : undefined;
    if (made && claim.onSession && made.status !== "requires_capture" && made.status !== "succeeded") {
      // The customer's time to approve it is over. It is ended at Stripe first, so it can't be approved after this is written.
      const ended = toResult(await releaseHold({ accountId: claim.accountId, intentId: made.id, requestKey: `${claim.requestKey}-tidy` }));
      if (ended.kind !== "answer" || ended.answer.status !== "released") return { kind: "lost" };
      return { kind: "refused", status: 402, code: "authentication_required", message: "The hold wasn't approved in time." };
    }
    if (made) return { kind: "answer", answer: holdFacts(made) };
    if (claim.late) return { kind: "never" };
  }
  const answer = await placeHold({ accountId: claim.accountId, requestKey: claim.requestKey, amountCents: claim.amountCents, customerId: claim.customerId, ...(claim.onSession ? {} : { paymentMethodId: claim.paymentMethodId! }), description: claim.description, tags: claim.tags, onSession: claim.onSession });
  if (claim.onSession && answer.kind === "ok" && answer.data.client_secret && ["requires_payment_method", "requires_confirmation", "requires_action"].includes(answer.data.status)) return { kind: "opened", intentId: answer.data.id, clientSecret: answer.data.client_secret };
  const result = toResult(answer);
  // A payment the bank refused stays open at Stripe with nothing reserved. It is closed, so nothing can ever finish it.
  const left = answer.kind === "refused" ? answer.intentId : result.kind === "answer" && ["declined", "needs_customer"].includes(result.answer.status) ? result.answer.intentId : undefined;
  if (left) await releaseHold({ accountId: claim.accountId, intentId: left, requestKey: `${claim.requestKey}-tidy` });
  return result;
}

/** Collects or releases. Asked again, or refused, the hold is read first: it can only ever be collected once. */
async function askToFinish(claim: Claim): Promise<Result> {
  const intentId = claim.intentId;
  if (!intentId) return { kind: "never" };
  const read = async () => toResult(await retrievePaymentIntent(claim.accountId, intentId));
  if (!claim.first) {
    const now = await read();
    if (now.kind !== "answer" || now.answer.status !== "held") return now;
  }
  const result = toResult(claim.kind === "capture" ? await captureHold({ accountId: claim.accountId, intentId, amountCents: claim.amountCents, requestKey: claim.requestKey }) : await releaseHold({ accountId: claim.accountId, intentId, requestKey: claim.requestKey }));
  if (result.kind !== "refused") return result;
  const now = await read();
  if (now.kind === "lost") return now;
  if (now.kind === "answer" && now.answer.status !== "held") return now;
  return now.kind === "answer" ? { ...result, held: now.answer } : result;
}

/** Asks the provider for one request and writes what it said. */
export const work = internalAction({
  args: { operationId: v.id("holdOperations"), lease: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const claim: Claim | null = await ctx.runMutation(internal.paymentHolds.begin, args);
    if (!claim) return;
    const result = claim.kind === "authorize" ? await askToPlace(claim) : await askToFinish(claim);
    await ctx.runMutation(internal.paymentHolds.finish, { ...args, result });
  },
});

/** Writes one answer. A worker that lost its turn can only report what the provider really did, never that it doesn't know. */
export const finish = internalMutation({
  args: { operationId: v.id("holdOperations"), lease: v.number(), result: resultValidator },
  handler: async (ctx, { operationId, lease, result }) => {
    const operation = await ctx.db.get(operationId);
    const hold = operation ? await ctx.db.get(operation.holdId) : null;
    if (!operation || !hold || !["pending", "unknown"].includes(operation.status) || hold.operationId !== operationId) return;
    if (operation.lease !== lease && result.kind !== "answer") return;
    const now = Date.now();
    switch (result.kind) {
      case "answer":
        if (operation.kind !== "authorize" && result.answer.status === "held") return void (await notKnown(ctx, hold, operation));
        await answered(ctx, hold, operation, result.answer, paymentSettled);
        return;
      case "opened":
        await ctx.db.patch(operationId, { intentId: result.intentId, leaseUntil: now + 30 * MINUTE, updatedAt: now });
        await ctx.db.patch(hold._id, { nextActionAt: now + 31 * MINUTE });
        await ctx.scheduler.runAt(now + 31 * MINUTE, internal.paymentHolds.lookAt, { holdId: hold._id });
        for (const form of await ctx.db.query("cardForms").withIndex("by_hold", (q) => q.eq("holdId", hold._id)).order("desc").take(5)) if (form.operationId === operationId && form.status === "open") await ctx.db.patch(form._id, { intentId: result.intentId, clientSecret: result.clientSecret, updatedAt: now });
        return;
      case "lost":
        return void (await notKnown(ctx, hold, operation));
      case "never": {
        await ctx.db.patch(operationId, { status: "refused", problem: "The provider has no record of it.", updatedAt: now });
        if (operation.kind === "authorize") return refused(ctx, (await stripped(ctx, hold))!, await factsOf(ctx, hold), "temporary", "The bank's answer was lost and the provider has no record of the hold, so nothing is held.");
        await letGoPayment(ctx, hold, "The provider has no record of this.");
        await ctx.db.patch(hold._id, { operationId: undefined });
        await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId: hold._id });
        return;
      }
      case "refused": {
        await ctx.db.patch(operationId, { status: "refused", problem: result.message, updatedAt: now });
        const f = await factsOf(ctx, hold);
        if (operation.kind === "authorize") {
          const refusal = refusalOf(result);
          await closeForms(ctx, hold._id, result.message);
          return refused(ctx, (await stripped(ctx, hold))!, f, refusal, REFUSAL_WORDS[refusal]);
        }
        // Still held, and the provider won't collect or release it. A person looks before anything is asked again.
        await letGoPayment(ctx, hold, `The provider refused: ${result.message}`.slice(0, 300));
        const block = operation.kind === "capture" ? { reason: "collect_refused" as const, at: now } : hold.block;
        const facts = result.held;
        await ctx.db.patch(hold._id, { operationId: undefined, block, ...(facts ? { capturableCents: facts.capturableCents, captureBefore: facts.captureBefore, checkedAt: now } : {}), state: "expiring", nextActionAt: now + HOUR, updatedAt: now });
        await ctx.scheduler.runAt(now + HOUR, internal.paymentHolds.lookAt, { holdId: hold._id });
        const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
        if (invoice?.status === "open") await ctx.db.patch(invoice._id, { protection: { holdId: hold._id, stage: "held" } });
        await recordEvent(ctx, { companyId: hold.companyId, type: `payment_hold.${operation.kind}_refused`, actor: { kind: "system" }, subject: { table: "paymentHolds", id: hold._id }, data: { jobId: hold.jobId, revision: hold.revision, reason: result.message.slice(0, 200) } });
        await urgent(ctx, hold, `${dollars(hold.capturableCents ?? 0)} is still held: Stripe wouldn't ${operation.kind === "capture" ? "collect" : "release"} it`, `Stripe said: ${result.message} Open the payment in Stripe and compare it with this invoice. Then try again from the invoice, or finish it in Stripe: Selestial reads the result.`);
        return;
      }
    }
  },
});

/** The answer was lost. Everything about this money waits, and the same request is taken up again under its own key. */
async function notKnown(ctx: MutationCtx, hold: Doc<"paymentHolds">, operation: Doc<"holdOperations">): Promise<void> {
  const now = Date.now();
  const wait = BACKOFF[Math.min(operation.tries, BACKOFF.length) - 1] ?? BACKOFF[0]!;
  const lease = operation.lease + 1;
  await ctx.db.patch(operation._id, { status: "unknown", lease, leaseUntil: now + wait + LEASE, problem: "The answer was lost.", updatedAt: now });
  await ctx.db.patch(hold._id, { state: "reconciliation_required", nextActionAt: now + wait + LEASE + MINUTE, updatedAt: now });
  const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
  if (invoice?.status === "open") await ctx.db.patch(invoice._id, { protection: { holdId: hold._id, stage: "settling" } });
  if (hold.state !== "reconciliation_required") await recordEvent(ctx, { companyId: hold.companyId, type: "payment_hold.reconciliation_required", actor: { kind: "system" }, subject: { table: "paymentHolds", id: hold._id }, data: { jobId: hold.jobId, revision: hold.revision, from: hold.state, reasonCategory: "answer_lost", permitted: "check" } });
  await ctx.scheduler.runAfter(wait, internal.paymentHolds.work, { operationId: operation._id, lease });
  if (operation.tries >= 4) await urgent(ctx, hold, "A card hold's answer from Stripe is still missing", `Selestial asked Stripe to ${operation.kind === "authorize" ? "place" : operation.kind === "capture" ? "collect" : "release"} a hold and hasn't had a clear answer. It keeps asking about that same request and starts nothing new. Look at the payment in Stripe before taking this money any other way.`);
}

async function urgent(ctx: MutationCtx, hold: Doc<"paymentHolds">, title: string, nextAction: string): Promise<void> {
  const key = `hold:${hold._id}`;
  const task = await liveTaskByKey(ctx, hold.companyId, key);
  if (task) return void (await ctx.db.patch(task._id, { title: title.slice(0, 200), nextAction: nextAction.slice(0, 500) }));
  await openTask(ctx, { companyId: hold.companyId, agent: "customer-care", title: title.slice(0, 200), nextAction: nextAction.slice(0, 500), dueAt: Date.now() + HOUR, completionCondition: "The hold's state at the provider is known, and this invoice agrees with it.", about: { table: "jobs", id: hold.jobId }, key, actor: { kind: "system" } });
}

export async function closeForms(ctx: MutationCtx, holdId: Id<"paymentHolds">, problem: string): Promise<void> {
  const forms = await ctx.db
    .query("cardForms")
    .withIndex("by_hold", (q) => q.eq("holdId", holdId))
    .order("desc")
    .take(10);
  for (const form of forms) if (form.status === "open") await ctx.db.patch(form._id, { status: "failed", clientSecret: undefined, problem: problem.slice(0, 200), updatedAt: Date.now() });
}

// ── Reading a hold back ──────────────────────────────────────────────────────────────────────────────

export const holdRow = internalQuery({
  args: { holdId: v.id("paymentHolds") },
  handler: async (ctx, args) => {
    const hold = await ctx.db.get(args.holdId);
    const operation = hold?.operationId ? await ctx.db.get(hold.operationId) : null;
    return hold ? { hold, operation } : null;
  },
});

/** Reads one hold from the provider: after its notice, at its deadline, when a person asks, or when an answer didn't fit. */
export const check = internalAction({
  args: { holdId: v.id("paymentHolds") },
  handler: async (ctx, args): Promise<void> => {
    const found: { hold: Doc<"paymentHolds">; operation: Doc<"holdOperations"> | null } | null = await ctx.runQuery(internal.paymentHolds.holdRow, args);
    if (!found) return;
    const { hold, operation } = found;
    const intentId = hold.intentId ?? operation?.intentId;
    if (!intentId) return void (await ctx.runMutation(internal.paymentHolds.lookAt, { holdId: hold._id }));
    const answer = await retrievePaymentIntent(hold.accountId, intentId);
    if (answer.kind === "ok") await ctx.runMutation(internal.paymentHolds.checked, { holdId: hold._id, answer: holdFacts(answer.data) });
    else await ctx.runMutation(internal.paymentHolds.unread, { holdId: hold._id, gone: answer.kind === "refused", message: answer.message });
  },
});

export const checked = internalMutation({
  args: { holdId: v.id("paymentHolds"), answer: answerValidator },
  handler: async (ctx, args) => {
    const hold = await ctx.db.get(args.holdId);
    if (!hold) return;
    const operation = hold.operationId ? await ctx.db.get(hold.operationId) : null;
    const answer = args.answer as HoldAnswer;
    // A hold of an earlier plan for this visit: only its own provider payment can say anything about it.
    if (hold.intentId ? hold.intentId !== answer.intentId : operation?.intentId !== answer.intentId) return;
    if (hold.state === "captured") return void (await ctx.db.patch(hold._id, { checkedAt: Date.now() }));
    if (operation && (operation.status === "pending" || operation.status === "unknown")) {
      // The request in flight is finished by what it wanted, or by an ending. "Still held" and "still open" say nothing new about it.
      const wanted = operation.kind === "authorize" ? ["held", "captured", "released"] : operation.kind === "capture" ? ["captured", "released"] : ["released", "captured"];
      if (operation.onSession && answer.status === "declined") return void (await noteForm(ctx, hold._id, answer.problem ?? "The card was declined."));
      if (!wanted.includes(answer.status)) return;
      return answered(ctx, hold, operation, answer, paymentSettled);
    }
    if (["released", "expired", "not_needed", "failed", "scheduled", "action_required"].includes(hold.state) && answer.status === "released") return;
    await answered(ctx, hold, null, answer, paymentSettled);
  },
});

/** Said on the form the customer still has open, so they can try another card on it. */
async function noteForm(ctx: MutationCtx, holdId: Id<"paymentHolds">, problem: string): Promise<void> {
  const form = await ctx.db
    .query("cardForms")
    .withIndex("by_hold", (q) => q.eq("holdId", holdId))
    .order("desc")
    .first();
  if (form?.status === "open") await ctx.db.patch(form._id, { problem: problem.slice(0, 200), updatedAt: Date.now() });
}

/** The provider couldn't be read. Nothing is concluded from it, except to a person when it won't answer about this at all. */
export const unread = internalMutation({
  args: { holdId: v.id("paymentHolds"), gone: v.boolean(), message: v.string() },
  handler: async (ctx, args) => {
    const hold = await ctx.db.get(args.holdId);
    if (!hold || hold.state === "captured") return;
    if (args.gone && (RESERVED.has(hold.state) || hold.state === "reconciliation_required")) await urgent(ctx, hold, "A card hold can't be read from Stripe", `Stripe won't show this hold: ${args.message} The company's Stripe account may have been disconnected. Open the payment in Stripe, then collect or release it there.`);
  },
});

// ── The clock ────────────────────────────────────────────────────────────────────────────────────────

/** Looks at one hold. `revision`: planned for that one, and does nothing when the visit has moved since. */
export const lookAt = internalMutation({
  args: { holdId: v.id("paymentHolds"), revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const hold = await ctx.db.get(args.holdId);
    if (!hold || (args.revision !== undefined && hold.revision !== args.revision)) return null;
    // An old alarm for a time that has since moved on. The new one is set.
    if (args.revision !== undefined && hold.nextActionAt !== undefined && hold.nextActionAt > Date.now() + 1000) return null;
    return (await look(ctx, args.holdId))?.state ?? null;
  },
});

export const SWEEP_PAGE = 100;

/**
 * Every ten minutes: every hold whose time passed and whose own alarm was lost, whichever company it belongs to, to the last
 * one. The first page's time is kept for all of them, so holds that move on meanwhile are neither skipped nor seen twice.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()), before: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const before = args.before ?? Date.now() - MINUTE;
    const page = await ctx.db
      .query("paymentHolds")
      .withIndex("by_next", (q) => q.gt("nextActionAt", 0).lte("nextActionAt", before))
      .paginate({ numItems: SWEEP_PAGE, cursor: args.cursor ?? null });
    for (const hold of page.page) await ctx.scheduler.runAfter(0, internal.paymentHolds.lookAt, { holdId: hold._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.paymentHolds.sweep, { cursor: page.continueCursor, before });
    return page.page.length;
  },
});

// ── Staff ────────────────────────────────────────────────────────────────────────────────────────────

/** The payment badge for one visit, for anyone in the company who can see the visit. */
export const forJob = companyQuery({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => readinessOf(ctx, await owned(ctx, args.jobId)),
});

/** Everything about an invoice's hold, for the Owner. */
export const forInvoice = ownerQuery({
  args: { invoiceId: v.id("invoices") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    return invoiceHold(ctx, await owned(ctx, args.invoiceId));
  },
});

async function mine(ctx: MutationCtx & MemberAccess, holdId: Id<"paymentHolds">) {
  const hold = await owned(ctx, holdId);
  return { hold, can: hold.operationId ? ["check"] : (permittedActions(hold) as string[]) };
}
const refuseUnless = (can: string[], action: string) => {
  if (!can.includes(action)) throw userError("This hold changed since you opened it. Look at it again.");
};

/** Lets the hold go. The balance is then asked for by the invoice's pay link, or left for the Owner to arrange. */
export const release = ownerMutation({
  fullPlan: true,
  args: { holdId: v.id("paymentHolds"), reason: v.string(), askByLink: v.boolean() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const { hold, can } = await mine(ctx, args.holdId);
    refuseUnless(can, "release");
    await letGo(ctx, hold, { reason: text(args.reason, "The reason", 300), thenAsk: args.askByLink, by: byMember(ctx) });
    return { state: (await ctx.db.get(hold._id))!.state };
  },
});

/** No hold, or it ended: the invoice's own pay link asks for the balance instead. Nothing is held or charged after this. */
export const askByLink = ownerMutation({
  fullPlan: true,
  args: { holdId: v.id("paymentHolds") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const { hold, can } = await mine(ctx, args.holdId);
    refuseUnless(can, "ask_by_link");
    const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
    if (!invoice || invoice.status !== "open") throw userError("There is no open invoice to ask with.");
    if (hold.state === "action_required") await letGo(ctx, hold, { reason: "The balance is asked for by pay link instead.", thenAsk: true, by: byMember(ctx) });
    else await requestByLink(ctx, invoice, "The balance is asked for by pay link instead of a hold.");
    return { ok: true };
  },
});

/** Reads the hold from the provider now. It moves no money. */
export const checkNow = ownerMutation({
  fullPlan: true,
  args: { holdId: v.id("paymentHolds") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const hold = await owned(ctx, args.holdId);
    if (!(await allow(ctx, `hold-check:${hold._id}`, 10, 10 * MINUTE))) return { ok: false };
    await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId: hold._id });
    return { ok: true };
  },
});

/** Somebody with the authority says the visit goes ahead without protection. It is written down, and moves no money. */
export const goAhead = ownerMutation({
  fullPlan: true,
  args: { holdId: v.id("paymentHolds"), reason: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const { hold, can } = await mine(ctx, args.holdId);
    refuseUnless(can, "go_ahead");
    const reason = text(args.reason, "The reason", 300);
    if (reason.length < 5) throw userError("Say why the visit goes ahead, in a few words.");
    const f = await factsOf(ctx, hold);
    const risk = `${dollars(f.owedCents)} is owed and not held.`;
    await ctx.db.patch(hold._id, { goAhead: { at: Date.now(), by: ctx.member._id, reason, risk }, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "payment_hold.gone_ahead", actor: byMember(ctx), subject: { table: "paymentHolds", id: hold._id }, data: { jobId: hold.jobId, revision: hold.revision, reason, risk } });
    const task = await liveTaskByKey(ctx, ctx.companyId, `hold:${hold._id}`);
    if (task) await setTaskState(ctx, task, "done", { outcome: `The visit goes ahead: ${reason}`.slice(0, 300), closedAt: Date.now() }, byMember(ctx));
    return { ok: true };
  },
});

/**
 * A private page where this customer agrees to a hold for a visit the office booked, or changes the card of one that didn't go
 * through. Staff send it; only the customer can agree on it. Earlier links for the same invoice stop working.
 */
export const sendLink = ownerMutation({
  fullPlan: true,
  args: { invoiceId: v.id("invoices"), send: v.boolean(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "send");
    const invoice = await owned(ctx, args.invoiceId);
    const job = invoice.jobId ? await ctx.db.get(invoice.jobId) : null;
    if (invoice.status !== "open" || !job || job.status !== "scheduled" || job.startsAt <= Date.now()) throw userError("A card can be set up for an open invoice with a visit still to come.");
    if ((invoice.coveredJobIds?.length ?? 0) > 1) throw userError("This invoice bills more than one visit, so it keeps the payment terms it has.");
    if (!(await allow(ctx, `protect-link:${invoice._id}`, 10, HOUR))) throw userError("A few links were made for this just now. Wait a while and try again.");
    await revokeProtectLinks(ctx, invoice);
    const token = await issueProtectLink(ctx, invoice, job.endsAt, ctx.member._id);
    if (!token) throw userError("Private links aren't set up on this workspace yet.");
    const hold = await holdForInvoice(ctx, invoice);
    if (hold) await recordEvent(ctx, { companyId: ctx.companyId, type: "payment_hold.link_sent", actor: byMember(ctx), subject: { table: "paymentHolds", id: hold._id }, data: { jobId: hold.jobId, revision: hold.revision } });
    let sent: { ok: boolean; why: string | null } = { ok: false, why: null };
    if (args.send) {
      const customer = (await ctx.db.get(invoice.customerId))!;
      const settings = await bookingSettingsOf(ctx, ctx.company);
      const company = settings.profile.displayName.trim() || ctx.company.name;
      const day = new Intl.DateTimeFormat("en-US", { timeZone: ctx.company.timezone, weekday: "long", month: "long", day: "numeric" }).format(new Date(job.startsAt));
      const channel = addressFor(customer, "email") ? ("email" as const) : ("sms" as const);
      const note = optionalText(args.note, "Your note", 300);
      const message = await queueProtectionMessage(ctx, {
        company: ctx.company,
        invoice,
        customer,
        channel,
        ...(channel === "email" ? { subject: `Your card for your ${day} cleaning with ${company}` } : {}),
        body: channel === "email" ? [`Hi ${greetingName(customer.name)},`, "", `${company} asks you to set up a card for your cleaning on ${day}. You read the terms and decide on the page, and nothing is charged there.`, ...(note ? ["", note] : []), "", "{protect}"].join("\n") : `${company}: set up your card for your ${day} cleaning. Nothing is charged there. {protect}`,
        replyTo: settings.profile.email ?? null,
        dedupeKey: `protect-link:${invoice._id}:${token.split(".")[0]}`,
        actor: byMember(ctx),
      });
      sent = { ok: message.status !== "not_sent", why: message.problem ?? null };
    }
    return { url: protectUrl(token), sent };
  },
});
