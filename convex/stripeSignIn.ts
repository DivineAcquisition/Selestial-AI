/**
 * A company connecting the Stripe account it already has, instead of Selestial opening one (docs/finance/stripe-sign-in.md).
 *
 *   I already have Stripe → sign in at Stripe → back to Selestial → confirm the business → customers pay into it
 *
 * One account can then take customers' payments and pay contractors: Stripe doesn't let an account Selestial opened do the
 * second. The callback carries no session, so it proves only which sign-in was started, not whose browser came back. Nothing is
 * connected there. The signed-in Owner who started confirms the business; unconfirmed, Selestial's access is ended.
 *
 * Moving from an account Selestial opened: new payments go to the new account from that moment. Everything already paid keeps
 * its own account's ID and is followed and refunded there. Cards saved at the old account can't move, so those customers pay by
 * link. While money is held on a customer's card there, it can't be moved at all.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { refuseImpersonation } from "./lib/finance/achRuns";
import { requireFinance } from "./lib/finance/authority";
import { HOLDING } from "./lib/finance/holdRules";
import { stripeFactsValidator } from "./lib/finance/schema";
import { accountControl, accountFacts, accountInStripeKey, endAccess, retrieveAccount, signedInAccount, signInConfig, signInUrl } from "./lib/finance/stripe";
import { currentStripeAccount, rowOfAccount } from "./lib/finance/stripeState";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { allow } from "./lib/rateLimit";
import { hashToken, randomToken } from "./lib/recruiter/secrets";

/** Finance area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { ownerMutation, ownerQuery } = areaBuilders("finance");

const MINUTE = 60_000;
const SYSTEM: Actor = { kind: "system" };
/** How long a started sign-in stays usable. Someone opening a new Stripe account on the way needs longer than a sign-in. */
const STATE_LIFE = 30 * MINUTE;
/** How long Stripe's answer waits for the Owner to confirm it. */
const PENDING_LIFE = 15 * MINUTE;

/** When ending Selestial's access to an account nobody kept is tried again: a try can be lost with its machine, or meet a busy Stripe. */
const END_AGAIN = [5 * MINUTE, 60 * MINUTE, 6 * 60 * MINUTE, 24 * 60 * MINUTE];

type SignIn = Doc<"stripeSignIns">;
type Pending = SignIn & { pending: NonNullable<SignIn["pending"]> };

// ── Starting, and coming back ────────────────────────────────────────────────────────────────────

