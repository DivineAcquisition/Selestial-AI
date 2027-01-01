/**
 * Finance › Team Pay › contractor pay over Stripe Connect (docs/finance/connect-pay.md).
 *
 * The Pay run (convex/payRelease.ts) stays the one place pay is reviewed and approved. This carries an approved run's money:
 * one charge to the company's own bank, a wait until it has cleared and the bank's time to take it back has passed, one
 * transfer to each contractor from exactly that charge, and whatever wasn't used back to the company.
 *
 * One worker moves one run one step at a time (`step`): a mutation says what may be done and takes the run (`claim`), an
 * action asks Stripe once, and a mutation records the answer (`record`). A worker may die anywhere:
 *  - before a request is written down as asked, nothing was asked, and the step is simply taken again;
 *  - after it, Stripe is searched first. It is only asked again under the same key, within the day Stripe honors that key.
 * Contractors' pay is never taken back: if the bank takes the money after they were paid, the company owes it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx } from "./_generated/server";
import { areaBuilders, portalMutation, portalQuery } from "./lib/builders";
import { isVerified, isVerifiedAsOf } from "./lib/cleaners/portal";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { DAY, MINUTE } from "./lib/finance/achFunding";
import { achAlert, refuseImpersonation } from "./lib/finance/achRuns";
import { stopWords } from "./lib/finance/achWords";
import { requireFinance } from "./lib/finance/authority";
import { bankDaysAfter } from "./lib/finance/bankDays";
import { addFeesDue, bankRow, countMonth, expectedDates, feesOf, HOLD_BANK_DAYS, homeOf, livesHere, monthCovered, outCents, payeeRow, payoutMonth, placeOf, sameSetup, setAsideCents, usableBank, usablePayee, wentBack } from "./lib/finance/connectRuns";
import { REFUSED_CENTS, TAKEN_BACK_CENTS } from "./lib/finance/connectFees";
import { bankIsStopped, bankWords, bounceWords, payeeCanFinish, payeeWords } from "./lib/finance/connectWords";
import { modeHere, openKey, ownOpenTo, ownRow, payOpenTo, payPlace, payReady, paySending, placeWords } from "./lib/finance/ownStripe";
import { AchError } from "./lib/finance/stripeAch";
import * as stripe from "./lib/finance/stripeConnectPay";
import { appOrigin } from "./lib/invitations";
import { allow } from "./lib/rateLimit";
import { askAboutOwn, saveFunds } from "./ownStripe";
import { currentStripeAccount } from "./lib/finance/stripeState";
import { approvalProblem, notePartial, owedProblem, settleNotPaid, stopRun, undoUnsent, withState } from "./payRelease";

const { ownerMutation, ownerQuery } = areaBuilders("finance");
const SYSTEM: Actor = { kind: "system" };
const HOUR = 60 * MINUTE;
type Batch = Doc<"payReleaseBatches">;
type Payment = Doc<"teamPayments">;
type Collection = NonNullable<Batch["collection"]>;

// ── The company's bank ───────────────────────────────────────────────────────────────────────────

/** The two things to set up, what is true of each now, and the one next thing to do. */
export const setup = ownerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    if (ctx.support) throw userError("Selestial Support can't open a company's bank setup. The Owner can.", "not_allowed");
    const found = await payPlace(ctx, ctx.companyId);
    const own = ownOpenTo(ctx.companyId);
    // Its own account may still be to connect, or need something in Stripe: the page is where that is put right.
    if (!payOpenTo(ctx.companyId) || (!own && !found.ok)) return { open: false as const, words: placeWords(found.ok ? "not_open" : found.problem) };
    const account = own ? await ownRow(ctx, ctx.companyId) : null;
    const cards = own ? await currentStripeAccount(ctx, ctx.companyId) : null;
    const place = found.ok ? found.platform : { own, mode: modeHere(), account: account?.account ?? "", maxRunCents: 0 };
    const { mode, maxRunCents } = place;
    const row = own ? null : await bankRow(ctx, ctx.companyId);
    const bank = own ? (found.ok ? { ok: true as const, bank: { name: "Stripe key", last4: account!.hint, addedAt: account!.connectedAt } } : { ok: false as const, code: found.problem }) : usableBank(row, mode);
    const page = row?.mode === mode && row.page && (row.page.expiresAt ?? 0) > args.asOf ? row.page : null;
    const cleaners = (await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(500)).filter((c) => c.engagement === "contractor" && c.status !== "ended");
    const month = payoutMonth(expectedDates(args.asOf).pays);
    const contractors = [];
    for (const cleaner of cleaners) {
      const theirs = await payeeRow(ctx, ctx.companyId, cleaner._id);
      const payee = usablePayee(cleaner, theirs, place);
      contractors.push({ cleanerId: cleaner._id, name: cleaner.name, ready: payee.ok, /** Their $2 for the month a run now would pay in is still to come. */ firstThisMonth: !own && !(await monthCovered(ctx, theirs, month, args.asOf)), bank: payee.ok ? `Bank ending ${payee.last4}` : null, /** Their link would help: they aren't ready, and can finish it themselves. */ canFinish: !payee.ok && payeeCanFinish(payee.code), ...(payee.ok ? { words: "Set up by them on Stripe.", next: null } : payeeWords(payee.code)) });
    }
    contractors.sort((a, b) => Number(a.ready) - Number(b.ready) || a.name.localeCompare(b.name));
    return {
      open: true as const,
      sandbox: mode === "test",
      sending: paySending(place),
      /** The company's own Stripe account, where that is what pays. `bank` then says whether it can be used, in the same words. */
      own: own ? { /** The company's own account its customers pay into, when that is one it opened itself: the same one can pay contractors. */ cards: cards?.controlled === false && cards.status !== "disconnected" ? cards.businessName ?? "your Stripe account" : null, connected: account !== null, hint: account?.hint ?? null, connectedAt: account?.connectedAt ?? null, checking: account?.status === "checking", availableCents: found.ok ? account!.availableCents ?? null : null, checkedAt: account?.checkedAt ?? null } : null,
      ready: bank.ok && contractors.some((c) => c.ready),
      bank: bank.ok ? { ok: true as const, name: bank.bank.name, last4: bank.bank.last4, addedAt: bank.bank.addedAt } : { ok: false as const, code: bank.code, ...(own ? placeWords(bank.code) : bankWords(bank.code)), owedCents: row?.owedCents ?? null },
      feesDueCents: row?.mode === mode ? row.feesDueCents ?? 0 : 0,
      /** Stripe's own page, once it is ready to open. `opening` while Stripe is being asked for it. */
      page: page?.url ? { url: page.url } : null,
      opening: page !== null && !page.url,
      contractors,
      runLimitCents: maxRunCents,
    };
  },
});

/** Opens Stripe's page for the company's bank. The bank in use now stays in use until another is finished there. */
export const openBank = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "initiate_payments");
    refuseImpersonation(ctx.identity);
    if (ctx.support) throw userError("Only the Owner can connect the company's bank.", "not_allowed");
    const found = await payPlace(ctx, ctx.companyId);
    if (!found.ok || found.platform.own) throw userError(ownOpenTo(ctx.companyId) ? "Your company pays from its own Stripe account." : "Bank transfers aren't open for your company yet.");
    if (!(await allow(ctx, `connect_bank:${ctx.companyId}`, 8, HOUR))) throw userError("Opened several times just now. Try again in an hour.");
    const now = Date.now();
    const { mode } = found.platform;
    const row = await bankRow(ctx, ctx.companyId);
    const kept = row?.mode === mode ? row : null;
    const page = { openedBy: ctx.member._id, expiresAt: now + 5 * MINUTE };
    const attempt = (row?.attempt ?? 0) + 1;
    if (kept) await ctx.db.patch(kept._id, { page, attempt, updatedAt: now, ...(kept.bank ? {} : { problem: undefined }) });
    // A bank from test mode is never carried into real pay: it starts again. Real records are never replaced by test ones.
    else if (row?.mode === "live") throw userError("Bank transfers aren't open for your company right now.");
    else if (row) await ctx.db.replace(row._id, { companyId: ctx.companyId, mode, status: "choosing", page, attempt, updatedAt: now });
    else await ctx.db.insert("connectBanks", { companyId: ctx.companyId, mode, status: "choosing", page, attempt, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.connectPay.bankPage, { companyId: ctx.companyId, attempt });
    return null;
  },
});

