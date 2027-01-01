/**
 * A cleaning company's own Stripe account, for paying its contractors (docs/finance/own-stripe-pay.md): the Owner pastes a
 * restricted key, Selestial checks what it can do, and from then on runs are paid from that account's balance
 * (convex/connectPay.ts). The key is sealed the moment it arrives. Nothing here returns it, logs it or puts it in an argument,
 * and nothing here moves money.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { MINUTE } from "./lib/finance/achFunding";
import { achAlert, refuseImpersonation } from "./lib/finance/achRuns";
import { requireFinance } from "./lib/finance/authority";
import { payeeRow } from "./lib/finance/connectRuns";
import { OWN_WORDS } from "./lib/finance/connectWords";
import { keyProblem, modeHere, openKey, ownOpenTo, ownPlatform, ownRow, sealedTo } from "./lib/finance/ownStripe";
import { accountInStripeKey } from "./lib/finance/stripe";
import { rowOfAccount } from "./lib/finance/stripeState";
import { AchError } from "./lib/finance/stripeAch";
import * as stripe from "./lib/finance/stripeConnectPay";
import { allow } from "./lib/rateLimit";
import { seal } from "./lib/recruiter/secrets";

const { ownerMutation } = areaBuilders("finance");
const HOUR = 60 * MINUTE;
/** What only the Owner can put right in Stripe. Anything else is a bad moment, and is tried again. */
const THEIRS = ["key_refused", "key_permissions", "connect_off", "connect_profile"];

/** Runs being paid from the company's own account now. */
async function payingFrom(ctx: MutationCtx, companyId: Id<"companies">): Promise<Id<"payReleaseBatches">[]> {
  const rows = await ctx.db.query("payReleaseBatches").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "submitted").gte("scheduledFor", Date.now() - 40 * 24 * HOUR)).collect();
  return rows.filter((b) => b.collection?.own && b.collection.state === "paying").map((b) => b._id);
}
/** Whether a run over Selestial's account (the older way) still has this company's money or waits to ask for it. */
async function collecting(ctx: MutationCtx, companyId: Id<"companies">): Promise<boolean> {
  for (const status of ["scheduled", "submitted"] as const)
    for (const b of await ctx.db.query("payReleaseBatches").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status).gte("scheduledFor", Date.now() - 60 * 24 * HOUR)).collect())
      if (b.collection && !b.collection.own && b.collection.state !== "done" && b.collection.state !== "failed") return true;
  return false;
}
/** Whether a run is approved or going out: its contractors' payout accounts are in the account it was approved with. */
async function running(ctx: MutationCtx, companyId: Id<"companies">): Promise<boolean> {
  const next = await ctx.db.query("payReleaseBatches").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "scheduled")).collect();
  return next.some((b) => b.collection?.own) || (await payingFrom(ctx, companyId)).length > 0;
}

