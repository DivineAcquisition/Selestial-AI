/**
 * Payment Protection: reserving what is left on a customer's card before a visit and collecting it after the finished visit is
 * reviewed (docs/finance/payment-protection.md has the states and the reasons).
 *
 * `look` is the only place that decides what a hold does next. Everything that could change the answer asks it: the booking
 * being made, the visit moving, being cancelled or finished, money recorded another way, the customer taking their permission
 * back, the provider's notice, and the sweep. It reads the invoice, the visit, the permission and the company's switches again,
 * so an old reason to look can never act on old facts.
 *
 * One request to the provider at a time. It is written down here before the provider is asked (convex/paymentHolds.ts), and
 * while its answer isn't known nothing else is started for the same money.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { capabilityOn } from "../booking/capabilities";
import { bookingSettingsOf } from "../booking/settings";
import { recordEvent, type Actor } from "../events";
import { assertChange } from "../statuses";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { queueHoldNotice, type HoldNotice } from "./holdNotices";
import { BLOCK_WORDS, CAPTURE_MARGIN, ENDED, EXPIRY_WARNING, HOLD_CHANGES, holdDueAt, MAX_ATTEMPTS, neededUntil, nextTryAt, REFUSAL_WORDS, RESERVED, REVIEW_TIME, stageOf, type Block, type HoldState, type Refusal } from "./holdRules";
import { recompute } from "./ledger";
import { dollars } from "./money";
import { invoiceForVisit } from "./planBilling";
import { MIN_CENTS } from "./provider";
import { requestByLink, whyNotYet } from "./savedCard";
import { automaticChargesAllowed, holdsAllowed } from "./switches";
import { stripeConfig, type HoldAnswer } from "./stripe";
import { currentStripeAccount } from "./stripeState";
import { cardOf, PROVIDER_NAME, stillReached, withCard, type HoldAccount, type HoldProvider } from "./holdAccount";
import { SQUARE_CARD_SCOPES } from "./square";
import { readySquareConnection } from "./squareState";
import { followVisit } from "../recurring/benefits";
import { controlOn } from "../recurring/controls";
import { markJob } from "../recurring/project";

/** What follows a payment that arrived: the booking, other open payments, tasks (financeStripe.paymentSettled). Given, so this file never loads function modules. */
export type Settle = (ctx: MutationCtx, before: Doc<"payments">, status: "succeeded") => Promise<void>;

type Ctx = QueryCtx | MutationCtx;
type Hold = Doc<"paymentHolds">;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SYSTEM: Actor = { kind: "system" };
/** How long one worker has to answer before another may take its place. */
export const LEASE = 2 * MINUTE;
/** A customer approving a hold themselves has this long. */
const APPROVE_TIME = 30 * MINUTE;

// ── Switches ─────────────────────────────────────────────────────────────────────────────────────────

export { holdsAllowed };

export type HoldsReady = { ready: true; account: HoldAccount } | { ready: false; code: "off" | "reconnect" | "not_connected" | "live_off" | "suspended"; why: string };

/** Whether this company can place new holds now, and in plain words why not. Its own switch is asked apart from this. */
export async function holdsReady(ctx: Ctx, company: Doc<"companies">, provider: HoldProvider): Promise<HoldsReady> {
  const found = provider === "square" ? await squareAccount(ctx, company._id) : await stripeAccount(ctx, company._id);
  if (!found) return { ready: false, code: "not_connected", why: `Finish connecting ${PROVIDER_NAME[provider]} in Revenue first. Until then customers pay the way they do now.` };
  const { account, scopes } = found;
  if (!holdsAllowed(account.livemode)) return account.livemode && holdsAllowed(false) ? { ready: false, code: "live_off", why: "Payment Protection isn't switched on for live accounts yet." } : { ready: false, code: "off", why: "Payment Protection isn't available on this workspace yet." };
  if (scopes && !SQUARE_CARD_SCOPES.every((scope) => scopes.includes(scope))) return { ready: false, code: "reconnect", why: "Connect Square again in Revenue to use card holds. Square asks you once more, because keeping a customer's card needs a permission your connection doesn't have yet. Your payment links keep working as they are." };
  if (company.suspendedAt) return { ready: false, code: "suspended", why: "This workspace is suspended, so no new hold is placed." };
  return { ready: true, account };
}

async function stripeAccount(ctx: Ctx, companyId: Id<"companies">): Promise<{ account: HoldAccount; scopes?: string[] } | null> {
  const config = stripeConfig();
  const account = await currentStripeAccount(ctx, companyId);
  if (!config?.publishableKey || !account?.accountId || account.status !== "active" || account.livemode !== config.livemode) return null;
  return { account: { provider: "stripe", accountId: account.accountId, livemode: account.livemode } };
}

async function squareAccount(ctx: Ctx, companyId: Id<"companies">): Promise<{ account: HoldAccount; scopes?: string[] } | null> {
  const row = await readySquareConnection(ctx, companyId);
  return row ? { account: { provider: "square", accountId: row.merchantId, livemode: row.environment === "production", square: { connectionId: row._id, locationId: row.location!.id } }, scopes: row.scopes } : null;
}

// ── Finding one ──────────────────────────────────────────────────────────────────────────────────────

/** The hold for an invoice: the one that still does something, else the latest. */
export async function holdForInvoice(ctx: Ctx, invoice: Pick<Doc<"invoices">, "_id" | "companyId">): Promise<Hold | null> {
  const rows = await ctx.db
    .query("paymentHolds")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
    .take(20);
  return rows.find((row) => !ENDED.has(row.state)) ?? rows.at(-1) ?? null;
}

export async function holdForJob(ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId">): Promise<Hold | null> {
  const rows = await ctx.db
    .query("paymentHolds")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(5);
  return rows.at(-1) ?? null;
}

// ── What is true now ─────────────────────────────────────────────────────────────────────────────────

type Facts = {
  now: number;
  company: Doc<"companies">;
  job: Doc<"jobs"> | null;
  invoice: Doc<"invoices"> | null;
  authorization: Doc<"paymentAuthorizations"> | null;
  /** Still to pay, other payments on their way left out; and those payments. */
  owedCents: number;
  processingCents: number;
  /** The most the customer agreed to. */
  capCents: number;
};