export const bankFacts = internalQuery({
  args: { companyId: v.id("companies"), attempt: v.optional(v.number()) },
  handler: async (ctx, { companyId, attempt }) => {
    const row = await bankRow(ctx, companyId);
    const company = await ctx.db.get(companyId);
    return row && company && (attempt === undefined || row.attempt === attempt) ? { name: company.name, mode: row.mode, attempt: row.attempt, customer: row.customer ?? null, session: row.page?.session ?? null } : null;
  },
});

export const bankPage = internalAction({
  args: { companyId: v.id("companies"), attempt: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const facts = await ctx.runQuery(internal.connectPay.bankFacts, args);
    const origin = appOrigin();
    if (!facts) return;
    const save = (answer: { customer?: string; session?: string; url?: string; expiresAt?: number; problem?: string }) => ctx.runMutation(internal.connectPay.saveBankPage, { ...args, ...answer });
    try {
      if (!origin) return void (await save({ problem: "unreachable" }));
      const customer = facts.customer ?? (await stripe.createCustomer({ company: args.companyId, name: facts.name }));
      if (!facts.customer) await save({ customer });
      const page = await stripe.openBankPage({ company: args.companyId, customer, attempt: args.attempt, back: `${origin}/app/finance?tab=team-pay&view=run` });
      await save({ customer, ...page });
    } catch {
      await save({ problem: "unreachable" });
    }
  },
});

export const saveBankPage = internalMutation({
  args: { companyId: v.id("companies"), attempt: v.number(), customer: v.optional(v.string()), session: v.optional(v.string()), url: v.optional(v.string()), expiresAt: v.optional(v.number()), problem: v.optional(v.string()) },
  handler: async (ctx, { companyId, attempt, customer, session, url, expiresAt, problem }) => {
    const row = await bankRow(ctx, companyId);
    if (!row?.page || row.attempt !== attempt) return;
    const page = problem ? undefined : session ? { ...row.page, session, url, expiresAt } : row.page;
    await ctx.db.patch(row._id, { ...(customer ? { customer } : {}), page, ...(problem && !row.bank ? { problem } : {}), updatedAt: Date.now() });
  },
});

/** Back from Stripe's page: Stripe is asked what was chosen. The return itself proves nothing. */
export const checkBank = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    if (!(await allow(ctx, `connect_check:${ctx.companyId}`, 30, 5 * MINUTE))) return null;
    if (ownOpenTo(ctx.companyId)) await askAboutOwn(ctx, ctx.companyId);
    else await ctx.scheduler.runAfter(0, internal.connectPay.readBank, { companyId: ctx.companyId });
    await ctx.scheduler.runAfter(0, internal.connectPay.readPayees, { companyId: ctx.companyId });
    return null;
  },
});

export const readBank = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, { companyId }): Promise<void> => {
    const facts = await ctx.runQuery(internal.connectPay.bankFacts, { companyId });
    if (!facts?.customer || !facts.session) return;
    const chosen = await stripe.chosenBank({ company: companyId, customer: facts.customer, session: facts.session, mode: facts.mode }).catch(() => null);
    if (chosen) await ctx.runMutation(internal.connectPay.saveBank, { companyId, attempt: facts.attempt, session: facts.session, answer: chosen });
  },
});

export const saveBank = internalMutation({
  args: { companyId: v.id("companies"), attempt: v.number(), session: v.string(), answer: v.union(v.object({ ok: v.literal(true), value: v.object({ bank: v.string(), mandate: v.string(), last4: v.string(), name: v.string() }) }), v.object({ ok: v.literal(false), code: v.string() })) },
  handler: async (ctx, { companyId, attempt, session, answer }) => {
    const row = await bankRow(ctx, companyId);
    // Another page was opened since, or this one was already read.
    if (!row || row.attempt !== attempt || row.page?.session !== session) return;
    const now = Date.now();
    if (!answer.ok) return void (await ctx.db.patch(row._id, { page: undefined, updatedAt: now, ...(row.bank ? {} : { problem: answer.code }) }));
    const { bank: id, ...bank } = answer.value;
    await ctx.db.patch(row._id, { bank: { id, ...bank, addedBy: row.page.openedBy, addedAt: now }, status: "ready", problem: undefined, page: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId, type: "team_pay.bank_connected", actor: { kind: "member", memberId: row.page.openedBy }, subject: { table: "companies", id: companyId }, data: { last4: bank.last4, mode: row.mode } });
  },
});

/** Stops charging this bank. A run already charged carries on; one still scheduled stops, because its bank is gone. */
export const removeBank = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "initiate_payments");
    refuseImpersonation(ctx.identity);
    const row = await bankRow(ctx, ctx.companyId);
    if (!row?.bank) return null;
    await ctx.db.patch(row._id, { bank: undefined, page: undefined, status: "choosing", problem: undefined, attempt: row.attempt + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.bank_removed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { last4: row.bank.last4 } });
    return null;
  },
});

/** For an operator, once a company has made good what its bank took back (docs/finance/connect-pay.md). Moves no money. */
export const settleOwed = internalMutation({
  args: { companyId: v.id("companies"), cents: v.number(), evidence: v.string() },
  handler: async (ctx, args) => {
    const row = await bankRow(ctx, args.companyId);
    if (!row?.owedCents || row.owedCents !== args.cents) throw userError("That isn't the amount this company owes.");
    if (args.evidence.trim().length < 20) throw userError("Say how and when it was settled, and the reference.");
    await ctx.db.patch(row._id, { owedCents: undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: args.companyId, type: "team_pay.owed_settled", actor: SYSTEM, subject: { table: "companies", id: args.companyId }, data: { cents: args.cents, evidence: args.evidence.trim().slice(0, 300) } });
    return null;
  },
});

/** For an operator, once money a run didn't use was returned to the company by hand, because Stripe wouldn't. Moves no money. */
export const settleReturn = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), cents: v.number(), evidence: v.string() },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    const c = batch?.collection;
    if (!batch || c?.state !== "returning" || c.returned?.state !== "failed" || c.returned.cents !== args.cents) throw userError("That isn't an amount this run still has to return.");
    if (args.evidence.trim().length < 20) throw userError("Say how and when it was returned, and the reference.");
    await ctx.db.patch(batch._id, { collection: { ...c, state: "done", returned: { ...c.returned, state: "succeeded", ref: "by_hand" }, nextAt: Date.now() + DAY, leaseUntil: 0 } });
    await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.returned_by_hand", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId: batch._id, cents: args.cents, evidence: args.evidence.trim().slice(0, 300) } });
    return null;
  },
});

// ── A contractor's own payout account ────────────────────────────────────────────────────────────