/** The Owner pastes a restricted key from the company's own Stripe account. It is sealed at once and checked in the background. */
export const saveKey = ownerMutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    refuseImpersonation(ctx.identity);
    if (ctx.support) throw userError("Only the Owner can connect the company's Stripe account.", "not_allowed");
    if (!ownOpenTo(ctx.companyId)) throw userError("Paying from your own Stripe account isn't open for your company yet.");
    if (!(await allow(ctx, `own_stripe_key:${ctx.companyId}`, 10, HOUR))) throw userError("Tried several times just now. Try again in an hour.");
    const key = args.key.trim();
    const wrong = keyProblem(key);
    if (wrong) throw userError(wrong);
    const account = accountInStripeKey(key)!;
    // Selestial's own accounts, whichever they are here, are never a company's to pay from.
    if ([process.env.STRIPE_SECRET_KEY, process.env.CONNECT_PAY_KEY].some((k) => k && accountInStripeKey(k) === account)) throw userError("That key isn't from your company's Stripe account.");
    // Stripe doesn't let an account that a platform opened pay other people (support.stripe.com, "Platform controls for connected accounts").
    const card = await rowOfAccount(ctx, `acct_${account}`);
    if (card && card.companyId !== ctx.companyId) throw userError("That Stripe account is already used by another company here. Each company needs its own.");
    if (card && card.controlled !== false) throw userError("That is the Stripe account Selestial opened for your customers' payments. Stripe doesn't let that kind pay other people. Use a Stripe account your company opened itself, like the one you had before Selestial.");
    const others = await ctx.db.query("companyStripes").withIndex("by_account", (q) => q.eq("account", account)).collect();
    if (others.some((r) => r.companyId !== ctx.companyId)) throw userError("That Stripe account is already used by another company here. Each company needs its own.");
    const row = await ownRow(ctx, ctx.companyId);
    if (row && row.account !== account && (await running(ctx, ctx.companyId))) throw userError("A pay run from your current Stripe account isn't finished. Change accounts once it is.");
    // Its contractors' payout accounts are still needed where that money is.
    if (await collecting(ctx, ctx.companyId)) throw userError("A pay run that charged your bank isn't finished. Connect your Stripe account once it is.");
    const sealedKey = await seal(key, sealedTo(ctx.companyId, account));
    if (!sealedKey) throw userError("Selestial can't store keys safely on this backend yet, so nothing was saved.");
    const now = Date.now();
    const fields = { companyId: ctx.companyId, mode: modeHere(), account, sealedKey, hint: key.slice(-4), status: "checking" as const, attempt: (row?.attempt ?? 0) + 1, connectedBy: ctx.member._id, connectedAt: row?.account === account ? row.connectedAt : now, updatedAt: now };
    if (row) await ctx.db.replace(row._id, fields);
    else await ctx.db.insert("companyStripes", fields);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.stripe_connected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { hint: fields.hint, mode: fields.mode, replaced: row !== null } });
    await ctx.scheduler.runAfter(0, internal.ownStripe.check, { companyId: ctx.companyId, attempt: fields.attempt });
    return null;
  },
});

/** Forgets the key. What was paid stays recorded. A scheduled run that hasn't begun stops when its time comes. */
export const removeKey = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "initiate_payments");
    refuseImpersonation(ctx.identity);
    const row = await ownRow(ctx, ctx.companyId);
    if (!row) return null;
    if ((await payingFrom(ctx, ctx.companyId)).length) throw userError("Contractors are being paid from it right now. Disconnect it once that run is finished.");
    await ctx.db.delete(row._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.stripe_disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { hint: row.hint } });
    return null;
  },
});

/** Whether this company is to be paid from its own account, and that account's sealed key. For server actions only. */
export const sealed = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, { companyId }) => {
    const row = await ownRow(ctx, companyId);
    return { open: ownOpenTo(companyId), row: row && row.mode === modeHere() ? { companyId: row.companyId, account: row.account, sealedKey: row.sealedKey, attempt: row.attempt } : null };
  },
});

/** Asks Stripe again about the company's account and balance. With `only`, only while that is what is in the way. */
export async function askAboutOwn(ctx: MutationCtx, companyId: Id<"companies">, only?: string): Promise<void> {
  const row = await ownRow(ctx, companyId);
  if (row && (!only || row.problem === only)) await ctx.scheduler.runAfter(0, internal.ownStripe.check, { companyId, attempt: row.attempt });
}