export async function factsOf(ctx: Ctx, hold: Hold): Promise<Facts> {
  const [company, job, invoice, authorization] = await Promise.all([ctx.db.get(hold.companyId), ctx.db.get(hold.jobId), hold.invoiceId ? ctx.db.get(hold.invoiceId) : null, ctx.db.get(hold.authorizationId)]);
  const processingCents = invoice?.totals.processingCents ?? 0;
  // A plan's visit has no invoice until its hold is due: its own price says something will be owed.
  const owedCents = invoice ? (invoice.status === "open" ? Math.max(0, invoice.totals.balanceCents - processingCents) : 0) : hold.invoiceId ? 0 : (job?.priceCents ?? 0);
  const capCents = authorization ? (invoice?.bookingSessionId ? (authorization.firstMaxCents ?? authorization.maxCents) : authorization.maxCents) : 0;
  return { now: Date.now(), company: company!, job, invoice, authorization, owedCents, processingCents, capCents };
}

/** Why nothing should be held for this work any more, or null. */
function overWhy(hold: Hold, f: Facts): string | null {
  if (hold.letGo) return hold.letGo.reason;
  if (!f.job || f.job.status === "cancelled") return "The visit was cancelled.";
  if (f.authorization?.status !== "active" || !f.authorization.hold) return "The customer took their permission back.";
  if (hold.invoiceId && (!f.invoice || f.invoice.status === "void")) return "The invoice was closed.";
  if (f.owedCents <= 0 && f.processingCents === 0) return "Nothing is owed any more.";
  return null;
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────

/** Puts a hold in a state. The one writer of `state`, of the invoice's marker and of the event other parts of Selestial read. */
async function move(ctx: MutationCtx, hold: Hold, to: HoldState, patch: Partial<Hold> = {}, why: { actor?: Actor; reason?: string } = {}): Promise<Hold> {
  if (hold.state !== to) assertChange(HOLD_CHANGES, hold.state, to, "hold");
  const now = Date.now();
  await ctx.db.patch(hold._id, { nextActionAt: undefined, ...patch, state: to, updatedAt: now });
  const next = (await ctx.db.get(hold._id))!;
  await mark(ctx, next);
  if (hold.state !== to || hold.revision !== next.revision) {
    await recordEvent(ctx, {
      companyId: hold.companyId,
      type: `payment_hold.${to}`,
      actor: why.actor ?? SYSTEM,
      subject: { table: "paymentHolds", id: hold._id },
      data: {
        jobId: hold.jobId,
        ...(next.invoiceId ? { invoiceId: next.invoiceId } : {}),
        revision: next.revision,
        from: hold.state,
        ...(next.capturedCents !== undefined ? { amountCents: next.capturedCents } : next.authorizedCents !== undefined ? { amountCents: next.authorizedCents } : {}),
        ...(next.refusal && to !== "authorized" ? { reasonCategory: next.refusal } : next.block ? { reasonCategory: next.block.reason } : {}),
        ...(why.reason ? { reason: why.reason.slice(0, 300) } : {}),
        ...(next.captureBefore !== undefined && RESERVED.has(to) ? { deadline: next.captureBefore } : ["scheduled", "action_required"].includes(to) ? { deadline: next.visitStartsAt } : {}),
        permitted: permittedActions(next).join(","),
      },
    });
  }
  if (next.nextActionAt !== undefined) await ctx.scheduler.runAt(Math.max(now, next.nextActionAt), internal.paymentHolds.lookAt, { holdId: hold._id, revision: next.revision });
  return next;
}

/** Changes what is known about a hold without moving it, and says when to look again. */
async function note(ctx: MutationCtx, hold: Hold, patch: Partial<Hold>): Promise<Hold> {
  await ctx.db.patch(hold._id, { ...patch, updatedAt: Date.now() });
  const next = (await ctx.db.get(hold._id))!;
  if (patch.nextActionAt !== undefined && patch.nextActionAt !== hold.nextActionAt) await ctx.scheduler.runAt(Math.max(Date.now(), patch.nextActionAt), internal.paymentHolds.lookAt, { holdId: hold._id, revision: next.revision });
  return next;
}

async function mark(ctx: MutationCtx, hold: Hold): Promise<void> {
  const invoice = hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
  if (!invoice) return;
  const stage = invoice.status === "open" ? stageOf(hold.state) : undefined;
  if (invoice.protection?.stage === stage && (!stage || invoice.protection?.holdId === hold._id)) return;
  await ctx.db.patch(invoice._id, { protection: stage ? { holdId: hold._id, stage } : undefined, updatedAt: Date.now() });
}

/** What a person with the authority may do with it now. The screens and the agents read this one list. */
export function permittedActions(hold: Pick<Hold, "state" | "operationId">): ("collect" | "release" | "check" | "send_link" | "ask_by_link" | "go_ahead")[] {
  switch (hold.state) {
    case "scheduled":
      return ["send_link", "release"];
    case "action_required":
      return ["send_link", "ask_by_link", "go_ahead"];
    case "authorized":
    case "expiring":
      return ["collect", "release", "check"];
    case "authorizing":
    case "capture_pending":
    case "release_pending":
    case "reconciliation_required":
      return ["check"];
    case "failed":
    case "expired":
    case "released":
      return ["ask_by_link", "go_ahead"];
    default:
      return [];
  }
}

// ── The one piece of work for a person ───────────────────────────────────────────────────────────────

const taskKey = (hold: Pick<Hold, "_id">) => `hold:${hold._id}`;

/** One task for one hold, however often it goes wrong. Its words follow what is wrong now. */
async function tellOffice(ctx: MutationCtx, hold: Hold, input: { title: string; nextAction: string; dueAt: number; done: string }): Promise<void> {
  const now = Date.now();
  const dueAt = Math.max(now + 15 * MINUTE, input.dueAt);
  const task = await liveTaskByKey(ctx, hold.companyId, taskKey(hold));
  const words = { title: input.title.slice(0, 200), nextAction: input.nextAction.slice(0, 500), completionCondition: input.done.slice(0, 500) };
  if (task) {
    if (task.title !== words.title || task.nextAction !== words.nextAction) await ctx.db.patch(task._id, { ...words, ...(task.status === "open" ? { dueAt } : {}) });
    return;
  }
  await openTask(ctx, { companyId: hold.companyId, agent: "customer-care", ...words, dueAt, about: { table: "jobs", id: hold.jobId }, key: taskKey(hold), actor: SYSTEM });
}

async function officeDone(ctx: MutationCtx, hold: Hold, outcome: string): Promise<void> {
  const task = await liveTaskByKey(ctx, hold.companyId, taskKey(hold));
  if (task) await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 300), closedAt: Date.now() }, SYSTEM);
}

async function about(ctx: MutationCtx, hold: Hold, f: Facts): Promise<string> {
  const customer = await ctx.db.get(hold.customerId);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: f.company.timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(hold.visitStartsAt));
  return `${customer?.name ?? "a customer"}, ${day}`;
}