/** Whether they can be paid to their bank, on their own link, once a code has unlocked their pay. Null when it isn't for them. */
export const payoutSetup = portalQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const found = await payPlace(ctx, ctx.companyId);
    if (ctx.linkState !== "active" || ctx.cleaner?.engagement !== "contractor" || !isVerifiedAsOf(ctx.link, args.asOf) || !found.ok) return null;
    const row = await payeeRow(ctx, ctx.companyId, ctx.cleaner._id);
    const payee = usablePayee(ctx.cleaner, row, found.platform);
    const page = row && livesHere(row, found.platform) && row.page && row.page.expiresAt > Math.max(args.asOf, Date.now()) ? row.page.url : null;
    return { ready: payee.ok, last4: payee.ok ? payee.last4 : null, started: !payee.ok && payee.code !== "payee_none" && payee.code !== "payee_mode" && payee.code !== "payee_moved", refused: !payee.ok && payee.code === "payee_rejected", url: page, sandbox: found.platform.mode === "test" };
  },
});

/** Opens Stripe's page for this contractor's own bank and identity. The code that unlocks their pay is needed first, so a forwarded link can't redirect it. */
export const startPayoutSetup = portalMutation({
  action: "set_payout",
  args: {},
  handler: async (ctx) => {
    const found = await payPlace(ctx, ctx.companyId);
    if (!ctx.cleaner || ctx.cleaner.engagement !== "contractor" || !found.ok) throw userError("Payout setup isn't available here. Ask the office how you're paid.");
    const now = Date.now();
    if (!isVerified(ctx.link, now)) throw userError("Unlock your pay with a code first.", "not_allowed");
    if (!(await allow(ctx, `connect_payee:${ctx.cleaner._id}`, 10, HOUR))) throw userError("Opened several times just now. Try again in an hour.");
    const row = await payeeRow(ctx, ctx.companyId, ctx.cleaner._id);
    const fresh = { companyId: ctx.companyId, cleanerId: ctx.cleaner._id, mode: found.platform.mode, home: homeOf(found.platform), status: "started" as const, askedAt: now };
    if (!row) await ctx.db.insert("connectPayees", fresh);
    // Made in another Stripe account, or in test mode: it can't be paid from here, so it starts again.
    else if (!livesHere(row, found.platform)) await ctx.db.replace(row._id, fresh);
    else await ctx.db.patch(row._id, { page: undefined, askedAt: now });
    await ctx.scheduler.runAfter(0, internal.connectPay.payeePage, { companyId: ctx.companyId, cleanerId: ctx.cleaner._id });
    return null;
  },
});

/** They came back from Stripe, or opened the page again: Stripe is asked where they stand. */
export const checkPayoutSetup = portalMutation({
  action: "set_payout",
  args: {},
  handler: async (ctx) => {
    if (!ctx.cleaner || !isVerified(ctx.link, Date.now()) || !(await allow(ctx, `connect_payee_check:${ctx.cleaner._id}`, 30, 5 * MINUTE))) return null;
    await ctx.scheduler.runAfter(0, internal.connectPay.readPayees, { companyId: ctx.companyId, cleanerId: ctx.cleaner._id });
    return null;
  },
});

export const payeesToRead = internalQuery({
  args: { companyId: v.id("companies"), cleanerId: v.optional(v.id("cleaners")) },
  handler: async (ctx, { companyId, cleanerId }) => {
    const found = await payPlace(ctx, companyId);
    const rows = cleanerId ? [await payeeRow(ctx, companyId, cleanerId)] : await ctx.db.query("connectPayees").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId)).take(300);
    return rows.flatMap((r) => (r?.account && found.ok && livesHere(r, found.platform) ? [{ cleanerId: r.cleanerId, account: r.account, ready: r.status === "ready" }] : []));
  },
});

export const payeePage = internalAction({
  args: { companyId: v.id("companies"), cleanerId: v.id("cleaners") },
  handler: async (ctx, args): Promise<void> => {
    const origin = appOrigin();
    if (!origin) return;
    const known: { account: string; ready: boolean }[] = await ctx.runQuery(internal.connectPay.payeesToRead, args);
    const at = await wayIn(ctx, args.companyId);
    if (!at) return;
    try {
      const account = known[0]?.account ?? (await stripe.createPayee({ company: args.companyId, cleaner: args.cleanerId }, at.via));
      if (!known[0]) await ctx.runMutation(internal.connectPay.savePayee, { ...args, account });
      // Stripe's own sign-in needs nothing more from the company's key.
      const page = known[0]?.ready ? (at.via ? { url: stripe.EXPRESS_LOGIN, expiresAt: Date.now() + 5 * MINUTE } : await stripe.openPayeeAccount(account)) : await stripe.openPayeePage({ account, back: `${origin}/c/payouts` }, at.via);
      await ctx.runMutation(internal.connectPay.savePayee, { ...args, account, page });
    } catch (error) {
      // The company's own Stripe account is in the way: its Owner is told what to do there.
      await tellIfKey(ctx, args.companyId, at, error);
      // Nothing is shown as ready. They press the button again, which asks for the same account under the same key.
    }
  },
});

const payeeAnswer = v.union(v.object({ ok: v.literal(true), last4: v.string() }), v.object({ ok: v.literal(false), code: v.string() }));

export const savePayee = internalMutation({
  args: { companyId: v.id("companies"), cleanerId: v.id("cleaners"), account: v.string(), page: v.optional(v.object({ url: v.string(), expiresAt: v.number() })), answer: v.optional(payeeAnswer) },
  handler: async (ctx, { companyId, cleanerId, account, page, answer }) => storePayee(ctx, companyId, cleanerId, account, answer, page),
});

async function storePayee(ctx: MutationCtx, companyId: Id<"companies">, cleanerId: Id<"cleaners">, account: string, answer?: stripe.Payee, page?: { url: string; expiresAt: number }) {
  const row = await payeeRow(ctx, companyId, cleanerId);
  // An account once theirs is never swapped for another by an answer that came late.
  if (!row || (row.account && row.account !== account)) return;
  await ctx.db.patch(row._id, {
    account, ...(page ? { page } : {}),
    ...(answer ? { checkedAt: Date.now(), ...(answer.ok ? { status: "ready" as const, last4: answer.last4, code: undefined, page: undefined } : { status: answer.code === "payee_unfinished" ? ("started" as const) : ("blocked" as const), code: answer.code, last4: undefined }) } : {}),
  });
}

export const readPayees = internalAction({
  args: { companyId: v.id("companies"), cleanerId: v.optional(v.id("cleaners")) },
  handler: async (ctx, args): Promise<void> => {
    const rows = await ctx.runQuery(internal.connectPay.payeesToRead, args);
    const at = rows.length ? await wayIn(ctx, args.companyId) : null;
    if (at) for (const r of await askPayees(args.companyId, rows, at.via)) if (r.answer) await ctx.runMutation(internal.connectPay.savePayee, { companyId: args.companyId, cleanerId: r.cleanerId, account: r.account, answer: r.answer });
  },
});

type WayIn = { via: undefined } | { via: string; account: string; attempt: number };
/**
 * How this company's Stripe is asked: with its own key, or (undefined) with Selestial's. `own` is what a run was approved
 * with; without one, what is open to the company now. Null when it is its own and there is no key to open: never Selestial's instead.
 */
async function wayIn(ctx: Pick<ActionCtx, "runQuery">, companyId: Id<"companies">, own?: boolean): Promise<WayIn | null> {
  if (own === false) return { via: undefined };
  const { open, row } = await ctx.runQuery(internal.ownStripe.sealed, { companyId });
  if (!(own ?? open)) return { via: undefined };
  const via = row ? await openKey(row) : null;
  return row && via ? { via, account: row.account, attempt: row.attempt } : null;
}
/** Tells the Owner when Stripe refused the company's key itself. Only about the key that was used: a newer one is untouched. */
async function tellIfKey(ctx: Pick<ActionCtx, "runMutation">, companyId: Id<"companies">, at: WayIn, error: unknown): Promise<null> {
  if (at.via) await ctx.runMutation(internal.ownStripe.keyFailed, { companyId, account: at.account, attempt: at.attempt, code: codeOf(error) });
  return null;
}
const codeOf = (error: unknown): string | null => (error instanceof AchError && error.kind === "refused" ? error.code : null);

