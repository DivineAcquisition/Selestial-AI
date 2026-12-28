/**
 * The money rules for company-funded ACH: what a run needs, what the company has, and which amounts are already spoken
 * for. Whole US cents throughout. The fee buffer is a funding threshold: it is never sent, charged or taken from pay.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AchError, destination, enrolledAs, enrollment, type Balance, type Destination, type Enrollment, type Mode, type Sender, type Transfer } from "./stripeAch";

export const MINUTE = 60_000;
export const DAY = 1440 * MINUTE;
/** A balance older than this reads as unavailable and can't be approved against. */
export const BALANCE_FRESH = 15 * MINUTE;
/** Stripe's answer about a contractor's bank is asked again after a day, and always just before a run starts. */
export const ENROLLMENT_FRESH = DAY;
/** A run that hasn't started this long after its time is reviewed again, never sent late. */
export const WINDOW = 60 * MINUTE;
/** The most jobs one transfer can cover, so checking it and putting it back each fit in one transaction. */
export const JOBS_EACH = 150;
/** About how many jobs are put back in one transaction when a run ends early. The rest follow in their own. */
export const UNDO_JOBS = 40;

export type Funding = {
  contractorPayCents: number;
  feeBufferCents: number;
  requiredAvailableCents: number;
  /** Cleared funds, or null when the balance isn't known. Never a guess. */
  clearedAvailableCents: number | null;
  /** Other runs already sending, and transfers whose answer was lost: not spendable again. */
  heldCents: number;
  shortfallCents: number | null;
};

export function fundingFor(input: { payCents: readonly number[]; reserveCents: number; clearedAvailableCents: number | null; heldCents?: number }): Funding {
  const contractorPayCents = input.payCents.reduce((sum, cents) => sum + cents, 0);
  const feeBufferCents = input.reserveCents * input.payCents.length;
  const requiredAvailableCents = contractorPayCents + feeBufferCents;
  const heldCents = input.heldCents ?? 0;
  if (![contractorPayCents, feeBufferCents, requiredAvailableCents, heldCents, requiredAvailableCents + heldCents].every(Number.isSafeInteger) || input.payCents.some((cents) => cents <= 0) || input.reserveCents < 0)
    throw new Error("Amounts must be whole cents");
  return {
    contractorPayCents,
    feeBufferCents,
    requiredAvailableCents,
    clearedAvailableCents: input.clearedAvailableCents,
    heldCents,
    shortfallCents: input.clearedAvailableCents === null ? null : Math.max(0, requiredAvailableCents + heldCents - input.clearedAvailableCents),
  };
}

type Payment = Doc<"teamPayments">;
const needs = (p: Payment) => p.amountCents + (p.provider?.ach?.reserveCents ?? 0);