const notify = (ctx: MutationCtx, hold: Hold, stage: HoldNotice) => queueHoldNotice(ctx, hold, stage);

// ── Opening ──────────────────────────────────────────────────────────────────────────────────────────

/** The customer agreed and the visit is confirmed: plans the hold for it, or does nothing when there is one or none is agreed. */
export async function openHold(ctx: MutationCtx, input: { authorization: Doc<"paymentAuthorizations">; job: Doc<"jobs">; invoiceId?: Id<"invoices"> }): Promise<Id<"paymentHolds"> | null> {
  const { authorization, job } = input;
  const agreed = authorization.hold;
  if (!agreed || authorization.status !== "active" || job.status !== "scheduled" || authorization.companyId !== job.companyId || authorization.customerId !== job.customerId) return null;
  const now = Date.now();
  const card = cardOf(authorization);
  const before = await holdForJob(ctx, job);
  if (before) {
    // Agreed again after the first permission ended: the same work, under the new words.
    if (before.authorizationId !== authorization._id && ENDED.has(before.state) && before.state !== "captured") {
      await ctx.db.patch(before._id, { authorizationId: authorization._id, provider: card.provider, accountId: card.accountId, livemode: card.livemode, square: card.square, ...(input.invoiceId ? { invoiceId: input.invoiceId } : {}), letGo: undefined, goAhead: undefined, refusal: undefined, problem: undefined, block: undefined, attempts: 0, authorizedCents: undefined });
      await plan(ctx, (await ctx.db.get(before._id))!, job);
    }
    return before._id;
  }
  const holdId = await ctx.db.insert("paymentHolds", {
    companyId: job.companyId,
    customerId: job.customerId,
    jobId: job._id,
    ...(input.invoiceId ? { invoiceId: input.invoiceId } : {}),
    authorizationId: authorization._id,
    state: "scheduled",
    revision: 1,
    leadHours: agreed.leadHours,
    visitStartsAt: job.startsAt,
    visitEndsAt: job.endsAt,
    dueAt: holdDueAt(job.startsAt, agreed.leadHours, now),
    currency: "usd",
    provider: card.provider,
    accountId: card.accountId,
    livemode: card.livemode,
    ...(card.square ? { square: card.square } : {}),
    ...(card.methodLabel ? { methodLabel: card.methodLabel } : {}),
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  const hold = (await ctx.db.get(holdId))!;
  await mark(ctx, hold);
  await recordEvent(ctx, { companyId: hold.companyId, type: "payment_hold.scheduled", actor: SYSTEM, subject: { table: "paymentHolds", id: holdId }, data: { jobId: job._id, ...(input.invoiceId ? { invoiceId: input.invoiceId } : {}), revision: 1, deadline: job.startsAt, permitted: permittedActions(hold).join(",") } });
  // Said once, and not right before the hold itself is.
  if (hold.dueAt - now > 12 * HOUR) await notify(ctx, hold, "scheduled");
  await look(ctx, holdId);
  return holdId;
}

/**
 * A later visit of a plan was booked: planned under the permission that named a hold for each visit, if there is one. A visit a
 * month's fee pays for is never held for, and its invoice is made only when its own hold is due.
 */
export async function holdPlanVisit(ctx: MutationCtx, plan: Pick<Doc<"servicePlans">, "_id" | "companyId" | "billing">, jobId: Id<"jobs">): Promise<void> {
  if (plan.billing?.kind !== "per_visit" || plan.billing.collect !== "card") return;
  const rows = await ctx.db
    .query("paymentAuthorizations")
    .withIndex("by_company_plan", (q) => q.eq("companyId", plan.companyId).eq("scope.planId", plan._id))
    .take(20);
  const authorization = rows.find((row) => row.status === "active" && row.hold);
  const job = authorization ? await ctx.db.get(jobId) : null;
  if (authorization && job?.priceCents) await openHold(ctx, { authorization, job });
}

/** How often the bank has said no for this visit under these words, which promise a most. A hold that was placed isn't one of them. */
const refusals = (hold: Hold) => Math.max(0, hold.attempts - (hold.authorizedCents !== undefined ? 1 : 0));

/** The same work at new times, or wanted again: a new revision. Whatever was held before is gone; what the bank refused still counts. */
async function plan(ctx: MutationCtx, hold: Hold, job: Doc<"jobs">, options: { keepRefusal?: boolean } = {}): Promise<void> {
  const now = Date.now();
  const next = await move(ctx, hold, options.keepRefusal ? "action_required" : "scheduled", {
    revision: hold.revision + 1,
    visitStartsAt: job.startsAt,
    visitEndsAt: job.endsAt,
    dueAt: holdDueAt(job.startsAt, hold.leadHours, now),
    intentId: undefined,
    authorizedCents: undefined,
    capturableCents: undefined,
    captureBefore: undefined,
    checkedAt: undefined,
    operationId: undefined,
    paymentId: undefined,
    block: undefined,
    goAhead: undefined,
    ...(options.keepRefusal ? {} : { attempts: refusals(hold), firstTryAt: undefined, lastTryAt: undefined, refusal: undefined, problem: undefined }),
  });
  await look(ctx, next._id);
}

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────────────

/** Looks at one hold now and does the one next thing it needs. Asked twice, the second time does nothing. */
export async function look(ctx: MutationCtx, holdId: Id<"paymentHolds">, by?: Actor): Promise<Hold | null> {
  const hold = await ctx.db.get(holdId);
  if (!hold) return null;
  if (hold.operationId) {
    await watch(ctx, hold);
    return ctx.db.get(holdId);
  }
  if (hold.state === "captured") {
    if (hold.nextActionAt !== undefined) await ctx.db.patch(holdId, { nextActionAt: undefined });
    return hold;
  }
  if (hold.state === "reconciliation_required") {
    // The provider's word is the only way out of here. A person reads it too.
    await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId });
    await note(ctx, hold, { nextActionAt: Date.now() + HOUR });
    return ctx.db.get(holdId);
  }
  const f = await factsOf(ctx, hold);
  // Another payment is clearing. Whether anything is left is known when it has.
  if (f.owedCents <= 0 && f.processingCents > 0 && !hold.letGo && f.job?.status !== "cancelled") {
    await note(ctx, hold, { nextActionAt: f.now + 5 * MINUTE });
    return ctx.db.get(holdId);
  }
  const over = overWhy(hold, f);
  if (over) await end(ctx, hold, f, over);
  else if (f.job!.startsAt !== hold.visitStartsAt || f.job!.endsAt !== hold.visitEndsAt) await moved(ctx, hold, f);
  else if (RESERVED.has(hold.state)) await tend(ctx, hold, f, by);
  else if (hold.state === "scheduled" || hold.state === "action_required") await wait(ctx, hold, f);
  // Let go because nothing was owed, and something is again before the visit: agreed once, planned again. What ended any other way stays ended.
  else if ((hold.state === "not_needed" || hold.state === "released") && f.job!.status === "scheduled" && f.job!.startsAt > f.now) await plan(ctx, hold, f.job!);
  else if (hold.nextActionAt !== undefined) await ctx.db.patch(holdId, { nextActionAt: undefined });
  return ctx.db.get(holdId);
}