/** Asks Stripe about several contractors, a few at a time. Null where Stripe didn't answer. */
async function askPayees(company: Id<"companies">, rows: readonly { cleanerId: Id<"cleaners">; account: string }[], via?: string) {
  const out = [];
  for (let i = 0; i < rows.length; i += 5) out.push(...(await Promise.all(rows.slice(i, i + 5).map(async (r) => ({ ...r, answer: await stripe.readPayee({ company, cleaner: r.cleanerId, account: r.account }, via).catch(() => null) })))));
  return out;
}

// ── Carrying one run ─────────────────────────────────────────────────────────────────────────────

const LEASE = 2 * MINUTE;
/** Stripe keeps a request's key for at least a day. Past this, it is only ever searched, never asked again. */
const ASK_FOR = 20 * HOUR;
/** A business bank has two days to take a charge back, but a late one can still come. It is looked for this long. */
const WATCH_FOR = 65 * DAY;
/** Nothing more to look at. Far enough off that a run left at it is never picked up again. */
const NEVER = Date.UTC(9999, 0, 1);

type Paying = stripe.Pay & { paymentId: Id<"teamPayments">; cleanerId: Id<"cleaners"> };
type Work = { token: number; t: stripe.Collect; /** From the company's own Stripe balance, with its own key. */ own: boolean } & (
  | { do: "start"; payees: { cleanerId: Id<"cleaners">; account: string }[] }
  | { do: "collect"; askedAt: number; ask: boolean; giveUp: boolean }
  | { do: "read"; intent: string; paid: Paying[] }
  | { do: "watch"; paid: Paying[] }
  | { do: "pay"; intent: string; pay: Paying; again: boolean; ask: boolean; giveUp: boolean }
  | { do: "return"; intent: string; back: stripe.Return; first: boolean; ask: boolean; giveUp: boolean }
);
type Todo = Work extends infer W ? (W extends Work ? Omit<W, "token" | "t" | "own"> : never) : never;

const collectOf = (batch: Batch, c: Collection): stripe.Collect => ({ company: batch.companyId, run: batch._id, customer: c.customer ?? "", bank: c.bank ?? "", mandate: c.mandate ?? "", cents: c.cents, mode: c.mode });
const payOf = (batch: Batch, c: Collection, p: Payment): Paying => ({ company: batch.companyId, run: batch._id, key: p.provider!.operationKey, account: p.provider!.connect!.account, charge: c.own ? null : c.charge!, cents: p.amountCents, mode: c.mode, paymentId: p._id, cleanerId: p.cleanerId });
async function paymentsOf(ctx: MutationCtx, batch: Batch): Promise<Payment[]> {
  const rows = [];
  for (const r of batch.recipients) rows.push((await ctx.db.get(r.paymentId))!);
  return rows;
}
/** What must still be true before the company's bank is charged: Selestial's setup, the approval, the bank, and everyone in the run. */
async function startProblem(ctx: MutationCtx, batch: Batch, c: Collection): Promise<string | null> {
  const ready = await payReady(ctx, batch.companyId);
  if (!ready.ok) return ready.problem === "sending_off" || ["key_refused", "key_permissions", "connect_off", "connect_profile"].includes(ready.problem) ? ready.problem : "setup_changed";
  if (!(await sameSetup(ctx, batch.companyId, c))) return "setup_changed";
  if (c.cents !== batch.totalCents + feesOf(c) || c.cents > ready.platform.maxRunCents) return "over_limit";
  const problem = await approvalProblem(ctx, batch);
  if (problem) return problem;
  if (!c.own) {
    const bank = usableBank(await bankRow(ctx, batch.companyId), c.mode);
    if (!bank.ok) return bank.code;
    if (bank.bank.id !== c.bank || bank.bank.mandate !== c.mandate || bank.bank.customer !== c.customer) return "bank_changed";
  }
  for (const p of await paymentsOf(ctx, batch)) {
    const code = await payProblem(ctx, p, batch, c);
    if (code) return code;
  }
  return null;
}

/** What must still be true of one contractor: what was approved, no pause since, and the same payout account, ready. */
const payProblem = (ctx: MutationCtx, p: Payment, batch: Batch, c: Collection) =>
  owedProblem(ctx, p, batch, async (cleaner) => {
    const payee = usablePayee(cleaner, await payeeRow(ctx, p.companyId, p.cleanerId), placeOf(c));
    return payee.ok ? (payee.account === p.provider?.connect?.account ? null : "payee_changed") : payee.code;
  });

