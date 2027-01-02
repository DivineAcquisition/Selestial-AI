/**
 * The proposed Prospector credits (docs/prospector/08-five-views.md, "The wallet"): what comes in, what is set aside, and what is used.
 *
 * Three rules hold everywhere here:
 *
 *  1. Every change is an entry, and every balance is the sum of its entries. `put` is the only writer of either, so neither moves alone.
 *  2. Credits are set aside before the work, from the company's one wallet row, in the transaction that decides there are enough. Two asked
 *     for at once are two writes of that row, so the second sees what the first took.
 *  3. Work belongs to the credits it was set aside from. Finished after the month turned, it is that month's; given back after, it ends with
 *     that month. Nothing ended comes back, and no new month pays for an old one.
 *
 * Nothing here talks to a billing provider. What a company's month is comes from Selestial's copy of its plan (billingAccounts), and a pack
 * comes from an event the provider signed (convex/prospectorWallet.ts), never from a page the person was sent back to.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { accountFor, agentVerdict, billingState } from "../../billing/access";
import { packFor, POLICY, policyNamed, type Product } from "./policy";

type Ctx = QueryCtx | MutationCtx;
type Lot = Doc<"prospectorLots">;
type Wallet = Doc<"prospectorWallets">;
type Hold = Doc<"prospectorHolds">;
type Entry = Pick<Doc<"prospectorWalletEntries">, "key" | "kind" | "change" | "held"> & { holdId?: Id<"prospectorHolds">; product?: Product; note?: string; policyVersion?: string };

const HOUR = 60 * 60 * 1000;
/** A month named this close to the end of the one in force is the next one. Further off, the billing date itself moved. */
const TURNS_WITHIN = 12 * HOUR;
const LOTS_AT_ONCE = 500;

export async function walletOf(ctx: Ctx, companyId: Id<"companies">): Promise<Wallet | null> {
  return ctx.db.query("prospectorWallets").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
}

async function openLots(ctx: Ctx, companyId: Id<"companies">): Promise<Lot[]> {
  const rows = await ctx.db.query("prospectorLots").withIndex("by_company_closed", (q) => q.eq("companyId", companyId).eq("closed", undefined)).take(LOTS_AT_ONCE);
  // What ends is used before what doesn't, soonest first; then packs in the order they were bought.
  return rows.sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity) || a.createdAt - b.createdAt || a._creationTime - b._creationTime);
}

const ended = (lot: Lot, now: number) => lot.endsAt !== undefined && lot.endsAt <= now;

/** The only way a balance moves: the entry, the lot and the wallet, together. */
async function put(ctx: MutationCtx, wallet: Wallet, lot: Lot, entry: Entry, now: number): Promise<void> {
  const twice = await ctx.db.query("prospectorWalletEntries").withIndex("by_company_key", (q) => q.eq("companyId", lot.companyId).eq("key", entry.key)).first();
  if (twice) throw new Error(`The wallet entry ${entry.key} was already written.`);
  await ctx.db.insert("prospectorWalletEntries", { companyId: lot.companyId, lotId: lot._id, at: now, ...entry, policyVersion: entry.policyVersion ?? lot.policyVersion });
  lot.remaining += entry.change;
  wallet.available += entry.change;
  wallet.held += entry.held;
  if (lot.remaining < 0 || wallet.available < 0 || wallet.held < 0) throw new Error(`The wallet entry ${entry.key} would take a balance below zero.`);
  await ctx.db.patch(lot._id, { remaining: lot.remaining });
  await ctx.db.patch(wallet._id, { available: wallet.available, held: wallet.held, updatedAt: now });
}

async function close(ctx: MutationCtx, wallet: Wallet, lot: Lot, how: "ended" | "reversed", key: string, now: number, note?: string): Promise<void> {
  if (lot.remaining > 0) await put(ctx, wallet, lot, { key, kind: how === "ended" ? "expiry" : "reversal", change: -lot.remaining, held: 0, ...(note ? { note } : {}) }, now);
  lot.closed = how;
  await ctx.db.patch(lot._id, { closed: how });
}

// ── What comes in ─────────────────────────────────────────────────────────────────────────────────────