/** Nothing should be held any more. */
async function end(ctx: MutationCtx, hold: Hold, f: Facts, why: string): Promise<void> {
  if (RESERVED.has(hold.state)) return void (await start(ctx, hold, "release", hold.capturableCents ?? hold.authorizedCents ?? 0, { reason: why }));
  if (!ENDED.has(hold.state)) {
    await move(ctx, hold, "not_needed", { problem: undefined, block: undefined }, { reason: why });
    await officeDone(ctx, hold, why);
  } else if (hold.nextActionAt !== undefined) await ctx.db.patch(hold._id, { nextActionAt: undefined });
  if (f.owedCents <= 0 || f.job?.status === "cancelled") await officeDone(ctx, hold, why);
  if (!ENDED.has(hold.state)) await thenAsk(ctx, hold);
  await closeAdvanceInvoice(ctx, hold, f);
}

/** Let go so the balance could be asked for another way: asked now, once, by the invoice's pay link. */
async function thenAsk(ctx: MutationCtx, hold: Hold): Promise<void> {
  const invoice = hold.letGo?.thenAsk && hold.invoiceId ? await ctx.db.get(hold.invoiceId) : null;
  if (invoice) await requestByLink(ctx, invoice, hold.letGo!.reason);
}

/** A plan's visit was cancelled after its invoice was made early for the hold: that bill is for nothing, so it is closed. */
async function closeAdvanceInvoice(ctx: MutationCtx, hold: Hold, f: Facts): Promise<void> {
  const { invoice, job } = f;
  if (!invoice?.servicePlan || invoice.status !== "open" || invoice.jobId !== hold.jobId || job?.status !== "cancelled" || invoice.totals.paidCents > 0 || invoice.totals.processingCents > 0) return;
  await ctx.db.patch(invoice._id, { status: "void", voided: { at: f.now, reason: "The visit was cancelled before it was done." }, protection: undefined, updatedAt: f.now });
  await ctx.scheduler.runAfter(0, internal.financeAutopay.closeOpen, { invoiceId: invoice._id });
  await recordEvent(ctx, { companyId: hold.companyId, type: "invoice.voided", actor: SYSTEM, subject: { table: "invoices", id: invoice._id }, data: { amountCents: invoice.totals.totalCents, source: "payment_hold" } });
}

/** The visit has other times. A hold that lasts long enough for them stays. One that doesn't is let go first, then planned again. */
async function moved(ctx: MutationCtx, hold: Hold, f: Facts): Promise<void> {
  const job = f.job!;
  if (RESERVED.has(hold.state)) {
    // Once the crew has begun, the hold is for the work being done: a visit that runs long keeps it, and `tend` warns if time is short.
    const begun = job.status !== "scheduled";
    if (begun || (hold.captureBefore !== undefined && hold.captureBefore >= neededUntil(job.endsAt))) {
      const next = await move(ctx, hold, "authorized", { revision: hold.revision + 1, visitStartsAt: job.startsAt, visitEndsAt: job.endsAt, block: undefined }, { reason: begun ? "The visit's times changed after it began. The hold stays." : "The visit moved. The hold still lasts long enough." });
      return tend(ctx, next, f);
    }
    return void (await start(ctx, hold, "release", hold.capturableCents ?? 0, { reason: "The visit moved to a time this hold can't cover." }));
  }
  if (job.status !== "scheduled") return void (await note(ctx, hold, { visitStartsAt: job.startsAt, visitEndsAt: job.endsAt }));
  // As many tries as the customer was told, whatever day it is now. Their agreeing again starts over.
  if (refusals(hold) >= MAX_ATTEMPTS) return void (await note(ctx, hold, { visitStartsAt: job.startsAt, visitEndsAt: job.endsAt }));
  // A card the bank refused for good isn't tried again because the day changed.
  const keepRefusal = hold.state === "action_required" && hold.refusal !== undefined && hold.refusal !== "temporary";
  return plan(ctx, hold, job, { keepRefusal });
}

/** Not placed yet: placed when it is due, tried again when the bank allows it, and given up when the visit begins. */
async function wait(ctx: MutationCtx, hold: Hold, f: Facts): Promise<void> {
  const job = f.job!;
  if (job.status !== "scheduled" || job.startsAt <= f.now) return fail(ctx, hold, f, hold.problem ?? "The visit began before a hold could be placed.");
  const retrying = hold.state === "action_required";
  // Waiting for the customer: nothing happens by itself until they act or the visit begins.
  if (retrying && (hold.refusal !== "temporary" || hold.dueAt <= (hold.lastTryAt ?? 0))) return void (await note(ctx, hold, { nextActionAt: job.startsAt }));
  if (f.now < hold.dueAt) return void (await note(ctx, hold, { nextActionAt: hold.dueAt }));
  if (hold.attempts >= MAX_ATTEMPTS) return fail(ctx, hold, f, hold.problem ?? REFUSAL_WORDS.temporary);
  const stop = await cannotPlace(ctx, hold, f);
  if (stop) {
    // Switched off or disconnected: the agreement stands and is looked at again, and a person knows before the crew goes.
    if (hold.problem !== stop) await ctx.db.patch(hold._id, { problem: stop });
    await tellOffice(ctx, hold, { title: `No card hold yet: ${await about(ctx, hold, f)}`, nextAction: `${stop} The visit isn't protected. Fix it, ask for the balance another way, or decide the visit goes ahead.`, dueAt: job.startsAt - 6 * HOUR, done: "A hold is placed, the balance is paid, or somebody decided the visit goes ahead." });
    return void (await note(ctx, hold, { nextActionAt: Math.min(f.now + HOUR, job.startsAt) }));
  }
  const card = f.authorization ? cardOf(f.authorization) : null;
  if (!card?.customerId || !card.paymentMethodId) return refused(ctx, hold, f, "no_card", REFUSAL_WORDS.no_card);
  let invoice = f.invoice;
  if (!invoice) {
    // A plan's visit is billed at its own price now, so the hold and the capture have one invoice between them.
    const invoiceId = await invoiceForVisit(ctx, job);
    invoice = invoiceId ? await ctx.db.get(invoiceId) : null;
    if (!invoice || invoice.status !== "open") return void (await move(ctx, hold, "not_needed", {}, { reason: "This visit isn't billed on its own." }));
    await ctx.db.patch(hold._id, { invoiceId: invoice._id });
    hold = (await ctx.db.get(hold._id))!;
    await mark(ctx, hold);
  }
  // Somebody has a payment open or clearing on it. It is closed, or it arrives, before the bank is asked to hold the same money.
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_company_invoice", (q) => q.eq("companyId", hold.companyId).eq("invoiceId", invoice!._id))
    .take(200);
  if (payments.some((p) => p.status === "awaiting_customer" || p.status === "checking" || (p.status === "failed" && Boolean(p.stripe?.paymentIntentId)))) {
    await ctx.scheduler.runAfter(0, internal.financeAutopay.closeOpen, { invoiceId: invoice._id });
    return void (await note(ctx, hold, { nextActionAt: f.now + MINUTE }));
  }
  if (invoice.totals.processingCents > 0) return void (await note(ctx, hold, { nextActionAt: f.now + 5 * MINUTE }));
  const again = await factsOf(ctx, hold);
  const amount = Math.min(again.owedCents, again.capCents);
  if (amount < MIN_CENTS[hold.provider]) return void (await move(ctx, hold, "not_needed", {}, { reason: "What is left is less than a card can hold." }));
  // Switched off: nothing new is asked of the bank. Looked at again within the hour; letting a hold go is never stopped.
  if (!(await controlOn(ctx, hold.companyId, "collect"))) return void (await note(ctx, hold, { nextActionAt: f.now + HOUR }));
  await start(ctx, hold, "authorize", amount, {});
}