/** Says what this run needs next and takes it, so nobody else can. Null when there is nothing to do yet. */
export const claim = internalMutation({
  args: { batchId: v.id("payReleaseBatches") },
  handler: async (ctx, { batchId }): Promise<Work | null> => {
    const batch = await ctx.db.get(batchId);
    const c = batch?.collection;
    const now = Date.now();
    if (!batch || !c || c.leaseUntil > now || c.nextAt > now) return null;
    const wait = async (ms: number, change: Partial<Collection> = {}) => {
      await ctx.db.patch(batchId, { collection: { ...c, ...change, nextAt: now + ms } });
      await ctx.scheduler.runAfter(ms, internal.connectPay.step, { batchId });
      return null;
    };
    const take = async (todo: Todo, change: Partial<Collection> = {}): Promise<Work> => {
      const token = c.token + 1;
      await ctx.db.patch(batchId, { collection: { ...c, ...change, token, leaseUntil: now + LEASE, nextAt: now + LEASE } });
      // If this worker dies, the run is picked up again from what was written down. Harmless when it didn't.
      await ctx.scheduler.runAfter(LEASE + 1000, internal.connectPay.step, { batchId });
      return { ...todo, token, t: collectOf(batch, c), own: c.own === true } as Work;
    };
    if (c.state === "ready") {
      if (batch.status !== "scheduled" || batch.scheduledFor > now) return null;
      // Its Stripe account is being asked about, or didn't answer. That passes: the run waits for it, until its hour is up.
      const place = c.own ? await payReady(ctx, batch.companyId) : null;
      const unsure = place?.ok === false && ["own_checking", "own_unreachable"].includes(place.problem);
      const problem = unsure ? await approvalProblem(ctx, batch) : await startProblem(ctx, batch, c);
      if (!problem && unsure) {
        await askAboutOwn(ctx, batch.companyId, "own_unreachable");
        return wait(2 * MINUTE);
      }
      if (problem) {
        await stopRun(ctx, batch, problem);
        return null;
      }
      // One at a time from one balance: the next run sees what the last one left.
      if (c.own && (await othersGoing(ctx, batch, now))) return wait(MINUTE);
      return take({ do: "start", payees: (await paymentsOf(ctx, batch)).map((p) => ({ cleanerId: p.cleanerId, account: p.provider!.connect!.account })) });
    }
    if (c.state === "failed") return null;
    const over = c.state === "done" && (c.bounced || now - (c.clearedAt ?? now) > WATCH_FOR);
    if (over) {
      await ctx.db.patch(batchId, { collection: { ...c, nextAt: NEVER } });
      return null;
    }
    // The account this run's money is in can't be reached with what is set up now. Nothing is guessed; it waits.
    if (!(await sameSetup(ctx, batch.companyId, c))) {
      if (c.own) await askAboutOwn(ctx, batch.companyId, "own_unreachable");
      return wait(c.state === "done" ? DAY : HOUR);
    }
    const sending = paySending({ own: c.own === true, mode: c.mode });
    const since = (at: number) => ({ ask: sending, giveUp: now - at > ASK_FOR });
    if (c.state === "asked") {
      // Asked, with no answer. It is only asked again while the Owner still wants it and that bank is still theirs to charge:
      // otherwise Stripe is only searched, so a charge that was made is found and given back.
      const bank = usableBank(await bankRow(ctx, batch.companyId), c.mode);
      const wanted = !batch.undo && bank.ok && bank.bank.id === c.bank;
      const { ask, giveUp } = since(c.askedAt!);
      return take({ do: "collect", askedAt: c.askedAt!, ask: ask && wanted, giveUp });
    }
    if (c.state === "processing" || c.state === "held") return take({ do: "read", intent: c.intent!, paid: [] });
    const payments = await paymentsOf(ctx, batch);
    const watch = () => {
      const paid = payments.filter((p) => p.provider?.ref && p.provider.state !== "returned").map((p) => payOf(batch, c, p));
      return take(c.own ? { do: "watch", paid } : { do: "read", intent: c.intent!, paid });
    };
    if (c.state === "returning") {
      const back = c.returned!;
      // A person has to return it now. The charge is still watched: a bank that takes it back changes who is owed.
      if (back.state === "failed") return watch();
      const first = back.askedAt === undefined;
      if (first && !sending) return wait(HOUR);
      return take({ do: "return", intent: c.intent!, back: { run: batchId, n: back.n, intent: c.intent!, cents: back.cents }, first, ...since(back.askedAt ?? now) }, { returned: { ...back, askedAt: back.askedAt ?? now } });
    }
    if (c.state === "done") return watch();

    // paying: first the one whose answer was lost, then the next in line.
    const lost = payments.find((p) => p.provider!.state === "uncertain" && !p.provider!.ref);
    if (lost) return take({ do: "pay", intent: c.intent ?? "", pay: payOf(batch, c, lost), again: true, ask: sending && !c.bounced, giveUp: now - lost.provider!.submittedAt! > ASK_FOR });
    const next = payments.find((p) => p.provider!.state === "reserved");
    if (next) {
      // Canceled, and being put back a few at a time: nothing more is paid from it.
      if (batch.undo) return wait(MINUTE);
      if (!sending) return wait(HOUR);
      const code = await payProblem(ctx, next, batch, c);
      if (!code) return take({ do: "pay", intent: c.intent ?? "", pay: payOf(batch, c, next), again: false, ask: true, giveUp: false });
      await leaveOut(ctx, batch, next, code);
      return wait(0);
    }
    const left = c.cents - feesOf(c) - outCents(payments) - wentBack(c);
    // What a run from the company's own balance didn't pay never left it.
    if (left > 0 && !c.bounced && !c.own) return wait(0, { state: "returning", returnedBefore: wentBack(c), returned: { n: (c.returned?.n ?? 0) + 1, cents: left, at: now, state: "asked" } });
    return wait(DAY, { state: "done" });
  },
});

async function leaveOut(ctx: MutationCtx, batch: Batch, p: Payment, code: string) {
  await settleNotPaid(ctx, p._id, "failed", `${stopWords(code).words} Not sent.`, SYSTEM, code);
  await notePartial(ctx, batch._id);
}

/** Whether another run from the same balance is still going out, or began since `since`: what this one was told is there may be gone. */
async function othersGoing(ctx: MutationCtx, batch: Batch, since: number): Promise<boolean> {
  const rows = await ctx.db.query("payReleaseBatches").withIndex("by_company_status", (q) => q.eq("companyId", batch.companyId).eq("status", "submitted").gte("scheduledFor", Date.now() - 40 * DAY)).collect();
  return rows.some((b) => b._id !== batch._id && b.collection?.own && (b.collection.state === "paying" || (b.startedAt ?? 0) >= since));
}

/** Whether this worker still has the run: a later one, or one that took too long, makes its answer worthless. */
const holding = (batch: Batch | null, token: number): batch is Batch & { collection: Collection } => batch?.collection?.token === token && batch.collection.leaseUntil > Date.now();

/** The last check before the bank is charged, in the transaction that writes down that it was asked. */
export const authorizeCharge = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), token: v.number(), payees: v.array(v.object({ cleanerId: v.id("cleaners"), account: v.string(), answer: v.union(v.null(), payeeAnswer) })), /** Whether the account keeps its balance until someone sends it on. Null: Stripe didn't say. */ manual: v.union(v.boolean(), v.null()) },
  handler: async (ctx, args): Promise<boolean> => {
    const batch = await ctx.db.get(args.batchId);
    if (!holding(batch, args.token) || batch.collection.state !== "ready" || batch.status !== "scheduled") return false;
    const c = batch.collection;
    const now = Date.now();
    for (const r of args.payees) if (r.answer) await storePayee(ctx, batch.companyId, r.cleanerId, r.account, r.answer);
    const problem = (await startProblem(ctx, batch, c)) ?? (args.manual === false ? "payouts_automatic" : null);
    if (problem) {
      await stopRun(ctx, batch, problem);
      return false;
    }
    if (args.manual === null || args.payees.some((r) => !r.answer)) {
      // Stripe didn't answer about somebody, or about its own payouts. Nobody is charged on a guess: it is tried again until the run's hour is up.
      await ctx.db.patch(batch._id, { collection: { ...c, leaseUntil: 0, nextAt: now + 2 * MINUTE } });
      await ctx.scheduler.runAfter(2 * MINUTE, internal.connectPay.step, { batchId: batch._id });
      return false;
    }
    await ctx.db.patch(batch._id, { status: "submitted", startedAt: now, collection: { ...c, state: "asked", askedAt: now, leaseUntil: now + LEASE, nextAt: now + LEASE } });
    // The lease runs from now, so what picks the run up again if this worker dies does too.
    await ctx.scheduler.runAfter(LEASE + 1000, internal.connectPay.step, { batchId: batch._id });
    await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.bank_charged", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId: batch._id, cents: c.cents, last4: c.last4 } });
    return true;
  },
});

/**
 * The last check before a run is paid from the company's own balance. All of it has to be there: a run is never begun that is
 * known not to reach everyone in it.
 */
export const authorizeOwn = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), token: v.number(), payees: v.array(v.object({ cleanerId: v.id("cleaners"), account: v.string(), answer: v.union(v.null(), payeeAnswer) })), /** What Stripe says is there. Null: it didn't say. */ availableCents: v.union(v.number(), v.null()), askedAt: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const batch = await ctx.db.get(args.batchId);
    if (!holding(batch, args.token) || !batch.collection.own || batch.collection.state !== "ready" || batch.status !== "scheduled") return;
    const c = batch.collection;
    const now = Date.now();
    for (const r of args.payees) if (r.answer) await storePayee(ctx, batch.companyId, r.cleanerId, r.account, r.answer);
    if (args.availableCents !== null) await saveFunds(ctx, batch.companyId, c.stripeAccount, args.availableCents);
    const problem = (await startProblem(ctx, batch, c)) ?? (args.availableCents !== null && args.availableCents < c.cents ? "own_short" : null);
    if (problem) return void (await stopRun(ctx, batch, problem, problem === "own_short" ? c.cents - args.availableCents! : undefined));
    const later = async (ms: number) => {
      await ctx.db.patch(batch._id, { collection: { ...c, leaseUntil: 0, nextAt: now + ms } });
      await ctx.scheduler.runAfter(ms, internal.connectPay.step, { batchId: batch._id });
    };
    // Stripe didn't answer about the balance or about somebody. Nobody is paid on a guess: it is tried again until the run's hour is up.
    if (args.availableCents === null || args.payees.some((r) => !r.answer)) return later(2 * MINUTE);
    // Another run began on the same balance after it was read for this one.
    if (await othersGoing(ctx, batch, args.askedAt)) return later(MINUTE);
    await ctx.db.patch(batch._id, { status: "submitted", startedAt: now, collection: { ...c, state: "paying", askedAt: now, clearedAt: now, payFrom: now, leaseUntil: 0, nextAt: now } });
    await ctx.scheduler.runAfter(0, internal.connectPay.step, { batchId: batch._id });
    await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.own_started", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId: batch._id, cents: c.cents } });
  },
});