export type Due = { source: "trial" | "included"; credits: number; endsAt: number; key: string };
export type Month = {
  due: Due | null;
  /** The month in force now ends at another time than it did: the billing date moved. */
  moved: { lot: Lot; endsAt: number } | null;
  /** The month in force turned a little early. */
  turned: Lot | null;
  /** Why this company has no month of its own now. */
  why: string | null;
};

/** What the company's plan gives it now, from Selestial's copy of the billing record. Reads only, so a screen and the ledger agree. */
export async function monthFor(ctx: Ctx, company: Doc<"companies">, wallet: Wallet | null, lots: readonly Lot[], now: number): Promise<Month> {
  const none = (why: string | null): Month => ({ due: null, moved: null, turned: null, why });
  const billing = billingState();
  const account = billing.connected ? await accountFor(ctx, company._id, billing.env) : null;
  if (!account) return none("Selestial hasn't read this company's plan yet.");
  const verdict = agentVerdict(company, "prospector");
  if (!verdict.ok) return none(verdict.message);
  const { subscription } = account;
  if (subscription.trialEndsAt && subscription.trialEndsAt > now) {
    if (wallet?.trialAt !== undefined) return none(null);
    return { ...none(null), due: { source: "trial", credits: POLICY.trial, endsAt: subscription.trialEndsAt, key: "grant:trial" } };
  }
  const end = account.credits?.nextResetAt ?? subscription.periodEnd;
  const current = lots.find((lot) => lot.source === "included" && !ended(lot, now)) ?? null;
  if (subscription.pastDue) return none(current ? null : "This month's credits come once the plan's payment goes through.");
  if (!end || end <= now) return none(current ? null : "This month's credits come once billing confirms the renewal.");
  const due: Due = { source: "included", credits: POLICY.included, endsAt: end, key: `grant:included:${end}` };
  if (!current) return { ...none(null), due };
  if (end > current.endsAt! && current.endsAt! - now <= TURNS_WITHIN) return { ...none(null), due, turned: current };
  return end === current.endsAt ? none(null) : { ...none(null), moved: { lot: current, endsAt: end } };
}