/** A contractor with no payout account in this Stripe account yet. Making theirs is how it is known that the key may, and that Connect is on. */
export const tryFirst = internalQuery({
  args: { companyId: v.id("companies"), account: v.string() },
  handler: async (ctx, { companyId, account }) => {
    const cleaners = (await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", companyId)).take(500)).filter((c) => c.engagement === "contractor" && c.status !== "ended");
    let first: Id<"cleaners"> | null = null;
    for (const c of cleaners) {
      const row = await payeeRow(ctx, companyId, c._id);
      // One was made in this account already, so it is known.
      if (row?.account && row.home === account) return null;
      first ??= c._id;
    }
    return first;
  },
});

/**
 * What the key can really do. Reads the balance and the two lists a run needs, then makes the first contractor's empty payout
 * account, which the Owner needs anyway: only that shows the key may write and that Connect is turned on. It costs nothing
 * until someone is paid.
 */
export const check = internalAction({
  args: { companyId: v.id("companies"), attempt: v.number() },
  handler: async (ctx, { companyId, attempt }): Promise<void> => {
    const { open, row } = await ctx.runQuery(internal.ownStripe.sealed, { companyId });
    if (!open || !row || row.attempt !== attempt) return;
    const via = await openKey(row);
    const save = (answer: { problem?: string; availableCents?: number; made?: { cleanerId: Id<"cleaners">; payee: string } }) => ctx.runMutation(internal.ownStripe.saveCheck, { companyId, attempt, account: row.account, ...answer });
    if (!via) return void (await save({ problem: "key_refused" }));
    try {
      const [availableCents] = await Promise.all([stripe.ownAvailable(via), stripe.ownMayRead(via)]);
      const cleanerId = await ctx.runQuery(internal.ownStripe.tryFirst, { companyId, account: row.account });
      const made = cleanerId ? { cleanerId, payee: await stripe.createPayee({ company: companyId, cleaner: cleanerId }, via) } : undefined;
      await save({ availableCents, made });
    } catch (error) {
      const code = error instanceof AchError && error.kind === "refused" ? error.code : null;
      await save({ problem: code && THEIRS.includes(code) ? code : "own_unreachable" });
    }
  },
});

export const saveCheck = internalMutation({
  args: { companyId: v.id("companies"), attempt: v.number(), account: v.string(), problem: v.optional(v.string()), availableCents: v.optional(v.number()), made: v.optional(v.object({ cleanerId: v.id("cleaners"), payee: v.string() })) },
  handler: async (ctx, { companyId, attempt, account, problem, availableCents, made }) => {
    const row = await ownRow(ctx, companyId);
    // Another key since, or another account connected after this one was removed: this answer is about neither.
    if (!row || row.attempt !== attempt || row.account !== account) return;
    const now = Date.now();
    // No answer says nothing about a key that worked before: it stays as it was.
    if (problem === "own_unreachable" && row.status !== "checking") return;
    // A run that waited for this goes on now rather than when it next looks.
    if (!problem && row.status !== "ready") for (const id of await payingFrom(ctx, companyId)) await ctx.scheduler.runAfter(0, internal.connectPay.look, { batchId: id });
    if (problem) return void (await ctx.db.patch(row._id, { status: "stopped", problem, availableCents: undefined, updatedAt: now }));
    await ctx.db.patch(row._id, { status: "ready", problem: undefined, availableCents, checkedAt: now, updatedAt: now });
    if (!made) return;
    const fresh = { companyId, cleanerId: made.cleanerId, mode: row.mode, home: row.account, account: made.payee, status: "started" as const, code: "payee_none", askedAt: now };
    const payee = await payeeRow(ctx, companyId, made.cleanerId);
    if (!payee) await ctx.db.insert("connectPayees", fresh);
    else if (payee.home !== row.account || !payee.account) await ctx.db.replace(payee._id, fresh);
  },
});

/** Stripe refused something the company's own account has to allow. The Owner sees it, and is told once. */
export const keyFailed = internalMutation({
  args: { companyId: v.id("companies"), account: v.string(), attempt: v.number(), code: v.union(v.string(), v.null()) },
  handler: async (ctx, { companyId, account, attempt, code }) => {
    const row = await ownRow(ctx, companyId);
    if (!code || !THEIRS.includes(code) || row?.account !== account || row.attempt !== attempt || row.status !== "ready") return;
    await ctx.db.patch(row._id, { status: "stopped", problem: code, updatedAt: Date.now() });
    await achAlert(ctx, companyId, `own_stripe:${row._id}:${row.attempt}:${code}`, "Your Stripe account needs you", `${OWN_WORDS[code].words} Contractors can't be paid by bank transfer until it's fixed.`);
  },
});

/** What Stripe just said is in the company's balance, if it is still the account in use. */
export async function saveFunds(ctx: MutationCtx, companyId: Id<"companies">, account: string, availableCents: number): Promise<void> {
  const row = await ownRow(ctx, companyId);
  if (row?.account === account && ownPlatform(row).ok) await ctx.db.patch(row._id, { availableCents, checkedAt: Date.now() });
}