/** The last check before one contractor is paid, in the transaction that writes down that it was asked. */
export const authorizePay = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), token: v.number(), paymentId: v.id("teamPayments") },
  handler: async (ctx, args): Promise<boolean> => {
    const batch = await ctx.db.get(args.batchId);
    const p = await ctx.db.get(args.paymentId);
    if (!holding(batch, args.token) || batch.collection.state !== "paying" || batch.collection.bounced || !(await sameSetup(ctx, batch.companyId, batch.collection)) || !paySending({ own: batch.collection.own === true, mode: batch.collection.mode })) return false;
    if (batch.undo || p?.status !== "started" || p.provider?.adapter !== "stripe_connect" || p.provider.state !== "reserved") return false;
    const now = Date.now();
    await ctx.db.patch(p._id, { provider: withState(p, "uncertain", { submittedAt: now, achStatus: "Asked Stripe to pay it. Waiting for the answer." }), updatedAt: now });
    await ctx.db.patch(batch._id, { collection: { ...batch.collection, leaseUntil: now + LEASE, nextAt: now + LEASE } });
    await ctx.scheduler.runAfter(LEASE + 1000, internal.connectPay.step, { batchId: batch._id });
    return true;
  },
});

const chargeAnswer = v.object({ intent: v.string(), charge: v.union(v.string(), v.null()), state: v.union(v.literal("processing"), v.literal("cleared"), v.literal("bounced")), reason: v.optional(v.string()), availableOn: v.optional(v.number()), feeCents: v.optional(v.number()) });
const answerValidator = v.union(
  v.object({ kind: v.literal("charge"), charge: chargeAnswer, reversed: v.array(v.id("teamPayments")) }),
  v.object({ kind: v.literal("not_charged"), code: v.string() }),
  /** Which payments Stripe shows as taken back, for a run paid from the company's own balance. */
  v.object({ kind: v.literal("watched"), reversed: v.array(v.id("teamPayments")) }),
  v.object({ kind: v.literal("paid"), paymentId: v.id("teamPayments"), ref: v.string() }),
  v.object({ kind: v.literal("not_paid"), paymentId: v.id("teamPayments"), code: v.string() }),
  v.object({ kind: v.literal("returned"), ref: v.optional(v.string()), state: v.union(v.literal("pending"), v.literal("succeeded"), v.literal("failed")) }),
  /** It was asked for a day ago and Stripe's whole list shows it was never made, so it is asked for afresh. */
  v.object({ kind: v.literal("return_again") }),
  v.object({ kind: v.literal("unknown") }),
);
type Answer = typeof answerValidator.type;
const UNKNOWN: Answer = { kind: "unknown" };

/**
 * Asks for one thing at most once. `find` looks for it under its own key first when an earlier answer was lost, and again
 * after a refusal, which is believed only once Stripe's list shows nothing was made.
 */
async function once<R>(input: { find: () => Promise<R | null>; ask: () => Promise<R>; first: boolean; may: boolean; giveUp: boolean }): Promise<{ made: R } | { refused: string } | null> {
  try {
    if (!input.first) {
      const found = await input.find();
      if (found) return { made: found };
      if (input.giveUp) return { refused: "never_made" };
      if (!input.may) return null;
    }
    return { made: await input.ask() };
  } catch (error) {
    if (!(error instanceof AchError) || error.kind !== "refused") return null;
    const found = await input.find().catch(() => undefined);
    return found === undefined ? null : found ? { made: found } : { refused: error.code ?? "request" };
  }
}

/** Takes one run one step on. Every way a run moves goes through here. */
export const step = internalAction({
  args: { batchId: v.id("payReleaseBatches") },
  handler: async (ctx, { batchId }): Promise<void> => {
    const work: Work | null = await ctx.runMutation(internal.connectPay.claim, { batchId });
    if (!work) return;
    const { t, token } = work;
    const say = async (answer: Answer): Promise<void> => { await ctx.runMutation(internal.connectPay.record, { batchId, token, answer }); };
    const charging = async (first: boolean, askedAt: number, may: boolean, giveUp: boolean): Promise<Answer> => {
      const answer = await once({ find: () => stripe.findCollect(t, askedAt), ask: () => stripe.collect(t), first, may, giveUp });
      return !answer ? UNKNOWN : "made" in answer ? { kind: "charge", charge: answer.made, reversed: [] } : { kind: "not_charged", code: answer.refused === "never_made" ? "never_charged" : "charge_refused" };
    };
    const at = await wayIn(ctx, t.company as Id<"companies">, work.own);
    // Its key was taken away or can't be opened. Nothing is asked of any other account.
    if (!at) return say(UNKNOWN);
    const { via } = at;
    // Stripe refusing the company's own key is an answer, not a missing one: its Owner is told what to do, and the run waits for that.
    const keyless = (error: unknown) => tellIfKey(ctx, t.company as Id<"companies">, at, error);
    if (work.do === "start" && work.own) {
      const askedAt = Date.now();
      const [payees, availableCents] = await Promise.all([askPayees(t.company as Id<"companies">, work.payees, via), stripe.ownAvailable(via!).catch(keyless)]);
      return void (await ctx.runMutation(internal.connectPay.authorizeOwn, { batchId, token, payees, availableCents, askedAt }));
    }
    if (work.do === "watch") {
      const there = await stripe.findPaid(t.run, work.paid, via).catch(keyless);
      return say(there ? { kind: "watched", reversed: work.paid.filter((p) => (there.get(p.key)?.reversedCents ?? 0) >= p.cents).map((p) => p.paymentId) } : UNKNOWN);
    }
    if (work.do === "start") {
      const [payees, manual] = await Promise.all([askPayees(t.company as Id<"companies">, work.payees), stripe.payoutsAreManual().catch(() => null)]);
      if (await ctx.runMutation(internal.connectPay.authorizeCharge, { batchId, token, payees, manual })) await say(await charging(true, Date.now(), true, false));
      return;
    }
    if (work.do === "collect") return say(await charging(false, work.askedAt, work.ask, work.giveUp));
    if (work.do === "return") {
      const made = work.first ? null : await stripe.findReturn(work.back).catch(() => undefined);
      if (made === undefined) return say(UNKNOWN);
      if (made) return say({ kind: "returned", ...made });
      // The bank may have taken the money back meanwhile. Then there is nothing to return, and the company may owe.
      const charge = await stripe.readCollect(t, work.intent).catch(() => null);
      if (!charge) return say(UNKNOWN);
      if (charge.state === "bounced") return say({ kind: "charge", charge, reversed: [] });
      if (work.giveUp) return say({ kind: "return_again" });
      if (!work.ask) return say(UNKNOWN);
      const answer = await once({ find: () => stripe.findReturn(work.back), ask: () => stripe.giveBack(work.back), first: true, may: true, giveUp: false });
      return say(!answer ? UNKNOWN : "made" in answer ? { kind: "returned", ...answer.made } : { kind: "returned", state: "failed" });
    }
    // Everything else starts from whether the company's money is really there. From its own balance, Stripe itself refuses what isn't.
    const charge: stripe.Charge | null = work.own ? { intent: "", charge: null, state: "cleared" } : await stripe.readCollect(t, work.intent).catch(() => null);
    if (!charge) return say(UNKNOWN);
    if (work.do === "read") {
      const manual = await stripe.payoutsAreManual().catch(() => null);
      if (manual !== null) await ctx.runMutation(internal.connectPay.payoutsSeen, { batchId, manual });
      const there = work.paid.length && charge.state === "cleared" ? await stripe.findPaid(t.run, work.paid).catch(() => null) : null;
      return say({ kind: "charge", charge, reversed: work.paid.filter((p) => (there?.get(p.key)?.reversedCents ?? 0) >= p.cents).map((p) => p.paymentId) });
    }
    const { pay } = work;
    if (!work.again) {
      if (charge.state !== "cleared") return say({ kind: "charge", charge, reversed: [] });
      const payee = await stripe.readPayee({ company: pay.company, cleaner: pay.cleanerId, account: pay.account }, via).catch(keyless);
      if (!payee) return say(UNKNOWN);
      if (!payee.ok) return say({ kind: "not_paid", paymentId: pay.paymentId, code: payee.code });
      if (!(await ctx.runMutation(internal.connectPay.authorizePay, { batchId, token, paymentId: pay.paymentId }))) return say(UNKNOWN);
    }
    const answer = await once({ find: async () => (await stripe.findPaid(t.run, [pay], via)).get(pay.key) ?? null, ask: () => stripe.payFrom(pay, via), first: !work.again, may: work.ask && charge.state === "cleared", giveUp: work.giveUp || charge.state === "bounced" });
    // The key may not pay, and that isn't about this one person: the run waits for the Owner, and leaves nobody out.
    if (work.own && answer && "refused" in answer && answer.refused.startsWith("key_")) {
      await keyless(new AchError("refused", "The key was refused", answer.refused));
      return say(UNKNOWN);
    }
    return say(!answer ? UNKNOWN : "made" in answer ? { kind: "paid", paymentId: pay.paymentId, ref: answer.made.ref } : { kind: "not_paid", paymentId: pay.paymentId, code: work.own && answer.refused === "balance_insufficient" ? "own_ran_out" : "payout_refused" });
  },
});