/** Ends what has ended, and brings in what the plan gives now. Everything that sets credits aside starts here. */
export async function bringUpToDate(ctx: MutationCtx, company: Doc<"companies">, now: number): Promise<{ wallet: Wallet; lots: Lot[]; why: string | null }> {
  let wallet = await walletOf(ctx, company._id);
  if (!wallet) wallet = (await ctx.db.get(await ctx.db.insert("prospectorWallets", { companyId: company._id, available: 0, held: 0, updatedAt: now })))!;
  const lots = await openLots(ctx, company._id);
  for (const lot of lots) if (ended(lot, now)) await close(ctx, wallet, lot, "ended", `expiry:${lot._id}`, now);
  const month = await monthFor(ctx, company, wallet, lots, now);
  if (month.moved) {
    // The same credits, for the month as it now is. Moving a billing date never adds a month.
    month.moved.lot.endsAt = month.moved.endsAt;
    await ctx.db.patch(month.moved.lot._id, { endsAt: month.moved.endsAt });
  }
  if (month.due && !(await ctx.db.query("prospectorWalletEntries").withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", month.due!.key)).first())) {
    if (month.turned) await close(ctx, wallet, month.turned, "ended", `expiry:${month.turned._id}`, now);
    const lot = (await ctx.db.get(await ctx.db.insert("prospectorLots", { companyId: company._id, source: month.due.source, policyVersion: POLICY.version, granted: month.due.credits, remaining: 0, endsAt: month.due.endsAt, createdAt: now })))!;
    await put(ctx, wallet, lot, { key: month.due.key, kind: "grant", change: month.due.credits, held: 0 }, now);
    if (month.due.source === "trial") await ctx.db.patch(wallet._id, { trialAt: now });
    lots.push(lot);
  }
  return { wallet, lots: (await openLots(ctx, company._id)), why: month.why };
}

export type Balance = { available: number; held: number; included: number; purchased: number; /** When the included ones end. */ endsAt: number | null; trial: boolean; why: string | null };

/** The balance as it will be the moment something is asked for: what has ended left out, what is due counted. Writes nothing. */
export async function balanceOf(ctx: Ctx, company: Doc<"companies">, now: number): Promise<Balance> {
  const wallet = await walletOf(ctx, company._id);
  const lots = await openLots(ctx, company._id);
  const month = await monthFor(ctx, company, wallet, lots, now);
  const live = lots.filter((lot) => !ended(lot, now) && lot !== month.turned);
  const own = live.filter((lot) => lot.source !== "purchased");
  const included = own.reduce((sum, lot) => sum + lot.remaining, 0) + (month.due?.credits ?? 0);
  const purchased = live.filter((lot) => lot.source === "purchased").reduce((sum, lot) => sum + lot.remaining, 0);
  const ends = [...own.map((lot) => (month.moved?.lot === lot ? month.moved.endsAt : lot.endsAt!)), ...(month.due ? [month.due.endsAt] : [])];
  return { available: included + purchased, held: wallet?.held ?? 0, included, purchased, endsAt: ends.length ? Math.min(...ends) : null, trial: month.due?.source === "trial" || own.some((lot) => lot.source === "trial"), why: month.why };
}

// ── What is used ──────────────────────────────────────────────────────────────────────────────────────

export type Reserved = { ok: true; hold: Hold; repeated: boolean } | { ok: false; code: "credits" | "conflict"; reason: string; available: number };

/** Sets one product's credits aside, or says how many are left. The same key is the same hold, whatever became of it since. */
export async function reserve(ctx: MutationCtx, input: { company: Doc<"companies">; key: string; product: Product; scope: string; now: number }): Promise<Reserved> {
  const { company, key, product, scope, now } = input;
  const existing = await ctx.db.query("prospectorHolds").withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key)).first();
  if (existing) return existing.scope === scope && existing.product === product ? { ok: true, hold: existing, repeated: true } : { ok: false, code: "conflict", reason: "That request was already used for other work.", available: 0 };
  const { wallet, lots, why } = await bringUpToDate(ctx, company, now);
  const credits = POLICY.prices[product];
  if (wallet.available < credits) return { ok: false, code: "credits", available: wallet.available, reason: [`This needs ${credits} Prospector credits, and ${wallet.available} ${wallet.available === 1 ? "is" : "are"} left. Nothing was started.`, why].filter(Boolean).join(" ") };
  const holdId = await ctx.db.insert("prospectorHolds", { companyId: company._id, key, product, policyVersion: POLICY.version, scope, credits, draws: [], state: "open", openedAt: now });
  const draws: Hold["draws"] = [];
  let left = credits;
  for (const lot of lots) {
    const take = Math.min(left, lot.remaining);
    if (take <= 0) continue;
    await put(ctx, wallet, lot, { key: `reserve:${holdId}:${draws.length}`, kind: "reserve", holdId, product, change: -take, held: take, policyVersion: POLICY.version }, now);
    draws.push({ lotId: lot._id, credits: take });
    left -= take;
  }
  if (left > 0) throw new Error("The wallet and its lots disagree, so nothing was set aside.");
  await ctx.db.patch(holdId, { draws });
  return { ok: true, hold: (await ctx.db.get(holdId))!, repeated: false };
}

/** Closes a hold once: used, or given back. Asked again, or after the other answer, it changes nothing and says what it was. */
export async function settle(ctx: MutationCtx, holdId: Id<"prospectorHolds">, used: boolean, now: number, note?: string): Promise<Hold | null> {
  const hold = await ctx.db.get(holdId);
  if (!hold || hold.state !== "open") return hold;
  const wallet = (await walletOf(ctx, hold.companyId))!;
  for (const [i, draw] of hold.draws.entries()) {
    const lot = (await ctx.db.get(draw.lotId))!;
    const entry = { holdId, product: hold.product, policyVersion: hold.policyVersion, ...(note ? { note: note.slice(0, 200) } : {}) };
    if (used) await put(ctx, wallet, lot, { ...entry, key: `capture:${holdId}:${i}`, kind: "capture", change: 0, held: -draw.credits }, now);
    else {
      await put(ctx, wallet, lot, { ...entry, key: `release:${holdId}:${i}`, kind: "release", change: draw.credits, held: -draw.credits }, now);
      // Back to credits that are over: they end, or go with the refund, at once. A balance never grows from a month that is past.
      const over = lot.closed ?? (ended(lot, now) ? "ended" : null);
      if (over) await close(ctx, wallet, lot, over, `${over === "ended" ? "expiry" : "reversal"}:${holdId}:${i}`, now);
    }
  }
  await ctx.db.patch(holdId, { state: used ? "captured" : "released", closedAt: now });
  return (await ctx.db.get(holdId))!;
}