/** The Owner starts signing in. Answers with Stripe's address; the state is kept only as its hash. */
export const start = ownerMutation({
  fullPlan: true,
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    refuseImpersonation(ctx.identity);
    if (ctx.support) throw userError("Support access can't connect a company's Stripe account.");
    const config = signInConfig();
    if (!config) throw userError("Signing in with your own Stripe account isn't available on Selestial yet.");
    if (!(await allow(ctx, `stripe-sign-in:${ctx.companyId}`, 10, 10 * MINUTE))) throw userError("Too many tries. Wait a few minutes and try again.");
    const held = await holding(ctx, ctx.companyId);
    if (held) throw userError(heldWords(held));
    const state = await randomToken();
    const id = await ctx.db.insert("stripeSignIns", { companyId: ctx.companyId, memberId: ctx.member._id, livemode: config.livemode, stateHash: await hashToken(state), returnOrigin: returnOrigin(args.returnTo) ?? undefined, expiresAt: Date.now() + STATE_LIFE });
    // Whatever becomes of it, nothing of it is kept, and an account that wasn't confirmed isn't left open to Selestial.
    await ctx.scheduler.runAfter(STATE_LIFE + PENDING_LIFE, internal.stripeSignIn.forget, { id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "stripe.connect_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { own: true } });
    return { url: signInUrl(config, { state, businessName: ctx.company.name }) };
  },
});

/** Takes a state once. Unknown, used or expired states connect nothing. */
export const takeState = internalMutation({
  args: { stateHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.query("stripeSignIns").withIndex("by_hash", (q) => q.eq("stateHash", args.stateHash)).unique();
    if (!row) return { kind: "unknown" as const };
    if (row.usedAt || row.expiresAt <= Date.now()) return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    await ctx.db.patch(row._id, { usedAt: Date.now() });
    return { kind: "ok" as const, id: row._id, livemode: row.livemode, returnOrigin: row.returnOrigin ?? null };
  },
});

export const holdPending = internalMutation({
  args: { id: v.id("stripeSignIns"), accountId: v.string(), country: v.optional(v.string()), facts: stripeFactsValidator, confirmHash: v.string() },
  handler: async (ctx, { id, ...pending }) => {
    const row = await ctx.db.get(id);
    if (!row || row.pending) return false;
    await ctx.db.patch(id, { pending: { ...pending, until: Date.now() + PENDING_LIFE } });
    return true;
  },
});

/** Stripe named the account and then said nothing about it. The access it gave is ended like any other nobody kept. */
export const notRead = internalMutation({
  args: { id: v.id("stripeSignIns"), accountId: v.string() },
  handler: async (ctx, { id, accountId }) => {
    const row = await ctx.db.get(id);
    if (!row || row.pending || row.ending) return;
    await ctx.db.patch(id, { ending: { accountId, tries: 0 } });
    await tryToEnd(ctx, id, 0);
  },
});

function after(result: "confirm" | "declined" | "failed" | "expired", origin: string | null, confirm?: string): string {
  const params = new URLSearchParams({ own: result, ...(confirm ? { s: confirm } : {}) });
  return `${origin ?? appOrigin() ?? "https://app.selestial.io"}/app/finance/setup?${params.toString()}#stripe`;
}

/** GET /oauth/stripe/callback. Stripe sends the Owner's browser back with a one-time code, or a refusal. Used here, on the backend, once. */
export async function stripeCallback(ctx: ActionCtx, params: URLSearchParams): Promise<string> {
  const state = params.get("state");
  if (!state || state.length > 200) return after("failed", null);
  const taken = await ctx.runMutation(internal.stripeSignIn.takeState, { stateHash: await hashToken(state) });
  if (taken.kind === "unknown") return after("failed", null);
  if (taken.kind === "expired") return after("expired", taken.returnOrigin);
  if (params.get("error")) return after(params.get("error") === "access_denied" ? "declined" : "failed", taken.returnOrigin);
  const code = params.get("code");
  const config = signInConfig();
  // The deployment's Stripe must still be the one the sign-in was started with.
  if (!code || code.length > 500 || !config || config.livemode !== taken.livemode) return after("failed", taken.returnOrigin);
  const accountId = await signedInAccount(config, code);
  if (!accountId) return after("failed", taken.returnOrigin);
  const account = await retrieveAccount(accountId);
  if (account.kind !== "ok" || account.data.id !== accountId) {
    // Signed in, but Stripe wouldn't say anything about it. Nothing is connected on a guess.
    await ctx.runMutation(internal.stripeSignIn.notRead, { id: taken.id, accountId });
    return after("failed", taken.returnOrigin);
  }
  const facts = { ...accountFacts(account.data), ...accountControl(account.data) };
  const confirm = await randomToken();
  const held = await ctx.runMutation(internal.stripeSignIn.holdPending, { id: taken.id, accountId, confirmHash: await hashToken(confirm), country: account.data.country?.slice(0, 4), facts: { ...facts, businessName: facts.businessName?.slice(0, 120) } });
  return after(held ? "confirm" : "failed", taken.returnOrigin, held ? confirm : undefined);
}

// ── Confirming ───────────────────────────────────────────────────────────────────────────────────

async function pendingFor(ctx: QueryCtx | MutationCtx, token: string): Promise<Pending | null> {
  if (!token || token.length > 200) return null;
  const confirmHash = await hashToken(token);
  const row = await ctx.db.query("stripeSignIns").withIndex("by_confirm", (q) => q.eq("pending.confirmHash", confirmHash)).unique();
  return row?.pending ? (row as Pending) : null;
}

/** Customers' cards with money held on them, on Stripe. Selestial has to be able to take or let go of it where it is. */
async function holding(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<number> {
  let count = 0;
  for (const state of HOLDING) count += (await ctx.db.query("paymentHolds").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state)).take(100)).filter((h) => h.provider === "stripe").length;
  return count;
}
const heldWords = (count: number) => `${count === 1 ? "1 customer's card has" : `${count} customers' cards have`} money on hold in your current Stripe account. Finish or release ${count === 1 ? "it" : "them"} first, then change accounts.`;