/** Why no new hold may be placed now, or null. Switching things off stops new ones only. */
async function cannotPlace(ctx: MutationCtx, hold: Hold, f: Facts): Promise<string | null> {
  const settings = await bookingSettingsOf(ctx, f.company);
  if (!capabilityOn(settings, "holds")) return "Payment Protection is switched off in the booking rules.";
  // The account the customer agreed to. Another one, even the same company's, isn't used instead.
  const ready = await holdsReady(ctx, f.company, hold.provider);
  if (!ready.ready) return ready.why;
  return ready.account.accountId === hold.accountId && ready.account.livemode === hold.livemode ? null : `The card was saved on a ${PROVIDER_NAME[hold.provider]} account that isn't connected any more. The customer has to agree again.`;
}

/** Money is reserved: collects it when it may be, and otherwise watches the clock. */
async function tend(ctx: MutationCtx, hold: Hold, f: Facts, by?: Actor): Promise<void> {
  const job = f.job!;
  const before = hold.captureBefore;
  // Past its deadline only the provider knows what happened to it.
  if (before !== undefined && before <= f.now) {
    if ((hold.checkedAt ?? 0) < before || (hold.checkedAt ?? 0) < f.now - 9 * MINUTE) await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId: hold._id });
    return void (await note(ctx, hold, { nextActionAt: f.now + 10 * MINUTE }));
  }
  const wait = await whyNotYet(ctx, f.invoice!, by);
  let block: Block | null = null;
  if (!(await stillReached(ctx, hold))) block = "account_changed";
  else if (!automaticChargesAllowed(hold.livemode)) block = "collection_off";
  else if (wait?.code === "concern" || wait?.code === "bank_dispute") block = wait.code;
  // The provider said no once. A person asks again; it isn't tried over and over.
  else if (hold.block?.reason === "collect_refused" && !by) block = "collect_refused";
  if (!block && !wait && (before === undefined || before - CAPTURE_MARGIN > f.now)) return collectHeld(ctx, hold, f, by);
  if (!block && job.endsAt + REVIEW_TIME / 2 <= f.now && wait) block = "review_overdue";
  if (!block && before === undefined) block = "expiry_unknown";
  if (!block && before !== undefined && before < neededUntil(hold.visitEndsAt)) block = "expiry_early";

  const soon = before === undefined || before - EXPIRY_WARNING <= f.now || block === "expiry_early";
  const checks = [before === undefined ? f.now + HOUR : before - EXPIRY_WARNING, before, job.endsAt + REVIEW_TIME / 2, ...(wait && job.status === "completed" ? [f.now + HOUR] : [])].filter((at): at is number => at !== undefined && at > f.now);
  const nextActionAt = checks.length ? Math.min(...checks) : f.now + HOUR;
  const patch = { block: block ? (hold.block?.reason === block ? hold.block : { reason: block, at: f.now }) : undefined, nextActionAt };
  const to = soon ? "expiring" : "authorized";
  const next = hold.state === to ? await note(ctx, hold, patch) : await move(ctx, hold, to, patch, { reason: block ? BLOCK_WORDS[block] : undefined });
  if (block || soon) {
    const deadline = before === undefined ? "The deadline isn't known." : `The hold ends ${new Intl.DateTimeFormat("en-US", { timeZone: f.company.timezone, weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(before))}.`;
    await tellOffice(ctx, next, {
      title: `${dollars(hold.capturableCents ?? 0)} held, not collected: ${await about(ctx, hold, f)}`,
      nextAction: `${block ? BLOCK_WORDS[block] : (wait?.why ?? "")} ${deadline} Nothing is collected just because time is short. Settle it and review the visit, or release the hold and ask for the balance another way.`.trim(),
      dueAt: before === undefined ? f.now + 2 * HOUR : Math.min(f.now + 4 * HOUR, before - 2 * HOUR),
      done: "The balance is collected, or the hold is released and the balance is asked for another way.",
    });
    // Without a deadline from the provider nothing is promised. It is asked again, in case it says one later.
    if (before === undefined && (hold.checkedAt ?? 0) < f.now - 50 * MINUTE) await ctx.scheduler.runAfter(0, internal.paymentHolds.check, { holdId: hold._id });
  } else await officeDone(ctx, next, "The hold is in place.");
}

/** Everything is settled: asks the provider for what is owed now, up to what was agreed and what is held. */
async function collectHeld(ctx: MutationCtx, hold: Hold, f: Facts, by?: Actor): Promise<void> {
  const amount = Math.min(f.owedCents, f.capCents, hold.capturableCents ?? 0);
  if (amount < MIN_CENTS[hold.provider]) return void (await start(ctx, hold, "release", hold.capturableCents ?? 0, { reason: "What is left is less than a card can take.", by }));
  if (!(await controlOn(ctx, hold.companyId, "collect"))) return void (await note(ctx, hold, { nextActionAt: f.now + HOUR }));
  await start(ctx, hold, "capture", amount, { by });
}