// ── Packs ─────────────────────────────────────────────────────────────────────────────────────────────

export type PackEvent = {
  /** The provider's id for this event, and for the payment it is about. */
  eventId: string;
  paymentId: string;
  kind: "paid" | "failed" | "refunded";
  /** Live money. The proposed credits are never sold for it, so it is refused whatever else it says. */
  live: boolean;
  packId: string;
  cents: number;
  currency: string;
  /** For a refund: everything given back on this payment so far. */
  refundedCents?: number;
};

/**
 * One thing the billing provider said about one payment, already checked to be the provider's. Granted once, and only when the pack, the amount
 * and the currency are what the pack list says. In any order: a refund that arrives first leaves nothing for the payment to grant.
 */
export async function recordPackEvent(ctx: MutationCtx, company: Doc<"companies">, event: PackEvent, now: number, /** Why no payment is granted here now. It is still kept, so money that arrived is never lost sight of. */ closed: string | null = null): Promise<{ state: Doc<"prospectorPurchases">["state"]; granted: number; takenBack: number; why: string | null }> {
  const row = await ctx.db.query("prospectorPurchases").withIndex("by_payment", (q) => q.eq("paymentId", event.paymentId)).first();
  const answer = (purchase: Pick<Doc<"prospectorPurchases">, "state" | "why">, granted = 0, takenBack = 0) => ({ state: purchase.state, granted, takenBack, why: purchase.why ?? null });
  if (row && row.companyId !== company._id) return { state: "refused", granted: 0, takenBack: 0, why: "This payment belongs to another company." };
  if (row?.events.includes(event.eventId)) return answer(row);
  const events = [...(row?.events ?? []), event.eventId].slice(-20);
  const save = async (change: Pick<Doc<"prospectorPurchases">, "state"> & Partial<Doc<"prospectorPurchases">>) => {
    if (row) {
      await ctx.db.patch(row._id, { ...change, events, updatedAt: now });
      return row._id;
    }
    return ctx.db.insert("prospectorPurchases", { companyId: company._id, paymentId: event.paymentId, cents: event.cents, currency: event.currency.toLowerCase().slice(0, 8), refundedCents: 0, ...change, events, createdAt: now, updatedAt: now });
  };
  const refuse = async (why: string) => {
    // A payment already granted or refunded keeps that: a stray event about it is noted and changes nothing.
    if (row && row.state !== "refused") {
      await ctx.db.patch(row._id, { events, updatedAt: now });
      return answer(row);
    }
    await save({ state: "refused", why });
    return answer({ state: "refused", why });
  };
  if (event.live) return refuse("It was paid with real money, and these credits aren't for sale.");

  if (event.kind === "refunded") {
    const lot = row ? await ctx.db.query("prospectorLots").withIndex("by_purchase", (q) => q.eq("purchaseId", row._id)).first() : null;
    if (!row || !lot) {
      await save({ state: "refunded", refundedCents: event.refundedCents ?? event.cents, why: "Refunded before it was granted, so it never is." });
      return answer({ state: "refunded", why: "Refunded before it was granted, so it never is." });
    }
    const refunded = Math.min(row.cents, Math.max(row.refundedCents, event.refundedCents ?? row.cents));
    const whole = refunded >= row.cents;
    // The share of the pack that was refunded, less what earlier refunds took. What was already used stays used: a balance never goes below zero.
    const owed = Math.ceil((lot.granted * refunded) / row.cents) - Math.ceil((lot.granted * row.refundedCents) / row.cents);
    const { wallet } = await bringUpToDate(ctx, company, now);
    const fresh = (await ctx.db.get(lot._id))!;
    const takenBack = Math.min(owed, fresh.remaining);
    if (takenBack > 0) await put(ctx, wallet, fresh, { key: `refund:${row._id}:${refunded}`, kind: "reversal", change: -takenBack, held: 0, ...(takenBack < owed ? { note: `${owed - takenBack} of the refunded credits were already used or set aside.` } : {}) }, now);
    if (whole && !fresh.closed) await close(ctx, wallet, fresh, "reversed", `reversal:${fresh._id}`, now);
    await save({ state: whole ? "refunded" : "granted", refundedCents: refunded });
    return answer({ state: whole ? "refunded" : "granted" }, 0, takenBack);
  }

  if (event.kind === "failed") return refuse("The payment didn't go through.");
  if (closed && row?.state !== "granted") return refuse(closed);
  if (row?.state === "granted" || row?.state === "refunded") {
    await ctx.db.patch(row._id, { events, updatedAt: now });
    return answer(row);
  }
  const pack = packFor(event);
  if (!pack.ok) return refuse(pack.why);
  const purchaseId = (await save({ state: "granted", packId: pack.packId, cents: pack.pack.cents, why: undefined }))!;
  const { wallet } = await bringUpToDate(ctx, company, now);
  const lot = (await ctx.db.get(await ctx.db.insert("prospectorLots", { companyId: company._id, source: "purchased", policyVersion: POLICY.version, granted: pack.pack.credits, remaining: 0, purchaseId, createdAt: now })))!;
  await put(ctx, wallet, lot, { key: `purchase:${event.paymentId}`, kind: "purchase", change: pack.pack.credits, held: 0 }, now);
  return answer({ state: "granted" }, pack.pack.credits);
}