/** Whether contractors' money that is waiting could leave by itself. Writes only what changed. */
export const payoutsSeen = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), manual: v.boolean() },
  handler: async (ctx, { batchId, manual }): Promise<void> => {
    const c = (await ctx.db.get(batchId))?.collection;
    // Only while money of theirs is on its way in or waiting. A finished run has nothing left to lose.
    const waiting = c !== undefined && ["processing", "held", "paying", "returning"].includes(c.state);
    if (c && (waiting || c.payoutsAutoAt !== undefined) && (manual || !waiting) === (c.payoutsAutoAt !== undefined)) await ctx.db.patch(batchId, { collection: { ...c, payoutsAutoAt: manual || !waiting ? undefined : Date.now() } });
  },
});

/** How much of Selestial's own Stripe balance is contractors' money. Zero where contractor pay has an account of its own. */
export const setAside = internalQuery({ args: {}, handler: (ctx): Promise<number> => setAsideCents(ctx) });

/** Which of these charges were for contractor pay. They are no income of Selestial's, and no plan payment was disputed. */
export const contractorCharges = internalQuery({
  args: { charges: v.array(v.string()) },
  handler: async (ctx, args): Promise<string[]> => {
    const out: string[] = [];
    for (const id of new Set(args.charges)) if (await ctx.db.query("payReleaseBatches").withIndex("by_charge", (q) => q.eq("collection.charge", id)).first()) out.push(id);
    return out;
  },
});

/** Writes down what Stripe said, once, and says when to look again. */
export const record = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), token: v.number(), answer: answerValidator },
  handler: async (ctx, { batchId, token, answer: said }): Promise<void> => {
    const batch = await ctx.db.get(batchId);
    if (!batch?.collection || batch.collection.token !== token) return;
    const c = batch.collection;
    // The key was changed while Stripe was being asked: whichever account answered, it is asked again in the right one.
    const answer: Answer = (await sameSetup(ctx, batch.companyId, c)) ? said : UNKNOWN;
    const now = Date.now();
    const go = async (ms: number, change: Partial<Collection> = {}) => {
      const latest = (await ctx.db.get(batchId))!.collection!;
      await ctx.db.patch(batchId, { collection: { ...latest, checkedAt: now, ...change, leaseUntil: 0, nextAt: now + ms } });
      await ctx.scheduler.runAfter(ms, internal.connectPay.step, { batchId });
    };
    switch (answer.kind) {
      case "unknown": {
        const since = now - (c.state === "asked" ? c.askedAt! : (c.checkedAt ?? now));
        if (c.state === "asked" && since > 30 * MINUTE) await achAlert(ctx, batch.companyId, `run:${batchId}:charge_unknown`, "A pay run is waiting for Stripe", "Stripe hasn't confirmed the charge to your bank. Selestial keeps looking for it and never charges you twice.");
        return go(since > HOUR ? HOUR : 5 * MINUTE, { checkedAt: c.checkedAt });
      }
      case "watched": {
        for (const paymentId of answer.reversed) await takenBack(ctx, batch, paymentId);
        return go(now - (c.clearedAt ?? now) < 10 * DAY ? DAY : 7 * DAY);
      }
      case "return_again":
        return go(0, { returned: { ...c.returned!, n: c.returned!.n + 1, askedAt: undefined } });
      case "not_charged":
        await ctx.db.patch(batchId, { collection: { ...c, state: "failed", leaseUntil: 0, checkedAt: now } });
        await addFeesDue(ctx, batch.companyId, c.fee.dueCents);
        // Canceled by the Owner already: everyone is owed again, and now it is certain the bank wasn't charged.
        if (batch.undo) return;
        return stopRun(ctx, (await ctx.db.get(batchId))!, answer.code);
      case "charge": {
        const { charge, reversed } = answer;
        if (c.intent && c.intent !== charge.intent) return go(HOUR);
        const known = { intent: charge.intent, ...(charge.charge ? { charge: charge.charge } : {}), ...(charge.feeCents !== undefined ? { feeCents: charge.feeCents } : {}) };
        if (charge.state === "bounced") return bounce(ctx, batch, { ...c, ...known }, charge.reason ?? "bank_refused", go);
        if (charge.state === "processing") return go(now - (c.askedAt ?? now) < 10 * MINUTE ? MINUTE : 6 * HOUR, { ...known, state: c.state === "asked" ? "processing" : c.state });
        if (c.state === "asked" || c.state === "processing") {
          const payFrom = Math.max(bankDaysAfter(now, HOLD_BANK_DAYS), charge.availableOn ?? 0);
          await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.bank_cleared", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId, cents: c.cents } });
          return go(Math.min(payFrom - now, DAY), { ...known, state: "held", clearedAt: now, payFrom });
        }
        if (c.state === "held") return now >= c.payFrom! ? go(0, { ...known, state: "paying" }) : go(Math.min(c.payFrom! - now, DAY), known);
        for (const paymentId of reversed) await takenBack(ctx, batch, paymentId);
        if (reversed.length) {
          // That money is back in Selestial's account and it is the company's, so it goes back to them.
          const left = c.cents - feesOf(c) - outCents(await paymentsOf(ctx, batch)) - wentBack(c);
          return c.state === "done" ? go(0, { ...known, state: "paying" }) : go(DAY, { ...known, returned: { ...c.returned!, cents: left } });
        }
        return go(now - (c.clearedAt ?? now) < 10 * DAY ? DAY : 7 * DAY, known);
      }
      case "paid": {
        const p = (await ctx.db.get(answer.paymentId))!;
        if (p.batchId !== batchId || p.provider?.state !== "uncertain") return go(0);
        await ctx.db.patch(p._id, { provider: withState(p, "submitted", { ref: answer.ref, lastCheckedAt: now, achStatus: "In their payout account. Stripe sends it on to their bank." }), updatedAt: now });
        await recordEvent(ctx, { companyId: p.companyId, type: "team_payment.connect_paid", actor: SYSTEM, subject: { table: "teamPayments", id: p._id }, data: { amountCents: p.amountCents, batchId } });
        if (!c.own) await countMonth(ctx, p.companyId, p.cleanerId, batchId, now);
        // The bank took the money back while this one's answer was missing: it did go out, so it is owed too.
        if (c.bounced) await oweMore(ctx, batch, c, p.amountCents);
        return go(0);
      }
      case "not_paid": {
        const p = (await ctx.db.get(answer.paymentId))!;
        if (p.batchId === batchId && (p.provider?.state === "reserved" || (p.provider?.state === "uncertain" && !p.provider.ref))) await leaveOut(ctx, batch, p, c.bounced ? `bounced:${c.bounced.reason}` : answer.code);
        return go(0);
      }
      case "returned": {
        const returned = { ...c.returned!, ...(answer.ref ? { ref: answer.ref } : {}), state: answer.state };
        if (answer.state === "failed") await achAlert(ctx, batch.companyId, `run:${batchId}:return_failed`, "Money from a pay run is still owed to you", "Stripe couldn't return what a pay run didn't use. Contact Selestial Support, who has to send it another way.");
        return answer.state === "succeeded" ? go(DAY, { returned, state: "done" }) : go(DAY, { returned });
      }
    }
  },
});