/** No hold, and no more tries: the balance is asked for another way, and somebody decides about the visit. */
async function fail(ctx: MutationCtx, hold: Hold, f: Facts, why: string, refusal: Refusal | undefined = hold.refusal): Promise<void> {
  const next = await move(ctx, hold, "failed", { problem: why.slice(0, 300), refusal }, { reason: why });
  await tellOffice(ctx, next, {
    title: `No card hold: ${await about(ctx, hold, f)}`,
    nextAction: `${why} ${dollars(f.owedCents)} is owed and not protected. The visit and its crew stay as they are. Decide whether it goes ahead, and ask for the balance another way.`,
    dueAt: Math.min(f.now + 4 * HOUR, hold.visitStartsAt - HOUR),
    done: "The balance is paid, or somebody decided how the visit goes on without a hold.",
  });
}

/** The bank or the provider said no. */
export async function refused(ctx: MutationCtx, hold: Hold, f: Facts, refusal: Refusal, why: string): Promise<void> {
  const last = hold.lastTryAt ?? f.now;
  const again = refusal === "temporary" ? nextTryAt({ startsAt: hold.visitStartsAt, firstTryAt: hold.firstTryAt ?? last, lastTryAt: last, attempts: hold.attempts }) : null;
  const problem = why.slice(0, 300);
  if (hold.attempts >= MAX_ATTEMPTS || hold.visitStartsAt <= f.now) return fail(ctx, hold, f, problem, refusal);
  const next = await move(ctx, hold, "action_required", { refusal, problem, ...(again ? { dueAt: again } : {}), nextActionAt: again ?? hold.visitStartsAt }, { reason: problem });
  const when = again ? ` It is tried again ${new Intl.DateTimeFormat("en-US", { timeZone: f.company.timezone, weekday: "long", hour: "numeric", minute: "2-digit" }).format(new Date(again))}.` : " It isn't tried again by itself.";
  const theirs = refusal !== "account" && refusal !== "invalid";
  await tellOffice(ctx, next, {
    title: `Card hold didn't go through: ${await about(ctx, hold, f)}`,
    nextAction: `${problem}${when} ${theirs ? "The customer was asked to update their card. Send them the private card link again, or ask for the balance another way." : `Check the ${PROVIDER_NAME[hold.provider]} connection in Revenue.`} The visit and its crew stay as they are until you decide.`,
    dueAt: hold.visitStartsAt - f.now < 24 * HOUR ? f.now + 30 * MINUTE : Math.min(f.now + 24 * HOUR, hold.visitStartsAt - 6 * HOUR),
    done: "A hold is placed, the balance is paid, or somebody decided the visit goes ahead without one.",
  });
  // The company's own payment account isn't the customer's to fix.
  if (theirs) await notify(ctx, next, "action_required");
}

// ── One request to the provider ──────────────────────────────────────────────────────────────────────

const PENDING: Record<Doc<"holdOperations">["kind"], HoldState> = { authorize: "authorizing", capture: "capture_pending", release: "release_pending" };