// ── Reconciling ───────────────────────────────────────────────────────────────────────────────────────

const MOST_ENTRIES = 12_000;

/**
 * Adds the whole ledger up again and compares it with every balance kept beside it. Reads only, and works whatever the switch says. `complete` is
 * false when a company has more entries than one read allows; what was added up is still right.
 */
export async function reconcile(ctx: Ctx, companyId: Id<"companies">): Promise<{ ok: boolean; complete: boolean; problems: string[]; entries: number; totals: { granted: number; purchased: number; used: number; ended: number; reversed: number; available: number; held: number } }> {
  const problems: string[] = [];
  const wallet = await walletOf(ctx, companyId);
  const lots = await ctx.db.query("prospectorLots").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(1000);
  const holds = await ctx.db.query("prospectorHolds").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "open")).take(1000);
  const totals = { granted: 0, purchased: 0, used: 0, ended: 0, reversed: 0, available: 0, held: 0 };
  let entries = 0;
  for (const lot of lots) {
    const rows = await ctx.db.query("prospectorWalletEntries").withIndex("by_lot", (q) => q.eq("lotId", lot._id)).take(MOST_ENTRIES - entries);
    entries += rows.length;
    let remaining = 0;
    let held = 0;
    for (const row of rows) {
      remaining += row.change;
      held += row.held;
      if (row.kind === "grant") totals.granted += row.change;
      if (row.kind === "purchase") totals.purchased += row.change;
      if (row.kind === "capture") totals.used -= row.held;
      if (row.kind === "expiry") totals.ended -= row.change;
      if (row.kind === "reversal") totals.reversed -= row.change;
      if (!policyNamed(row.policyVersion)) problems.push(`Entry ${row.key} names a policy that doesn't exist: ${row.policyVersion}.`);
    }
    if (entries >= MOST_ENTRIES) return { ok: problems.length === 0, complete: false, problems, entries, totals };
    const set = holds.reduce((sum, hold) => sum + hold.draws.filter((draw) => draw.lotId === lot._id).reduce((s, draw) => s + draw.credits, 0), 0);
    if (remaining !== lot.remaining) problems.push(`Lot ${lot._id} says ${lot.remaining} are left and its entries add up to ${remaining}.`);
    if (held !== set) problems.push(`Lot ${lot._id} has ${set} set aside by open work and its entries say ${held}.`);
    if (lot.closed && lot.remaining !== 0) problems.push(`Lot ${lot._id} is over and still has ${lot.remaining}.`);
    totals.available += remaining;
    totals.held += held;
  }
  if ((wallet?.available ?? 0) !== totals.available) problems.push(`The wallet says ${wallet?.available ?? 0} are free to use and its lots add up to ${totals.available}.`);
  if ((wallet?.held ?? 0) !== totals.held) problems.push(`The wallet says ${wallet?.held ?? 0} are set aside and its lots add up to ${totals.held}.`);
  if (totals.granted + totals.purchased !== totals.used + totals.ended + totals.reversed + totals.available + totals.held) problems.push("What came in isn't what was used, ended, taken back, set aside and left.");
  return { ok: problems.length === 0, complete: true, problems, entries, totals };
}