/** One of Selestial's own accounts, which is never a company's. */
const selestials = (accountId: string) => [process.env.STRIPE_SECRET_KEY, process.env.CONNECT_PAY_KEY].some((key) => key && `acct_${accountInStripeKey(key)}` === accountId);

/**
 * Who on Selestial already uses this account: a company that takes payments with it or pays its team from it, or a person who
 * is paid into it. Their use of it never ends because of somebody else's sign-in.
 */
async function usedBy(ctx: QueryCtx | MutationCtx, accountId: string): Promise<{ companies: Id<"companies">[]; paidInto: boolean }> {
  const taking = await rowOfAccount(ctx, accountId);
  const paying = await ctx.db.query("companyStripes").withIndex("by_account", (q) => q.eq("account", accountId.replace(/^acct_/, ""))).take(20);
  const payee = await ctx.db.query("connectPayees").withIndex("by_account", (q) => q.eq("account", accountId)).first();
  const partner = await ctx.db.query("partners").withIndex("by_stripe_account", (q) => q.eq("stripeAccountId", accountId)).first();
  return { companies: [...(taking && taking.status !== "disconnected" ? [taking.companyId] : []), ...paying.map((r) => r.companyId)], paidInto: payee !== null || partner !== null };
}

/** What stops this account, or null. The same for the page and for the press. */
async function refusal(ctx: QueryCtx | MutationCtx, row: Pending): Promise<"expired" | "taken" | "country" | "selestial" | "paid_into" | "not_ready" | null> {
  const { accountId, country, facts, until } = row.pending;
  if (until <= Date.now()) return "expired";
  if (selestials(accountId)) return "selestial";
  const used = await usedBy(ctx, accountId);
  if (used.companies.some((id) => id !== row.companyId)) return "taken";
  if (used.paidInto) return "paid_into";
  if (country !== undefined && country !== "US") return "country";
  // A company that takes cards now never moves to an account that can't.
  const current = await currentStripeAccount(ctx, row.companyId);
  return current?.status === "active" && current.accountId !== accountId && !facts.chargesEnabled ? "not_ready" : null;
}

/** What Stripe answered, for the Owner to confirm, and what changes for customers. Only for the member who started. */
export const pendingSignIn = ownerQuery({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const row = await pendingFor(ctx, args.token);
    if (!row || row.companyId !== ctx.companyId || row.memberId !== ctx.member._id) return null;
    const current = await currentStripeAccount(ctx, ctx.companyId);
    const live = current && current.status !== "disconnected" && current.accountId ? current : null;
    return {
      businessName: row.pending.facts.businessName ?? null,
      /** The end of the account's ID, to tell two with one name apart in Stripe. */
      ending: row.pending.accountId.slice(-4),
      testMode: !row.livemode,
      refused: await refusal(ctx, row),
      same: live?.accountId === row.pending.accountId,
      /** Moving from another account: how many customers have a card saved there, who will pay by link instead. */
      moving: live && live.accountId !== row.pending.accountId ? { from: live.businessName ?? "your current Stripe account", savedCards: await savedCards(ctx, ctx.companyId, live.accountId!) } : null,
      held: await holding(ctx, ctx.companyId),
      /** Stripe says a platform controls the account, as Selestial does one made on the way through this sign-in: it can take payments and can't pay contractors. */
      cannotPay: row.pending.facts.controlled === true,
    };
  },
});