/** The bank refused the charge or took it back. Nobody else is paid from it, and nobody already paid loses anything. */
async function bounce(ctx: MutationCtx, batch: Batch, c: Collection, reason: string, go: (ms: number, change: Partial<Collection>) => Promise<void>): Promise<void> {
  if (c.bounced) return go(DAY, {});
  const now = Date.now();
  const payments = await paymentsOf(ctx, batch);
  const paidOutCents = outCents(payments.filter((p) => p.provider!.ref));
  const asked = payments.some((p) => p.provider!.state === "uncertain" && !p.provider!.ref);
  const bounced = { at: now, reason, paidOutCents };
  const backCents = wentBack(c);
  // A return that was never made isn't owed to anyone any more: there is no money left to send.
  const kept = { ...c, returned: c.returned?.ref !== undefined && c.returned.state !== "failed" ? c.returned : undefined };
  const code = `bounced:${reason}`;
  await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.bank_bounced", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId: batch._id, reason, cents: c.cents, paidOutCents } });
  const bank = await bankRow(ctx, batch.companyId);
  // What the bank's answer costs is this company's: on what it owes when contractors were paid, or else on its next run.
  const tookBack = reason === "disputed";
  const owes = paidOutCents + backCents ? paidOutCents + backCents + feesOf(c) + (tookBack ? TAKEN_BACK_CENTS : REFUSED_CENTS) : 0;
  // The record of what is owed outlives the bank it came from, and even the company's own setup.
  if (!bank && owes) await ctx.db.insert("connectBanks", { companyId: batch.companyId, mode: c.mode, status: "stopped", problem: "bank_problem", owedCents: owes, attempt: 0, updatedAt: now });
  if (bank) await ctx.db.patch(bank._id, { ...(bankIsStopped(reason) && bank.bank?.id === c.bank ? { status: "stopped" as const, problem: "bank_problem" } : {}), ...(owes ? { owedCents: (bank.owedCents ?? 0) + owes } : {}), updatedAt: now });
  if (!owes) await addFeesDue(ctx, batch.companyId, c.fee.dueCents + (tookBack ? TAKEN_BACK_CENTS + (c.feeCents ?? 0) : REFUSED_CENTS));
  if (!paidOutCents && !asked && !backCents) {
    await ctx.db.patch(batch._id, { collection: { ...kept, bounced, state: "failed", leaseUntil: 0, checkedAt: now } });
    // Already canceled by the Owner: everyone is owed again, and there is nothing to send back.
    if (!batch.undo) await stopRun(ctx, (await ctx.db.get(batch._id))!, code);
    return;
  }
  await ctx.db.patch(batch._id, { undo: batch.undo ?? { state: "failed", reason: `${stopWords(code).words} Not sent.`, code, at: now } });
  await undoUnsent(ctx, batch._id);
  await achAlert(ctx, batch.companyId, `run:${batch._id}:bounced`, "Your bank took back a pay run's money", `${bounceWords(reason)}. Contractors already paid keep their pay. Contact Selestial Support to settle it. No new run can start until then.`);
  return go(asked ? 0 : DAY, { ...kept, bounced, state: asked ? "paying" : "done" });
}

async function oweMore(ctx: MutationCtx, batch: Batch, c: Collection, cents: number) {
  const bank = await bankRow(ctx, batch.companyId);
  if (bank) await ctx.db.patch(bank._id, { owedCents: (bank.owedCents ?? 0) + cents, updatedAt: Date.now() });
  await ctx.db.patch(batch._id, { collection: { ...c, bounced: { ...c.bounced!, paidOutCents: c.bounced!.paidOutCents + cents } } });
}

/** Someone at Stripe reversed a contractor's transfer. Selestial never does. It is owed again, and the Owner is told. */
async function takenBack(ctx: MutationCtx, batch: Batch, paymentId: Id<"teamPayments">) {
  const p = await ctx.db.get(paymentId);
  if (!p || p.batchId !== batch._id || p.provider?.state !== "submitted") return;
  await settleNotPaid(ctx, p._id, "returned", "It was taken back out of their payout account. Their pay is owed again.", SYSTEM, "reversed");
  await achAlert(ctx, batch.companyId, `payment:${p._id}:reversed`, "A contractor's pay was taken back", `Stripe shows that a payment was reversed. Their pay is owed again. ${batch.collection?.own ? "Look at it in your Stripe account" : "Contact Selestial Support"} before paying them again.`);
}

/**
 * Every few minutes: any run that should have moved and didn't is picked up again. A step is an action, which Convex runs at
 * most once, so one that is lost would otherwise leave a company's money where it is. Taking a step twice changes nothing.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const late = Date.now() - 5 * MINUTE;
    let found = 0;
    for (const state of ["ready", "asked", "processing", "held", "paying", "returning", "done"] as const) {
      for (const batch of await ctx.db.query("payReleaseBatches").withIndex("by_collection", (q) => q.eq("collection.state", state).lt("collection.nextAt", late)).take(50)) {
        await ctx.scheduler.runAfter(0, internal.connectPay.step, { batchId: batch._id });
        found += 1;
      }
    }
    return found;
  },
});

/** The Owner's "check status": the same step, sooner. It never asks for anything a scheduled one wouldn't. */
export const look = internalMutation({
  args: { batchId: v.id("payReleaseBatches") },
  handler: async (ctx, { batchId }) => {
    const c = (await ctx.db.get(batchId))?.collection;
    if (!c || c.leaseUntil > Date.now() || c.state === "ready" || c.state === "failed") return;
    await ctx.db.patch(batchId, { collection: { ...c, nextAt: Date.now() } });
    await ctx.scheduler.runAfter(0, internal.connectPay.step, { batchId });
  },
});