/** Writes a request down before the provider hears of it. From here on everything else about this money waits for its answer. */
export async function start(ctx: MutationCtx, hold: Hold, kind: Doc<"holdOperations">["kind"], amountCents: number, options: { by?: Actor; reason?: string; onSession?: boolean }): Promise<Id<"holdOperations">> {
  const now = Date.now();
  const operationId = await ctx.db.insert("holdOperations", {
    companyId: hold.companyId,
    holdId: hold._id,
    kind,
    revision: hold.revision,
    amountCents,
    status: "pending",
    ...(options.onSession ? { onSession: true } : {}),
    requestKey: "",
    accountId: hold.accountId,
    livemode: hold.livemode,
    ...(kind !== "authorize" && hold.intentId ? { intentId: hold.intentId } : {}),
    lease: 1,
    leaseUntil: now + LEASE,
    tries: 0,
    ...(options.by?.kind === "member" ? { by: options.by.memberId } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.patch(operationId, { requestKey: `selestial-hold-${kind}-${operationId}` });
  let paymentId = hold.paymentId;
  if (kind === "capture") {
    // An ordinary payment, processing from the start: the pay link, cash and the finance sweep all see this money is spoken for.
    const invoice = (await ctx.db.get(hold.invoiceId!))!;
    paymentId = await ctx.db.insert("payments", {
      companyId: hold.companyId,
      invoiceId: invoice._id,
      customerId: hold.customerId,
      amountCents,
      method: "card",
      status: "processing",
      clientKey: `hold-${operationId}`,
      ...paidThrough(hold, hold.intentId!, {}),
      authorizationId: hold.authorizationId,
      automatic: true,
      holdId: hold._id,
      refundedCents: 0,
      createdAt: now,
      updatedAt: now,
    });
    await recompute(ctx, invoice._id);
    await recordEvent(ctx, { companyId: hold.companyId, type: "payment.started", actor: options.by ?? SYSTEM, subject: { table: "payments", id: paymentId }, data: { amountCents, source: "hold" } });
  }
  await move(
    ctx,
    (await ctx.db.get(hold._id))!,
    PENDING[kind],
    {
      operationId,
      paymentId,
      nextActionAt: now + (options.onSession ? APPROVE_TIME : LEASE) + MINUTE,
      ...(kind === "authorize" ? { attempts: hold.attempts + 1, firstTryAt: hold.firstTryAt ?? now, lastTryAt: now, block: undefined } : {}),
    },
    { actor: options.by, reason: options.reason },
  );
  await ctx.scheduler.runAfter(0, internal.paymentHolds.work, { operationId, lease: 1 });
  return operationId;
}

/** Something is in flight. When its worker is gone, another takes its place with the same request. */
async function watch(ctx: MutationCtx, hold: Hold): Promise<void> {
  const operation = (await ctx.db.get(hold.operationId!))!;
  const now = Date.now();
  if (operation.status === "done" || operation.status === "refused") {
    // Never left like this by a finished step. Read the provider rather than guess.
    await move(ctx, hold, "reconciliation_required", { operationId: undefined, nextActionAt: now }, { reason: "A finished request was still marked as open." });
    return;
  }
  if (operation.leaseUntil > now) {
    if (hold.nextActionAt === undefined || hold.nextActionAt <= now) await note(ctx, hold, { nextActionAt: operation.leaseUntil + MINUTE });
    return;
  }
  const lease = operation.lease + 1;
  await ctx.db.patch(operation._id, { lease, leaseUntil: now + LEASE, updatedAt: now });
  await note(ctx, hold, { nextActionAt: now + LEASE + MINUTE });
  await ctx.scheduler.runAfter(0, internal.paymentHolds.work, { operationId: operation._id, lease });
}

// ── The provider's answer ────────────────────────────────────────────────────────────────────────────

/** Why an answer can't be about this hold, or null. An answer that doesn't match proves nothing. */
function mismatch(hold: Hold, operation: Doc<"holdOperations"> | null, answer: HoldAnswer): string | null {
  if (answer.currency !== hold.currency) return `The provider answered in ${answer.currency || "an unknown currency"}.`;
  if (answer.livemode !== hold.livemode) return "The provider answered in another mode.";
  if (hold.intentId && answer.intentId !== hold.intentId) return "The provider answered about another payment.";
  if (operation?.kind === "authorize" && (answer.operationId !== operation._id || answer.amountCents !== operation.amountCents)) return "The provider's hold isn't the one that was asked for.";
  return null;
}

/**
 * Writes what the provider says. `operation`: the request it answers, or null when the hold was only read. Stale, repeated and
 * out-of-order answers end here: the provider's current word is applied to the hold as it is now.
 */
export async function answered(ctx: MutationCtx, hold: Hold, operation: Doc<"holdOperations"> | null, answer: HoldAnswer, settle: Settle): Promise<void> {
  const now = Date.now();
  const wrong = mismatch(hold, operation, answer);
  if (operation) await ctx.db.patch(operation._id, { status: "done", intentId: answer.intentId, problem: wrong ?? undefined, updatedAt: now });
  if (wrong) {
    const next = await move(ctx, hold, "reconciliation_required", { operationId: undefined, problem: wrong, nextActionAt: now + HOUR }, { reason: wrong });
    await tellOffice(ctx, next, { title: `A card hold needs checking in ${PROVIDER_NAME[hold.provider]}`, nextAction: `${wrong} Nothing is collected or placed for this visit until it is settled. Compare the payment in ${PROVIDER_NAME[hold.provider]} with this invoice before trying anything new.`, dueAt: now + HOUR, done: `The hold's state in ${PROVIDER_NAME[hold.provider]} is known and matches this visit.` });
    return;
  }
  const f = await factsOf(ctx, hold);
  const known = { operationId: undefined, intentId: answer.intentId, checkedAt: now, ...(answer.methodLabel ? { methodLabel: answer.methodLabel } : {}) };
  switch (answer.status) {
    case "held": {
      const next = await move(
        ctx,
        hold,
        RESERVED.has(hold.state) ? hold.state : answer.captureBefore === undefined || answer.captureBefore < neededUntil(hold.visitEndsAt) ? "expiring" : "authorized",
        { ...known, authorizedCents: hold.authorizedCents ?? answer.amountCents, capturableCents: answer.capturableCents, captureBefore: answer.captureBefore, refusal: undefined, problem: undefined, nextActionAt: now },
      );
      if (operation?.kind === "authorize") {
        // Approved with another card: that is the card they agreed to from now on.
        const saved = f.authorization;
        if (operation.onSession && saved && answer.customerId === cardOf(saved).customerId && answer.paymentMethodId && answer.paymentMethodId !== cardOf(saved).paymentMethodId) await ctx.db.patch(saved._id, { ...withCard(saved, answer), updatedAt: now });
        // Nobody is told their visit is protected when it was cancelled while the bank was answering.
        if (!overWhy(next, f)) await notify(ctx, next, "authorized");
        await officeDone(ctx, next, "The hold was placed.");
      }
      await look(ctx, hold._id);
      return;
    }
    case "captured":
      return collected(ctx, hold, known, answer, operation, settle);
    case "released": {
      await letGoPayment(ctx, hold, "The hold ended before it was collected.");
      const expired = hold.captureBefore !== undefined && hold.captureBefore <= now;
      const ours = operation?.kind === "release" || hold.state === "release_pending";
      const next = await move(ctx, hold, expired && !ours ? "expired" : "released", { ...known, capturableCents: 0, block: undefined, ...(!ours && !expired && !hold.letGo ? { letGo: { at: now, reason: `The hold was released in ${PROVIDER_NAME[hold.provider]}.`, thenAsk: false } } : {}) });
      if (operation?.kind !== "release" || f.owedCents <= 0 || f.job?.status === "cancelled" || f.authorization?.status !== "active" || hold.letGo) await notify(ctx, next, "released");
      if (next.state === "expired" || (!ours && f.owedCents > 0 && f.job?.status !== "cancelled")) {
        await tellOffice(ctx, next, { title: `Hold ended uncollected: ${await about(ctx, hold, f)}`, nextAction: `The bank let the ${dollars(hold.authorizedCents ?? 0)} go and nothing was taken. ${dollars(f.owedCents)} is still owed. Settle anything open about the visit, then ask for it with the invoice's pay link.`, dueAt: now + 4 * HOUR, done: "The balance is paid, or another arrangement is recorded." });
        if (f.invoice && f.job?.status === "completed" && !(await whyNotYet(ctx, f.invoice))) await requestByLink(ctx, f.invoice, "The hold ended before it was collected.");
      } else await officeDone(ctx, next, hold.letGo?.reason ?? "The hold was released.");
      await thenAsk(ctx, next);
      await look(ctx, hold._id);
      return;
    }
    case "processing":
      return void (await move(ctx, hold, "reconciliation_required", { ...known, nextActionAt: now + 5 * MINUTE }, { reason: "The provider is still working on it." }));
    case "needs_customer":
    case "declined":
      // The provider holds nothing. Only a try to place it, or a hold whose answer was lost, can end here.
      await letGoPayment(ctx, hold, "The hold was no longer there.");
      return refused(ctx, (await stripped(ctx, hold))!, f, answer.status === "needs_customer" ? "authentication" : "card", answer.problem ?? REFUSAL_WORDS[answer.status === "needs_customer" ? "authentication" : "card"]);
  }
}

/** Takes a request that placed nothing off the hold, so another can be made. */
export async function stripped(ctx: MutationCtx, hold: Hold): Promise<Hold | null> {
  await ctx.db.patch(hold._id, { operationId: undefined, intentId: undefined, authorizedCents: undefined, capturableCents: undefined, captureBefore: undefined, updatedAt: Date.now() });
  return ctx.db.get(hold._id);
}

/** The capture's payment didn't happen: it stops standing in the way of another. */
export async function letGoPayment(ctx: MutationCtx, hold: Hold, why: string): Promise<void> {
  const payment = hold.paymentId ? await ctx.db.get(hold.paymentId) : null;
  if (!payment || payment.status !== "processing") return;
  await ctx.db.patch(payment._id, { status: "canceled", problem: why, updatedAt: Date.now() });
  await recompute(ctx, payment.invoiceId);
}

/** The provider's part of the payment that is a hold's collection: what refunds, fees and disputes on it are found by later. */
function paidThrough(hold: Hold, id: string, answer: Pick<Partial<HoldAnswer>, "feeCents" | "methodLabel">): Pick<Doc<"payments">, "source" | "stripe" | "square"> {
  const methodLabel = answer.methodLabel ?? hold.methodLabel;
  const extra = { createTries: 1, ...(answer.feeCents !== undefined ? { feeCents: answer.feeCents } : {}), ...(methodLabel ? { methodLabel } : {}) };
  if (hold.provider === "square" && hold.square) return { source: "square", square: { ...hold.square, environment: hold.livemode ? "production" : "sandbox", merchantId: hold.accountId, returnUrl: "", paymentId: id, ...extra } };
  return { source: "stripe", stripe: { accountId: hold.accountId, livemode: hold.livemode, paymentIntentId: id, ...extra } };
}

/** The provider took the money: it is written on the original invoice once, whoever asked for it. */
async function collected(ctx: MutationCtx, hold: Hold, known: Partial<Hold>, answer: HoldAnswer, operation: Doc<"holdOperations"> | null, settle: Settle): Promise<void> {
  const now = Date.now();
  const f = await factsOf(ctx, hold);
  const invoiceId = hold.invoiceId!;
  let payment = hold.paymentId ? await ctx.db.get(hold.paymentId) : null;
  const through = paidThrough(hold, answer.intentId, answer);
  const outside = !payment;
  if (!payment) {
    const paymentId = await ctx.db.insert("payments", { companyId: hold.companyId, invoiceId, customerId: hold.customerId, amountCents: answer.receivedCents, method: "card", status: "processing", clientKey: `hold-taken-${hold._id}-${hold.revision}`, ...through, authorizationId: hold.authorizationId, automatic: true, holdId: hold._id, refundedCents: 0, createdAt: now, updatedAt: now });
    payment = (await ctx.db.get(paymentId))!;
  }
  if (payment.status !== "succeeded") {
    await ctx.db.patch(payment._id, { status: "succeeded", amountCents: answer.receivedCents, ...through, problem: undefined, succeededAt: now, checkedAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: hold.companyId, type: "payment.succeeded", actor: SYSTEM, subject: { table: "payments", id: payment._id }, data: { amountCents: answer.receivedCents, source: "hold" } });
  }
  const next = await move(ctx, hold, "captured", { ...known, paymentId: payment._id, capturedCents: answer.receivedCents, capturableCents: 0, block: undefined, problem: undefined });
  if (payment.status !== "succeeded") {
    await settle(ctx, payment, "succeeded");
    await notify(ctx, next, "collected");
  }
  const invoice = (await ctx.db.get(invoiceId))!;
  await officeDone(ctx, next, "The balance was collected from the hold.");
  const why = overWhy(hold, f);
  if (outside || (operation?.kind !== "capture" && hold.state === "release_pending") || (why !== null && f.owedCents < answer.receivedCents)) {
    // Taken outside Selestial, or in the moment it was being let go. Whether to give it back is a person's decision.
    await openTask(ctx, {
      companyId: hold.companyId,
      agent: "customer-care",
      title: `${dollars(answer.receivedCents)} was collected: check it is right`,
      nextAction: `The hold for ${await about(ctx, hold, f)} was collected ${outside ? `in ${PROVIDER_NAME[hold.provider]}, not by Selestial` : "before it could be released"}.${why ? ` ${why}` : ""} It is recorded on ${invoice.number ?? "the invoice"}. Refund it there if the customer shouldn't have paid.`.slice(0, 500),
      dueAt: now + 4 * HOUR,
      completionCondition: "Somebody checked the payment, and refunded it if it wasn't owed.",
      about: { table: "jobs", id: hold.jobId },
      key: `hold-taken:${hold._id}`,
      actor: SYSTEM,
    });
  }
  // More is owed than was agreed or held. That part was never the hold's.
  if (invoice.status === "open" && invoice.totals.balanceCents - invoice.totals.processingCents > 0 && f.job?.status === "completed") await requestByLink(ctx, invoice, `${dollars(answer.receivedCents)} was collected from the hold. The rest is more than the customer agreed to have collected.`);
}

// ── What others ask ──────────────────────────────────────────────────────────────────────────────────

/** Lets a hold go because somebody with the authority said so, or the customer took their permission back. */
export async function letGo(ctx: MutationCtx, hold: Hold, input: { reason: string; thenAsk: boolean; by?: Actor }): Promise<void> {
  await ctx.db.patch(hold._id, { letGo: { at: Date.now(), ...(input.by?.kind === "member" ? { by: input.by.memberId } : {}), reason: input.reason.slice(0, 300), thenAsk: input.thenAsk }, updatedAt: Date.now() });
  await look(ctx, hold._id, input.by);
}

/** The customer gave a working card: the same agreement, tried now or when it is due. */
export async function cardReady(ctx: MutationCtx, hold: Hold): Promise<void> {
  if (hold.operationId || !["action_required", "scheduled", "failed"].includes(hold.state)) return;
  const now = Date.now();
  if (hold.state === "scheduled") return void (await look(ctx, hold._id));
  if (hold.attempts >= MAX_ATTEMPTS || hold.visitStartsAt <= now) return;
  const next = await move(ctx, hold, "scheduled", { dueAt: holdDueAt(hold.visitStartsAt, hold.leadHours, now), refusal: undefined, problem: undefined }, { reason: "The customer gave another card." });
  await look(ctx, next._id);
}

/** Every hold a permission is behind: asked when it is taken back. */
export async function permissionStopped(ctx: MutationCtx, authorization: Doc<"paymentAuthorizations">): Promise<void> {
  if (!authorization.hold) return;
  const rows = await ctx.db
    .query("paymentHolds")
    .withIndex("by_authorization", (q) => q.eq("authorizationId", authorization._id))
    // The newest first: what is still to come. An old plan's first visits were collected long ago.
    .order("desc")
    .take(200);
  for (const row of rows) if (row.state !== "captured") await look(ctx, row._id);
}

/** The visit was moved, cancelled or finished. */
export async function visitChanged(ctx: MutationCtx, job: Pick<Doc<"jobs">, "_id" | "companyId">): Promise<void> {
  await followVisit(ctx, job._id);
  await markJob(ctx, job._id);
  const hold = await holdForJob(ctx, job);
  if (hold && hold.state !== "captured") await look(ctx, hold._id);
}