/** Customers whose agreed automatic payments use a card saved at this account. A hundred reads as "100 or more" on the page. */
async function savedCards(ctx: QueryCtx, companyId: Id<"companies">, accountId: string): Promise<number> {
  const customers = new Set<string>();
  for await (const row of ctx.db.query("paymentAuthorizations").withIndex("by_company_customer", (q) => q.eq("companyId", companyId))) {
    if (row.status === "active" && row.stripe?.accountId === accountId) customers.add(row.customerId);
    if (customers.size >= 100) break;
  }
  return customers.size;
}

/** The signed-in Owner who started says it is their business. From here new payments go to it. */
export const confirm = ownerMutation({
  fullPlan: true,
  args: { token: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    refuseImpersonation(ctx.identity);
    const row = await pendingFor(ctx, args.token);
    if (!row || row.companyId !== ctx.companyId) throw userError("That Stripe sign-in isn't waiting any more, so nothing was connected. Please start again.");
    if (ctx.support || row.memberId !== ctx.member._id) throw userError("Only the person who started connecting Stripe can finish it. Nothing was connected.");
    const config = signInConfig();
    if (!config || config.livemode !== row.livemode) throw userError("Stripe's setup on Selestial changed while you were away. Nothing was connected. Please start again.");
    const no = await refusal(ctx, row);
    if (no) {
      await discard(ctx, row);
      if (no === "taken") await recordEvent(ctx, { companyId: ctx.companyId, type: "stripe.connect_refused", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { reason: "connected_to_another_company" } });
      return { result: no };
    }
    const held = await holding(ctx, ctx.companyId);
    const current = await currentStripeAccount(ctx, ctx.companyId);
    const live = current && current.status !== "disconnected" ? current : null;
    const { accountId, facts } = row.pending;
    if (live?.accountId === accountId) {
      await ctx.db.delete(row._id);
      await ctx.scheduler.runAfter(0, internal.financeStripe.syncAccount, { rowId: live._id });
      return { result: "same" as const };
    }
    if (held) throw userError(heldWords(held));
    const now = Date.now();
    // In one transaction: there is never a moment with no account taking payments, or with two.
    if (live) await ctx.db.patch(live._id, { replacedAt: now, onboarding: undefined, updatedAt: now });
    const id = await ctx.db.insert("stripeAccounts", { companyId: ctx.companyId, accountId, livemode: row.livemode, ...facts, createAttempt: 1, connectedBy: ctx.member._id, createdAt: now, checkedAt: now, updatedAt: now });
    await ctx.db.delete(row._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "stripe.connected", actor: byMember(ctx), subject: { table: "stripeAccounts", id }, data: { own: true, ...(live ? { replaced: true } : {}) } });
    await ctx.scheduler.runAfter(0, internal.financeStripe.syncAccount, { rowId: id });
    return { result: "connected" as const };
  },
});

/** "Not this business": the Owner throws the waiting sign-in away now. */
export const cancel = ownerMutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const row = await pendingFor(ctx, args.token);
    if (!row || row.companyId !== ctx.companyId || row.memberId !== ctx.member._id) return null;
    await discard(ctx, row);
    return null;
  },
});

/**
 * For an operator, when an account a company moved to can't take payments and the Owner asks to go back (docs/finance/stripe-sign-in.md).
 * New payments go to the account before it again, if Selestial can still reach that one. Moves no money.
 */