/** Transfers whose answer never came, so Stripe's balance may or may not already show them. */
export async function unanswered(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Payment[]> {
  const rows = await ctx.db.query("teamPayments").withIndex("by_company_payout", (q) => q.eq("companyId", companyId).eq("provider.state", "uncertain")).collect();
  return rows.filter((p) => p.provider?.adapter === "stripe_ach" && !p.provider.ref);
}

/** Approved transfers not yet requested, with the run each belongs to. */
export async function waiting(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<{ payment: Payment; batch: Doc<"payReleaseBatches"> }[]> {
  const rows = await ctx.db.query("teamPayments").withIndex("by_company_payout", (q) => q.eq("companyId", companyId).eq("provider.state", "reserved")).collect();
  const batches = new Map<string, Doc<"payReleaseBatches"> | null>();
  const out = [];
  for (const payment of rows) {
    if (payment.provider?.adapter !== "stripe_ach" || payment.status !== "started" || !payment.batchId) continue;
    if (!batches.has(payment.batchId)) batches.set(payment.batchId, await ctx.db.get(payment.batchId));
    const batch = batches.get(payment.batchId);
    if (batch) out.push({ payment, batch });
  }
  return out;
}

/** Still going out: its run hasn't been ended, and it wasn't left out when the run started. */
export const sendable = (p: Payment, batch: Doc<"payReleaseBatches">): boolean => batch.undo === undefined && p.provider?.failureCode === undefined;

/**
 * What this company already committed from the same account: transfers with no answer, runs that have started, and (for
 * a run planned for `before`) runs scheduled ahead of it. `except` is the run being checked.
 */
export async function committed(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, options: { except?: Id<"payReleaseBatches">; before?: number } = {}): Promise<number> {
  const lost = await unanswered(ctx, companyId);
  const ahead = (await waiting(ctx, companyId)).filter(({ payment, batch }) => sendable(payment, batch) && batch._id !== options.except && (batch.status === "submitted" || (batch.status === "scheduled" && options.before !== undefined && batch.scheduledFor <= options.before)));
  return lost.reduce((sum, p) => sum + needs(p), 0) + ahead.reduce((sum, row) => sum + needs(row.payment), 0);
}

// ── What Stripe last said ────────────────────────────────────────────────────────────────────────

export const balanceReadValidator = v.union(
  v.object({ ok: v.literal(true), balance: v.object({ availableCents: v.number(), inboundPendingCents: v.union(v.number(), v.null()), outboundPendingCents: v.union(v.number(), v.null()) }) }),
  v.object({ ok: v.literal(false), code: v.string() }),
);
export const enrollmentReadValidator = v.object({
  cleanerId: v.id("cleaners"), binding: v.string(),
  answer: v.union(v.object({ ok: v.literal(true), value: v.union(v.object({ ok: v.literal(true), last4: v.string() }), v.object({ ok: v.literal(false), code: v.string() })) }), v.object({ ok: v.literal(false), code: v.string() })),
});

export type BalanceRead = { ok: true; balance: Balance } | { ok: false; code: string };

export async function read<V>(work: Promise<V>): Promise<{ ok: true; value: V } | { ok: false; code: string }> {
  try {
    return { ok: true, value: await work };
  } catch (error) {
    return { ok: false, code: (error instanceof AchError && error.kind !== "unknown" && error.code) || "unreachable" };
  }
}

export async function balanceRow(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"achBalances"> | null> {
  return ctx.db.query("achBalances").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
}

/** The balance as it can be used at `now`: only a confirmed, recent one for this exact account. */
export function usableBalance(row: Doc<"achBalances"> | null, s: Pick<Sender, "mode" | "account">, now: number): { ok: true; row: Doc<"achBalances">; availableCents: number } | { ok: false; code: string | null } {
  if (!row || row.account !== s.account || row.mode !== s.mode) return { ok: false, code: "not_checked" };
  if (row.status !== "ok" || row.availableCents === undefined) return { ok: false, code: row.problem ?? "unreachable" };
  if (now - row.checkedAt > BALANCE_FRESH) return { ok: false, code: "stale" };
  return { ok: true, row, availableCents: row.availableCents };
}

export async function saveBalance(ctx: MutationCtx, companyId: Id<"companies">, s: Pick<Sender, "mode" | "account">, answer: BalanceRead): Promise<void> {
  const row = await balanceRow(ctx, companyId);
  const fields = {
    companyId, mode: s.mode, account: s.account, checkedAt: Date.now(),
    ...(answer.ok
      ? { status: "ok" as const, availableCents: answer.balance.availableCents, ...(answer.balance.inboundPendingCents !== null ? { inboundPendingCents: answer.balance.inboundPendingCents } : {}), ...(answer.balance.outboundPendingCents !== null ? { outboundPendingCents: answer.balance.outboundPendingCents } : {}) }
      : { status: "unavailable" as const, problem: answer.code }),
  };
  // Replaced whole, so an old figure never stands beside a newer "unavailable".
  if (row) await ctx.db.replace(row._id, fields);
  else await ctx.db.insert("achBalances", fields);
}

export async function enrollmentRow(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, cleanerId: Id<"cleaners">): Promise<Doc<"achEnrollments"> | null> {
  return ctx.db.query("achEnrollments").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId)).unique();
}

/** Stripe's answer for exactly this destination, still recent. A code from achWords.ts when it can't be used. */
export function usableEnrollment(row: Doc<"achEnrollments"> | null, t: Transfer, now: number): { ok: true; last4: string } | { ok: false; code: string } {
  if (!row || row.binding !== enrolledAs(t, t.mode)) return { ok: false, code: "not_checked" };
  if (row.status === "unavailable") return { ok: false, code: "unavailable" };
  if (row.status === "blocked" || !row.last4) return { ok: false, code: row.code ?? "bank_unusable" };
  if (now - row.checkedAt > ENROLLMENT_FRESH) return { ok: false, code: "stale" };
  return { ok: true, last4: row.last4 };
}

export type EnrollmentRead = { ok: true; value: Enrollment } | { ok: false; code: string };

export async function saveEnrollment(ctx: MutationCtx, companyId: Id<"companies">, cleanerId: Id<"cleaners">, bound: string, answer: EnrollmentRead): Promise<void> {
  const row = await enrollmentRow(ctx, companyId, cleanerId);
  const fields = {
    companyId, cleanerId, binding: bound, checkedAt: Date.now(),
    ...(!answer.ok ? { status: "unavailable" as const, code: "unavailable" } : answer.value.ok ? { status: "verified" as const, last4: answer.value.last4 } : { status: "blocked" as const, code: answer.value.code }),
  };
  if (row) await ctx.db.replace(row._id, fields);
  else await ctx.db.insert("achEnrollments", fields);
}

export type Target = { cleanerId: Id<"cleaners">; binding: string } & Pick<Destination, "recipient" | "bank">;

/**
 * Whether this contractor can be paid by ACH now, checked in order: Selestial's own records (an independent contractor
 * with confirmed direct deposit), the bank enrolled for exactly that preference, then Stripe's recent answer about it.
 */
export async function contractorTarget(
  ctx: QueryCtx | MutationCtx,
  s: Sender,
  cleaner: Pick<Doc<"cleaners">, "_id" | "companyId" | "engagement">,
  payout: Pick<Doc<"payoutPreferences">, "_id" | "method" | "status"> | null,
  now: number,
): Promise<{ ok: true; transfer: Transfer; last4: string } | { ok: false; code: string; transfer: Transfer | null }> {
  const no = (code: string, transfer: Transfer | null = null) => ({ ok: false as const, code, transfer });
  if (cleaner.engagement !== "contractor") return no("not_contractor");
  if (!payout) return no("no_method");
  if (payout.method !== "bank_transfer") return no("method_other");
  if (payout.status !== "confirmed") return no("method_unconfirmed");
  if (!s.destinations[cleaner._id]) return no("not_enrolled");
  const transfer = destination(s, cleaner._id, payout._id);
  if (!transfer) return no("method_changed");
  const answer = usableEnrollment(await enrollmentRow(ctx, cleaner.companyId, cleaner._id), transfer, now);
  return answer.ok ? { ok: true, transfer, last4: answer.last4 } : no(answer.code, transfer);
}

/** Asks Stripe about several contractors, a few at a time. */
export async function askEnrollments(company: string, mode: Mode, targets: readonly Target[]) {
  const out = [];
  for (let i = 0; i < targets.length; i += 5)
    out.push(...(await Promise.all(targets.slice(i, i + 5).map(async (t) => ({ cleanerId: t.cleanerId, binding: t.binding, answer: await read(enrollment(company, mode, t.cleanerId, t)) })))));
  return out;
}

// ── One at a time ────────────────────────────────────────────────────────────────────────────────

/** How long one funding check or one transfer may take before another worker may take over. */
export const LANE = { batch: 5 * MINUTE, payment: 2 * MINUTE } as const;

export async function laneRow(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"achLanes"> | null> {
  return ctx.db.query("achLanes").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
}

/** Takes the company's lane for `work`, or null while another worker has it. */
export async function takeLane(ctx: MutationCtx, companyId: Id<"companies">, work: string, ms: number): Promise<number | null> {
  const row = await laneRow(ctx, companyId);
  const now = Date.now();
  if (row?.work && row.until > now) return null;
  const token = (row?.token ?? 0) + 1;
  if (row) await ctx.db.patch(row._id, { work, token, until: now + ms });
  else await ctx.db.insert("achLanes", { companyId, work, token, until: now + ms });
  return token;
}

/** Whether this worker still has the lane. One that took too long has lost it and may not send. */
export async function hasLane(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, work: string, token: number | undefined): Promise<boolean> {
  const row = await laneRow(ctx, companyId);
  return row !== null && row.work === work && row.token === token && row.until > Date.now();
}

export async function leaveLane(ctx: MutationCtx, companyId: Id<"companies">, work: string, token?: number): Promise<void> {
  const row = await laneRow(ctx, companyId);
  if (row?.work === work && (token === undefined || row.token === token)) await ctx.db.patch(row._id, { work: null, until: 0 });
}