export const goBack = internalMutation({
  args: { companyId: v.id("companies"), reason: v.string() },
  handler: async (ctx, args) => {
    if (args.reason.trim().length < 20) throw userError("Say who asked for it, when and why.");
    const rows = await ctx.db.query("stripeAccounts").withIndex("by_company", (q) => q.eq("companyId", args.companyId)).order("desc").take(10);
    const now = Date.now();
    const current = rows.find((r) => r.replacedAt === undefined), earlier = rows.find((r) => r.replacedAt !== undefined && r.status === "active");
    if (!current || !earlier || earlier.livemode !== current.livemode) throw userError("There is no earlier account that takes payments.");
    if (await holding(ctx, args.companyId)) throw userError("Money is on hold on a customer's card in the account in use now.");
    await ctx.db.patch(current._id, { replacedAt: now, updatedAt: now });
    await ctx.db.patch(earlier._id, { replacedAt: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: args.companyId, type: "stripe.updated", actor: SYSTEM, subject: { table: "stripeAccounts", id: earlier._id }, data: { wentBack: true, reason: args.reason.trim().slice(0, 300) } });
    await ctx.scheduler.runAfter(0, internal.financeStripe.syncAccount, { rowId: earlier._id });
    return null;
  },
});

// ── Tidying up ───────────────────────────────────────────────────────────────────────────────────

/** Forgets a sign-in, and ends the access it gave Selestial unless something here still needs it (asked again in `letGo`). */
async function discard(ctx: MutationCtx, row: SignIn): Promise<void> {
  if (row.ending) return;
  if (!row.pending) return ctx.db.delete(row._id);
  await ctx.db.patch(row._id, { pending: undefined, ending: { accountId: row.pending.accountId, tries: 0 } });
  await tryToEnd(ctx, row._id, 0);
}

/** One try now, and a look afterwards at whether it came through. The look is a mutation, so it can't be lost as the try can. */
async function tryToEnd(ctx: MutationCtx, id: Id<"stripeSignIns">, tries: number): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.stripeSignIn.letGo, { id });
  await ctx.scheduler.runAfter(END_AGAIN[tries]!, internal.stripeSignIn.endAgain, { id });
}

export const endAgain = internalMutation({
  args: { id: v.id("stripeSignIns") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row?.ending) return;
    const tries = row.ending.tries + 1;
    // Stripe refuses for good when the business already ended it there, and that answer looks like any other refusal.
    if (tries >= END_AGAIN.length) return ctx.db.delete(id);
    await ctx.db.patch(id, { ending: { ...row.ending, tries } });
    await tryToEnd(ctx, id, tries);
  },
});

export const ended = internalMutation({
  args: { id: v.id("stripeSignIns") },
  handler: async (ctx, { id }) => {
    if ((await ctx.db.get(id))?.ending) await ctx.db.delete(id);
  },
});

/** The account a thrown-away sign-in still reaches. Null once it is ended. */
export const endingOf = internalQuery({
  args: { id: v.id("stripeSignIns") },
  handler: async (ctx, { id }) => (await ctx.db.get(id))?.ending?.accountId ?? null,
});

/** Whether an account that signed in is nobody's here: no company, no person paid into it, not Selestial's, and no other sign-in waiting on it. */
export const unused = internalQuery({
  args: { accountId: v.string() },
  handler: async (ctx, { accountId }) => {
    if (selestials(accountId)) return false;
    const used = await usedBy(ctx, accountId);
    if (used.companies.length || used.paidInto) return false;
    return (await ctx.db.query("stripeSignIns").withIndex("by_waiting", (q) => q.eq("pending.accountId", accountId)).first()) === null;
  },
});

export const forget = internalMutation({
  args: { id: v.id("stripeSignIns") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (row) await discard(ctx, row);
  },
});

export const letGo = internalAction({
  args: { id: v.id("stripeSignIns") },
  handler: async (ctx, { id }) => {
    const accountId = await ctx.runQuery(internal.stripeSignIn.endingOf, { id });
    const config = signInConfig();
    if (!accountId || !config) return;
    if (!(await ctx.runQuery(internal.stripeSignIn.unused, { accountId })) || (await endAccess(config, accountId))) await ctx.runMutation(internal.stripeSignIn.ended, { id });
  },
});
