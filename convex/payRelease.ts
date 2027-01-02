/**
 * Finance › Team Pay › Release: choosing whom to pay for a pay period, reviewing exactly what would be paid,
 * and paying it, outside Selestial (recorded here) through Stripe ACH, or through the development test provider.
 *
 * Team Pay stays the ledger (convex/teamPay.ts): earnings, approval, payments, corrections and statements. This
 * adds the review around a payment run:
 *  - per contractor, for the period: what was earned, what is still waiting for approval, what is ready, held,
 *    in flight and paid, and every reason something can't be paid with how to resolve it;
 *  - pauses that keep the amount owed, with a reason, a reviewer and a review date;
 *  - a review bound to the exact facts shown: any change after it refuses the release;
 *  - each recipient's jobs reserved in the same transaction as the approval, before anything external;
 *  - a review reminder on the company's clock that never pays anything.
 * Employees are paid through payroll and supplier workers through their company: never in a contractor release.
 * Classification is the worker's relationship type, never inferred from how they are paid.
 */
import { cleanerPayment } from "./lib/notices/crew";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { payoutOf } from "./lib/cleaners/guided";
import { PAY_METHOD_WORDS } from "./lib/cleaners/onboarding";
import { cleanerReadiness, companyFacts, readinessOf } from "./lib/cleaners/records";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { money } from "./lib/dispatch/pay";
import { achAlert, recipientStage, refuseImpersonation, runStage } from "./lib/finance/achRuns";
import { autopayProblem } from "./lib/finance/autopay";
import * as ach from "./lib/finance/stripeAch";
import { accountWords, contractorWords, stopWords, stripeReason } from "./lib/finance/achWords";
import { askEnrollments, balanceReadValidator, balanceRow, committed, contractorTarget, DAY, enrollmentReadValidator, fundingFor, hasLane, JOBS_EACH, LANE, laneRow, leaveLane, MINUTE, read, saveBalance, saveEnrollment, sendable, takeLane, unanswered, UNDO_JOBS, usableBalance, waiting, WINDOW, type Target } from "./lib/finance/achFunding";
import { PAYOUT_RATE_WORDS } from "./lib/finance/connectFees";
import { addFeesDue, bankRow, chargeMonth, chargeOf, connectApproved, connectBinding, connectConsent, connectGate, connectIsTest, connectPlan, connectRecipientStage, connectRunStage, connectSource, connectTimeline, feesOf, payeeRow, type ConnectPlan } from "./lib/finance/connectRuns";
import { payeeWords } from "./lib/finance/connectWords";
import { memberMayUse } from "./lib/areas";
import { holds, requireFinance } from "./lib/finance/authority";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { localMoment, momentWords, nextReviewOn, PAYOUT_WORDS, periodFor, routeAllowed, STATE_RANK, testLookup, testSubmit, type Route } from "./lib/finance/release";
import { teamPayMethodValidator, TEAM_PAY_METHODS, type PayoutState } from "./lib/finance/schema";
import { localDateKey, startOfLocalDate } from "./lib/finance/settings";
import { liveAdjustments, owedOn, paidSince, syncJobEarnings } from "./lib/finance/teamPay";
import { isOwner, roleOf } from "./lib/roles";

const { ownerMutation, ownerQuery } = areaBuilders("finance");
type Ctx = (QueryCtx | MutationCtx) & MemberAccess;
const SYSTEM: Actor = { kind: "system" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const routeValidator = v.union(v.literal("outside"), v.literal("test_provider"), v.literal("live_provider"), v.literal("connect"));

// ── Reading the period ───────────────────────────────────────────────────────────────────────────

type ItemState = "ready" | "held" | "review" | "in_flight" | "paid" | "excluded";
type Reason = { code: string; words: string; resolve: string };

function checkPeriod(from: string, to: string) {
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw userError("Choose a pay period: a start day on or before its end day.");
}

/** One call may look up only so many records, so past this many jobs a line says "Job" instead of its service. */
const NAMED = 2200;

/**
 * Everything not paid yet, whenever it was worked, and what was paid for this period. Of what was paid before, only a tip
 * that came after its payment matters. Read by status alone, a busy company's older paid jobs filled the places and this
 * period's own were never reached.
 */
async function loadEarnings(ctx: Ctx, fromStart: number, toEnd: number) {
  let cut = false;
  let partial = false;
  const most = async (rows: Promise<Doc<"earnings">[]>, limit: number) => {
    const got = await rows;
    if (got.length === limit) partial = true;
    return got;
  };
  const read = (status: Doc<"earnings">["status"], from: number, to = Number.MAX_SAFE_INTEGER) =>
    ctx.db.query("earnings").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("jobStartsAt", from).lt("jobStartsAt", to));
  const out: Doc<"earnings">[] = [];
  for (const status of ["approved", "payment_started", "calculated", "needs_review"] as const) {
    const rows = await most(read(status, 0).take(1500), 1500);
    // More approved work than one read holds: a transfer run says so instead of quietly paying part of it.
    if (status === "approved" && rows.length === 1500) cut = true;
    out.push(...rows);
  }
  out.push(...(await most(read("paid", fromStart, toEnd).take(1500), 1500)));
  const before = await most(read("paid", fromStart - 120 * 86_400_000, fromStart).order("desc").take(1500), 1500);
  const after = await most(read("paid", toEnd).order("desc").take(500), 500);
  out.push(...[...before, ...after].filter((e) => owedOn(e).lateTipCents > 0));
  return { rows: out, cut, partial };
}

/**
 * Everything the release screen and its review need, worked out once from the records. `period` decides what
 * "this period" means; anything approved and owed up to its last day is ready, so an older unpaid job is never
 * stranded by choosing a later period.
 */
export async function releaseFacts(ctx: Ctx, period: { from: string; to: string }, now: number) {
  checkPeriod(period.from, period.to);
  const tz = ctx.company.timezone;
  const fromStart = startOfLocalDate(period.from, tz);
  // The next local midnight, give or take a clock change; which day a job was on is decided by date keys below.
  const toEnd = startOfLocalDate(period.to, tz) + 25 * 3_600_000;
  const { rows: earnings, cut, partial } = await loadEarnings(ctx, fromStart, toEnd);
  const holds = await ctx.db.query("payHolds").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).take(500);
  const facts = await companyFacts(ctx, ctx.company);
  const today = localDateKey(now, tz);
  const settings = (await ctx.db.query("payReleaseSettings").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(1))[0] ?? null;
  const nextOn = nextReviewOn(settings, today);
  const byCleaner = new Map<string, Doc<"earnings">[]>();
  for (const e of earnings) {
    const list = byCleaner.get(e.cleanerId) ?? [];
    list.push(e);
    byCleaner.set(e.cleanerId, list);
  }
  // The day one was paid is never after the day that was recorded, so these hold every one paid in the period.
  const { payments: paidPayments, complete: paidComplete } = await paidSince(ctx, ctx.companyId, fromStart);
  let named = 0;
  const workers = [];
  const cleaners = new Map<string, { cleaner: Doc<"cleaners">; payout: Doc<"payoutPreferences"> | null }>();
  for (const [cleanerId, list] of byCleaner) {
    const cleaner = await ctx.db.get(cleanerId as Id<"cleaners">);
    if (!cleaner || cleaner.companyId !== ctx.companyId) continue;
    const payout = await payoutOf(ctx, ctx.companyId, cleaner._id);
    cleaners.set(cleaner._id, { cleaner, payout });
    const readiness = readinessOf(cleaner, facts, ctx.company, now);
    const own = holds.filter((h) => h.cleanerId === cleaner._id);
    const whole = own.filter((h) => h.earningIds.length === 0);
    const heldItems = new Set(own.flatMap((h) => h.earningIds as string[]));
    const reasons: Reason[] = [];
    const route = cleaner.engagement === "employee" ? "payroll" : cleaner.engagement === "subcontractor" ? "supplier" : "contractor";
    if (route === "payroll") reasons.push({ code: "employee", words: "Employee: gross pay goes through your payroll, not a contractor release.", resolve: "Use Team Pay's payroll export for their hours and gross pay." });
    if (route === "supplier") reasons.push({ code: "supplier", words: "Supplied by a subcontractor company, which is paid for their work.", resolve: "Pay the company under your agreement with it." });
    if (route === "contractor") {
      if (!payout) reasons.push({ code: "no_method", words: "Hasn't chosen how to be paid.", resolve: "They choose it in their onboarding link." });
      else if (payout.status !== "confirmed") reasons.push({ code: "unverified", words: `Pay method (${PAY_METHOD_WORDS[payout.method].label}) isn't verified yet.`, resolve: "Confirm it on their profile, under Onboarding." });
      // Only the pay method and the tax document stop a release. Earned pay is never held back for missing training,
      // a customer complaint or a late client payment, whatever the checklist says.
      for (const view of readiness.paymentBlockers.filter((view) => view.kind === "tax")) reasons.push({ code: "tax", words: `${view.label} isn't complete.`, resolve: "It's prepared from what they give in their pay step; check it on their profile." });
      for (const h of whole) reasons.push({ code: "paused", words: `Paused: ${h.reason}`, resolve: `Review by ${h.reviewOn}. Resume it to choose them again.` });
    }
    const warnings = route === "contractor" ? readiness.paymentBlockers.filter((view) => view.kind !== "tax" && view.kind !== "payment").map((view) => `Your checklist says ${view.label} holds up payment. Earned pay isn't withheld for it.`) : [];
    const jobs = await Promise.all(list.map((e) => ((named += 1) > NAMED ? null : ctx.db.get(e.jobId))));
    const items = list.map((e, index) => {
      const job = jobs[index];
      const date = localDateKey(e.jobStartsAt, tz);
      const owed = owedOn(e);
      const owedCents = owed.jobCents + owed.lateTipCents;
      let state: ItemState;
      let why: string | null = null;
      if (e.status === "paid" && owed.lateTipCents === 0) state = "paid";
      else if (e.status === "payment_started" && owed.lateTipCents === 0) {
        state = "in_flight";
        why = "Payment started; it counts as paid only once you confirm it arrived.";
      } else if (e.status === "calculated" || e.status === "needs_review") {
        state = "review";
        why = e.totalCents === null ? "Its pay can't be worked out yet." : "Approve it in Team Pay first.";
      } else if (heldItems.has(e._id)) {
        state = "held";
        why = own.find((h) => h.earningIds.includes(e._id))?.reason ?? "Paused.";
      } else if (reasons.length) {
        state = "excluded";
        why = reasons[0].words;
      } else if (date > period.to) {
        state = "excluded";
        why = "After this pay period.";
      } else state = "ready";
      return {
        earningId: e._id,
        jobId: e.jobId,
        date,
        service: job?.serviceSnapshot?.name ?? job?.serviceType ?? "Job",
        basis: e.basis,
        minutes: e.facts.paidMinutes,
        baseCents: e.baseCents,
        adjustmentCents: liveAdjustments(e),
        tipCents: e.tipCents,
        lateTipCents: owed.lateTipCents,
        totalCents: e.approved?.totalCents ?? e.totalCents,
        owedCents,
        status: e.status,
        completed: job?.status === "completed",
        approvedAt: e.approved?.at ?? null,
        state,
        why,
        inPeriod: date >= period.from && date <= period.to,
        bind: `${e._id}:${e.status}:${e.approved?.totalCents ?? ""}:${e.tipCents}:${e.tipsPaidCents ?? 0}`,
      };
    });
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const sum = (f: (i: (typeof items)[number]) => number) => items.reduce((s, i) => s + f(i), 0);
    const reviewers = new Map<string, string>();
    for (const h of own) if (!reviewers.has(h.reviewerId)) reviewers.set(h.reviewerId, (await ctx.db.get(h.reviewerId))?.name ?? "A team member");
    // Due: the next review day for anything earned before it, or two weeks after the job when no schedule is set.
    const oldestReady = items.find((i) => i.state === "ready" || i.state === "held" || i.state === "excluded");
    const dueOn = oldestReady ? (nextOn && oldestReady.date < nextOn ? nextOn : addDaysKey(oldestReady.date, 14)) : null;
    workers.push({
      cleanerId: cleaner._id,
      name: cleaner.name,
      engagement: cleaner.engagement,
      route,
      // Status and method name only. The handle, the address and any account detail never leave the payout record.
      method: payout ? { kind: payout.method, label: PAY_METHOD_WORDS[payout.method].label, verified: payout.status === "confirmed", id: payout._id as string, recordedAt: payout.recordedAt } : null,
      eligible: route === "contractor" && reasons.length === 0,
      reasons,
      warnings,
      holds: own.map((h) => ({ holdId: h._id, category: h.category, reason: h.reason, reviewer: reviewers.get(h.reviewerId)!, reviewOn: h.reviewOn, overdue: h.reviewOn < today, scope: h.earningIds.length ? `${h.earningIds.length} job${h.earningIds.length === 1 ? "" : "s"}` : "Everything owed" })),
      items,
      periodCents: sum((i) => (i.inPeriod && i.status !== "void" ? (i.totalCents ?? 0) : 0)),
      pendingReviewCents: sum((i) => (i.state === "review" ? (i.totalCents ?? 0) : 0)),
      readyCents: route === "contractor" && reasons.length === 0 ? sum((i) => (i.state === "ready" ? i.owedCents : 0)) : 0,
      heldCents: sum((i) => (i.state === "held" ? i.owedCents : 0)) + (whole.length ? sum((i) => (i.state === "excluded" && reasons.some((r) => r.code === "paused") ? i.owedCents : 0)) : 0),
      blockedCents: sum((i) => (i.state === "excluded" && i.date <= period.to ? i.owedCents : 0)),
      inFlightCents: sum((i) => (i.state === "in_flight" ? (i.totalCents ?? 0) : 0)),
      outstandingCents: sum((i) => (i.state === "ready" || i.state === "held" || i.state === "excluded" || i.state === "in_flight" ? i.owedCents || (i.totalCents ?? 0) : i.state === "review" ? (i.totalCents ?? 0) : 0)),
      paidCents: paidPayments.filter((p) => p.cleanerId === cleaner._id && p.provider?.state !== "returned" && p.paidOn && p.paidOn >= period.from && p.paidOn <= period.to).reduce((s, p) => s + p.amountCents, 0),
      dueOn,
      overdue: Boolean(dueOn && dueOn < today) || own.some((h) => h.reviewOn < today),
      bind: `${cleaner._id}:${cleaner.engagement}:${payout ? `${payout._id}:${payout.status}:${payout.method}:${payout.recordedAt}` : "none"}:${own.map((h) => h._id).join("+")}`,
    });
  }
  workers.sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.name.localeCompare(b.name));
  return { workers, settings, nextOn, today, tz, cut, partial: partial || !paidComplete, cleaners, earnings: new Map(earnings.map((e) => [e._id, e])) };
}

/** "Mar 1, 2027" from "2027-03-01". */
const dayWords = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const addDaysKey = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

/** The release screen for a pay period. Owner only, like everything in Team Pay. */
export const view = ownerQuery({
  args: { from: v.string(), to: v.string(), asOf: v.number() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const f = await releaseFacts(ctx, { from: args.from, to: args.to }, args.asOf);
    const sum = (k: "periodCents" | "pendingReviewCents" | "readyCents" | "heldCents" | "inFlightCents" | "paidCents" | "outstandingCents") => f.workers.reduce((s, w) => s + w[k], 0);
    const reminder = (await ctx.db.query("payReleaseReminders").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "open")).take(5))[0] ?? null;
    const time = f.settings?.time ?? "09:00";
    const contractors = f.workers.filter((w) => w.route === "contractor");
    return {
      period: { from: args.from, to: args.to },
      timezone: f.tz,
      totals: { periodCents: sum("periodCents"), outstandingCents: sum("outstandingCents"), pendingReviewCents: sum("pendingReviewCents"), readyCents: sum("readyCents"), heldCents: sum("heldCents"), inFlightCents: sum("inFlightCents"), paidCents: sum("paidCents") },
      contractors,
      /** Some kind of pay has more records than one look holds, so the figures here leave some out. */
      partial: f.partial,
      others: f.workers.filter((w) => w.route !== "contractor").map((w) => ({ cleanerId: w.cleanerId, name: w.name, route: w.route, reasons: w.reasons, outstandingCents: w.outstandingCents, inFlightCents: w.inFlightCents })),
      schedule: {
        cadence: f.settings?.cadence ?? "manual",
        startOn: f.settings?.startOn ?? null,
        time,
        next: f.nextOn ? { on: f.nextOn, at: localMoment(f.nextOn, time, f.tz), words: momentWords(localMoment(f.nextOn, time, f.tz), f.tz), period: f.settings && f.settings.cadence !== "once" ? periodFor(f.nextOn, f.settings.cadence) : null, cutoffWords: `Jobs through the end of ${addDaysKey(f.nextOn, -1)}, ${f.tz} time` } : null,
      },
      reminder: reminder ? { reminderId: reminder._id, reviewOn: reminder.reviewOn, period: reminder.period } : null,
      routes: { outside: routeAllowed("outside"), test: routeAllowed("test_provider"), live: achGate(ctx), sandbox: ach.sender(ctx.companyId)?.mode === "test", connect: await connectGate(ctx), connectSandbox: await connectIsTest(ctx, ctx.companyId) },
      methods: TEAM_PAY_METHODS,
    };
  },
});

// ── Pausing ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Pauses paying a contractor, or named jobs of theirs. The amount stays owed. A disputed amount always names its
 * jobs, so their other pay stays payable. Never automatic: a person, a reason, a reviewer, a review day.
 */
export const pause = ownerMutation({
  args: { cleanerId: v.id("cleaners"), earningIds: v.array(v.id("earnings")), category: v.union(v.literal("disputed_amount"), v.literal("verification"), v.literal("other")), reason: v.string(), reviewerId: v.id("members"), reviewOn: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "approve_earnings");
    const cleaner = await owned(ctx, args.cleanerId);
    const reason = args.reason.trim().slice(0, 300);
    if (reason.length < 5) throw userError("Say why it's paused. It stays on the record.");
    if (args.category === "disputed_amount" && args.earningIds.length === 0) throw userError("A disputed amount names the jobs in dispute, so their other pay stays payable.");
    const reviewer = await owned(ctx, args.reviewerId);
    if (!isOwner(reviewer.role)) throw userError("The reviewer must be someone who can approve pay.");
    const today = localDateKey(Date.now(), ctx.company.timezone);
    if (!DATE.test(args.reviewOn) || args.reviewOn < today) throw userError("Choose a review day from today on.");
    if (addDaysKey(today, 30) < args.reviewOn) throw userError("Choose a review day within 30 days. A pause is reviewed, not left open.");
    for (const id of args.earningIds) {
      const e = await owned(ctx, id);
      if (e.cleanerId !== cleaner._id) throw userError("These jobs aren't all theirs.");
      if (e.status === "payment_started" || e.status === "paid") throw userError("A job already being paid can't be paused. Cancel that payment first if it shouldn't go ahead.");
    }
    const holdId = await ctx.db.insert("payHolds", { companyId: ctx.companyId, cleanerId: cleaner._id, earningIds: args.earningIds, category: args.category, reason, reviewerId: reviewer._id, reviewOn: args.reviewOn, status: "active", createdBy: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.paused", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id }, data: { category: args.category, jobs: args.earningIds.length, reviewOn: args.reviewOn } });
    return { holdId };
  },
});

/** Ends a pause. Nothing is chosen for payment by it: the Owner selects them again in the next review. */
export const resume = ownerMutation({
  args: { holdId: v.id("payHolds"), note: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "approve_earnings");
    const hold = await owned(ctx, args.holdId);
    if (hold.status === "released") return { already: true, selected: [] as Id<"cleaners">[] };
    const note = args.note.trim().slice(0, 300);
    if (!note) throw userError("Say what was resolved.");
    await ctx.db.patch(hold._id, { status: "released", released: { at: Date.now(), by: ctx.member._id, note } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.resumed", actor: byMember(ctx), subject: { table: "cleaners", id: hold.cleanerId } });
    return { already: false, selected: [] as Id<"cleaners">[] };
  },
});

// ── Reviewing and releasing ──────────────────────────────────────────────────────────────────────

export type Facts = Awaited<ReturnType<typeof releaseFacts>>;

function selection(f: Facts, cleanerIds: Id<"cleaners">[]) {
  const chosen = f.workers.filter((w) => cleanerIds.includes(w.cleanerId));
  const recipients = chosen.filter((w) => w.eligible && w.readyCents > 0).map((w) => ({ worker: w, items: w.items.filter((i) => i.state === "ready" && i.owedCents > 0) }));
  const excluded = [
    ...chosen.filter((w) => !w.eligible || w.readyCents === 0).map((w) => ({ cleanerId: w.cleanerId, name: w.name, words: w.reasons[0]?.words ?? "Nothing ready to pay in this period.", resolve: w.reasons[0]?.resolve ?? null })),
    ...chosen.flatMap((w) => w.items.filter((i) => i.state === "held" || (i.state === "review" && w.eligible)).map((i) => ({ cleanerId: w.cleanerId, name: `${w.name}, ${i.service} on ${dayWords(i.date)}`, words: i.why ?? "Not ready.", resolve: i.state === "review" ? null : "Resume the pause to include it." }))),
  ];
  const unknown = cleanerIds.filter((id) => !f.workers.some((w) => w.cleanerId === id));
  return { recipients, excluded, unknown };
}

export type Selection = ReturnType<typeof selection>;

/** Whether this company may send ACH at all right now. Selestial Support never may. */
export function achGate(ctx: Pick<Ctx, "companyId" | "support">): ReturnType<typeof routeAllowed> {
  const found = ach.configured(ctx.companyId);
  if (ctx.support) return routeAllowed("live_provider");
  if (!found.ok) return found.problem === "not_configured" ? routeAllowed("live_provider") : { ok: false, words: "Your payout account setup needs attention before anything can be sent. See Set up bank transfers." };
  return ach.enabled(found.sender) ? { ok: true } : { ok: false, words: `ACH ${found.sender.mode === "test" ? "sandbox " : ""}sending is turned off here. Nothing can be sent. Record an outside payment instead.` };
}

const MONTH = 30 * DAY;

/**
 * Everything a company-funded ACH run stands on, worked out on the server: who it goes to and Stripe's answer about each,
 * the cleared balance, the fee buffer and what other runs already need. `now` decides what is recent. "Send now" needs
 * the money there already; a scheduled run may be approved ahead of the funds and is checked again when its time comes.
 */
async function achPlan(ctx: Ctx, f: Pick<Facts, "cleaners" | "cut">, sel: Selection, route: Route, now: number, scheduledFor: number | undefined) {
  if (route === "connect") {
    const connect = await connectPlan(ctx, f, sel.recipients.map((r) => ({ cleanerId: r.worker.cleanerId, name: r.worker.name, cents: r.worker.readyCents, jobs: r.items.length })), now, scheduledFor);
    return { gate: connect.gate, s: null, targets: sel.recipients.map(() => null), funding: null, balance: null, connect };
  }
  const s = route === "live_provider" ? ach.sender(ctx.companyId) : null;
  if (!s) return { gate: route === "live_provider" ? achGate(ctx) : routeAllowed(route), s: null, targets: sel.recipients.map(() => null), funding: null, balance: null };
  let gate = achGate(ctx);
  const stop = (words: string) => {
    if (gate.ok) gate = { ok: false, words };
  };
  const targets = [];
  for (const { worker } of sel.recipients) {
    const known = f.cleaners.get(worker.cleanerId)!;
    const target = await contractorTarget(ctx, s, known.cleaner, known.payout, now);
    targets.push(target);
    if (!target.ok) stop(`${worker.name}: ${contractorWords(target.code).words} ${contractorWords(target.code).next}`);
  }
  const crowded = sel.recipients.find((r) => r.items.length > JOBS_EACH);
  if (crowded) stop(`${crowded.worker.name} has more than ${JOBS_EACH} jobs to pay, which is too many for one transfer. Choose an earlier last day and pay them in order.`);
  if (f.cut) stop("There are too many approved jobs to check in one run. Pay some of them first.");
  if (scheduledFor !== undefined && (scheduledFor <= now || scheduledFor > now + MONTH)) stop("Choose a future time within 30 days, or send now.");
  const row = usableBalance(await balanceRow(ctx, ctx.companyId), s, now);
  const funding = sel.recipients.length === 0 ? null : fundingFor({ payCents: sel.recipients.map((r) => r.worker.readyCents), reserveCents: s.reserveCents, clearedAvailableCents: row.ok ? row.availableCents : null, heldCents: await committed(ctx, ctx.companyId, { before: scheduledFor ?? now }) });
  if (funding) {
    if (sel.recipients.length > 50 || funding.requiredAvailableCents > s.maxRunCents) stop(`This run is over your limit of 50 contractors and ${money(s.maxRunCents)} including the fee buffer.`);
    if (!row.ok) stop(row.code === "not_checked" || row.code === "stale" ? "Balance unavailable: it hasn't been checked in the last 15 minutes. Check it again before approving." : `Balance unavailable. ${accountWords(row.code).words} ${accountWords(row.code).next}`);
    else if (scheduledFor === undefined && funding.shortfallCents! > 0) stop(`Your cleared Stripe balance is ${money(funding.shortfallCents!)} short of this run. Add funds, or schedule it for when they clear. Nothing is sent until the whole run is covered.`);
  }
  return { gate, s, targets, funding, balance: row };
}
type Plan = Awaited<ReturnType<typeof achPlan>>;
/** What opening a run needs from a plan: a reviewed one, or a payday's under a standing authorization. */
export type RunPlan = Pick<Plan, "s" | "targets" | "funding"> & { connect?: ConnectPlan };
/** Every transfer, once the gate has passed: none may be missing. */
const transfersOf = (plan: Pick<Plan, "targets">) => plan.targets.map((t) => { if (!t?.ok) throw userError("Review the run again."); return { ...t.transfer, last4: t.last4 }; });

async function reviewFacts(ctx: Ctx, sel: Selection, plan: Plan, route: Route, scheduledFor: number, period: { from: string; to: string }) {
  const s = plan.s;
  return {
    company: ctx.companyId,
    role: ctx.role,
    ...(s ? {
      owner: ctx.member._id,
      // Where it would run and from which account; to whom and which bank; every amount; the currency and fee policy.
      environment: `${s.deployment}|${s.mode}`,
      source: s.account,
      destinations: plan.targets.map((t) => (t?.ok ? `${ach.binding(t.transfer)}:${t.last4}` : `blocked:${t?.code}`)).join("|"),
      amounts: sel.recipients.map((r) => r.items.map((i) => `${i.earningId}=${i.owedCents}+${i.lateTipCents}`).join(",")).join("|"),
      currency: "usd",
      fees: `buffer:${s.reserveCents}|limit:${s.maxRunCents}|company_pays`,
    } : {}),
    ...(plan.connect ? connectBinding(plan.connect, ctx.member._id, sel.recipients.map((r) => r.items.map((i) => `${i.earningId}=${i.owedCents}+${i.lateTipCents}`).join(","))) : {}),
    route,
    period: `${period.from}..${period.to}`,
    scheduledFor,
    recipients: sel.recipients.map((r) => `${r.worker.bind}=${r.items.map((i) => i.bind).join(",")}`).join(";"),
  };
}

/** What a run asks for, apart from the state it was reviewed in: a key used for one request is refused for any other. */
const requestOf = (args: { cleanerIds: string[]; from: string; to: string; route: Route; scheduledFor?: number; method?: string }) =>
  bindsTo("team_pay.request", { cleaners: [...args.cleanerIds].sort().join(","), period: `${args.from}..${args.to}`, route: args.route, scheduledFor: args.scheduledFor ?? "now", method: args.method ?? "" });

/** Exactly what would be paid, to whom, how and when, and what is left out and why. Changes nothing. */
export const preview = ownerQuery({
  args: {
    cleanerIds: v.array(v.id("cleaners")), from: v.string(), to: v.string(), route: routeValidator, scheduledFor: v.optional(v.number()),
    /** A day and time on the company's clock. The server works out the moment, so a device in another time zone can't shift it. */
    scheduledLocal: v.optional(v.object({ on: v.string(), time: v.string() })),
    asOf: v.number(),
  },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    if ((args.route === "live_provider" || args.route === "connect") && ctx.support) throw userError("Selestial Support can't review or send bank transfers. The Owner can.", "not_allowed");
    if (!Number.isSafeInteger(args.asOf) || (args.scheduledFor !== undefined && !Number.isSafeInteger(args.scheduledFor)))
      throw userError("Review the payment time.");
    if (args.scheduledLocal && (!DATE.test(args.scheduledLocal.on) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(args.scheduledLocal.time))) throw userError("Choose a day and a time.");
    const chosen = args.scheduledLocal ? localMoment(args.scheduledLocal.on, args.scheduledLocal.time, ctx.company.timezone) : args.scheduledFor;
    const f = await releaseFacts(ctx, { from: args.from, to: args.to }, args.asOf);
    const sel = selection(f, args.cleanerIds);
    const scheduledFor = chosen ?? args.asOf;
    const plan = await achPlan(ctx, f, sel, args.route, args.asOf, chosen);
    const { gate, targets, funding, s, connect } = plan;
    const total = sel.recipients.reduce((s, r) => s + r.items.reduce((t, i) => t + i.owedCents, 0), 0);
    const people = `${sel.recipients.length} contractor${sel.recipients.length === 1 ? "" : "s"}`;
    return {
      route: args.route,
      testMode: args.route === "test_provider" || s?.mode === "test" || (args.route === "connect" && (await connectIsTest(ctx, ctx.companyId))),
      gate,
      recipients: sel.recipients.map((r, i) => {
        const target = targets[i];
        const payee = connect?.payees[i];
        return { cleanerId: r.worker.cleanerId, name: r.worker.name, method: target?.ok ? `ACH to bank ending ${target.last4}` : payee?.ok ? `Bank ending ${payee.last4}` : r.worker.method?.label ?? null, blocked: target && !target.ok ? contractorWords(target.code) : payee && !payee.ok ? payeeWords(payee.code) : null, amountCents: r.items.reduce((t, i) => t + i.owedCents, 0), lines: r.items.map((i) => ({ earningId: i.earningId, date: i.date, service: i.service, basis: i.basis, baseCents: i.baseCents, tipCents: i.tipCents, adjustmentCents: i.adjustmentCents, owedCents: i.owedCents, lateTipCents: i.lateTipCents })), warnings: r.worker.warnings };
      }),
      excluded: sel.excluded,
      totalCents: total,
      feesCents: s ? null : 0,
      feesWords: connect?.own ? `Stripe charges your Stripe account for paying them: ${PAYOUT_RATE_WORDS}. Nothing comes off their pay.` : connect ? "Nothing is taken from contractor pay." : s ? "Stripe takes its actual fees from your Stripe balance, separately from pay. The buffer is held back as a safety margin: it isn't a fee quote and is never charged by Selestial." : args.route === "test_provider" ? "Test mode: no fees, and no real money moves." : "Selestial charges nothing for this. Any fee your bank or payment app charges isn't known here.",
      currency: "USD",
      funding: connect ? connectSource(connect) : s ? `${s.mode === "test" ? "Sandbox" : "Your company's"} Stripe balance, account ${ach.suffix(s.account)}` : args.route === "test_provider" ? "Test balance. No real money." : "Paid by you, outside Selestial, the way you usually pay.",
      /** The money this run needs from the company's own account. Null for a run that isn't sent by ACH. */
      plan: funding && s ? {
        ...funding,
        bufferPerTransferCents: s.reserveCents,
        inboundPendingCents: plan.balance?.ok ? plan.balance.row.inboundPendingCents ?? null : null,
        checkedAt: plan.balance?.ok ? plan.balance.row.checkedAt : null,
        projected: chosen !== undefined,
      } : null,
      /** The one charge to the company's bank, and when contractors can expect it. Null for any other way of paying. */
      charge: connect?.bank ? { cents: chargeOf(connect), payCents: total, feeCents: connect.fee.cents, payoutCents: connect.fee.payoutCents, dueCents: connect.fee.dueCents, bank: connect.bank.name, last4: connect.bank.last4, onWords: momentWords(connect.dates.charge, f.tz), clearsOn: localDateKey(connect.dates.clears, f.tz), paysOn: localDateKey(connect.dates.pays, f.tz) } : null,
      /** What Stripe last said is in the company's own balance, where that is what pays. */
      own: connect?.own ?? null,
      when: { scheduledFor, scheduled: chosen !== undefined, words: momentWords(scheduledFor, f.tz), timezone: f.tz, arrival: connect?.own ? "This is when it leaves your Stripe balance. It usually reaches their bank within 2 business days." : connect ? "This is when your bank is charged. Contractors are paid after it clears." : s ? "This is when it is sent. Bank arrival is later, typically up to 1 business day for ACH, and is confirmed separately." : args.route === "test_provider" ? "Test mode: nothing arrives in a bank." : "When it arrives depends on how you pay. It stays in flight until you confirm they received it." },
      lines: [
        `${money(total)} to ${people} for ${dayWords(args.from)} to ${dayWords(args.to)}.`,
        connect ? connectConsent(connect, ctx.company.name, f.tz) :
        s ? s.mode === "live" ? "I authorize these ACH transfers from our company's own Stripe balance. Our company pays Stripe's fees. Each transfer can succeed or fail on its own." : "Stripe sandbox only. No real money moves." :
        args.route === "test_provider" ? "Test mode: sent to the test provider only. No real money moves." : "Selestial doesn't send this money. Approving marks each payment started; pay them, then confirm each one arrived.",
      ],
      bindsTo: await bindsTo("team_pay.release", await reviewFacts(ctx, sel, plan, args.route, scheduledFor, { from: args.from, to: args.to })),
    };
  },
});

/**
 * Approves the release exactly as reviewed. Rechecks the company, role, finance authority, every amount, each
 * pay method's verification and each pause against the review; anything different refuses the whole release.
 * In the same transaction each recipient's jobs are reserved as a started payment, so nothing can be paid twice by
 * a concurrent release or outside record, and each gets its operation key before any external call.
 */
export const release = ownerMutation({
  args: {
    cleanerIds: v.array(v.id("cleaners")),
    from: v.string(),
    to: v.string(),
    route: routeValidator,
    scheduledFor: v.optional(v.number()),
    asOf: v.number(),
    method: v.optional(teamPayMethodValidator),
    bindsTo: v.string(),
    clientKey: v.string(),
    confirmed: v.boolean(),
  },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    if (!/^[\w-]{8,80}$/.test(args.clientKey)) throw userError("Reload the page and try again.");
    if (args.route === "live_provider" || args.route === "connect") refuseImpersonation(ctx.identity);
    const request = await requestOf(args);
    const repeat = (await ctx.db.query("payReleaseBatches").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", args.clientKey)).take(1))[0];
    if (repeat) {
      // The same click sent twice gets the first answer. The same key with anything else in it is refused.
      if ((repeat.request !== undefined && repeat.request !== request) || ((repeat.route === "live_provider" || repeat.route === "connect") && repeat.bindsTo !== args.bindsTo)) throw userError("This approval was already used for a different run. Review it again.");
      return { batchId: repeat._id, repeated: true, recipients: repeat.recipients.length, totalCents: repeat.totalCents };
    }
    if (!args.confirmed) throw userError("Confirm the release.");
    if (!Number.isSafeInteger(args.asOf) || (args.scheduledFor !== undefined &&
        (!Number.isSafeInteger(args.scheduledFor) || args.scheduledFor < Date.now() || args.scheduledFor > Date.now() + MONTH)))
      throw userError("Choose a time in the next 30 days or send now.");
    if (args.route === "outside" && !args.method) throw userError("Choose how you'll pay them.");
    const now = Date.now();
    // The review's own time is reused so the facts match; a review older than an hour is looked at again.
    if (args.asOf > now + 60_000 || now - args.asOf > 60 * 60_000) throw userError("This review is out of date. Review it again.");
    const period = { from: args.from, to: args.to };
    const f = await releaseFacts(ctx, period, args.asOf);
    const sel = selection(f, args.cleanerIds);
    const scheduledFor = args.scheduledFor ?? args.asOf;
    // What is recent is judged on the server's clock, never on the time the browser sent.
    const plan = await achPlan(ctx, f, sel, args.route, now, args.scheduledFor);
    if (!plan.gate.ok) throw userError(plan.gate.words);
    await requireSame(args.bindsTo, "team_pay.release", await reviewFacts(ctx, sel, plan, args.route, scheduledFor, period));
    if (sel.recipients.length === 0) throw userError("Nobody selected has anything ready to pay.");
    // "Now" is when it is approved, not when the review was opened: the hour a run has to start counts from here.
    return openRun(ctx, { sel, plan, route: args.route, period, scheduledFor: args.scheduledFor ?? now, bindsTo: args.bindsTo, clientKey: args.clientKey, request, method: args.method, earnings: f.earnings, now });
  },
});

/**
 * Opens an approved run: the run, one payment per recipient with its operation key, and every job and tip reserved, all
 * in the approving transaction, before anything external. The only way a run comes to exist.
 */
export async function openRun(ctx: MutationCtx & MemberAccess, input: { sel: Pick<Selection, "recipients">; plan: RunPlan; autopay?: Doc<"payReleaseBatches">["autopay"]; route: Route; period: { from: string; to: string }; scheduledFor: number; bindsTo: string; clientKey: string; request: string; earnings?: Facts["earnings"]; method?: Doc<"teamPayments">["method"]; now: number }) {
  const { sel, plan, route, period, scheduledFor, now } = input;
  const s = plan.s;
  const connect = route === "connect" ? connectApproved(plan.connect, scheduledFor) : null;
  const targets = s ? transfersOf(plan) : [];
  const batchId = await ctx.db.insert("payReleaseBatches", {
    companyId: ctx.companyId, route, period, recipients: [], totalCents: 0, feesCents: s || connect ? undefined : 0, reserveCents: s ? plan.funding!.feeBufferCents : undefined, currency: "usd",
    scheduledFor, approvedBy: ctx.member._id, approvedAt: now, bindsTo: input.bindsTo, clientKey: input.clientKey, request: input.request,
    ...(s ? { source: { mode: s.mode, account: s.account, deployment: s.deployment } } : {}),
    ...(connect ? { collection: connect.collection } : {}),
    ...(input.autopay ? { autopay: input.autopay } : {}),
    status: route === "outside" ? "submitted" : "scheduled",
  });
  const recipients: Batch["recipients"] = [];
  for (const r of sel.recipients) {
    const earnings = [];
    for (const item of r.items) {
      // As the facts read it in this same transaction, when they did: nobody else's change can come between.
      const e = input.earnings?.get(item.earningId) ?? (await ctx.db.get(item.earningId))!;
      const owed = owedOn(e);
      // Reserved here, in the same transaction as the approval: a concurrent release or outside record sees it taken.
      if (owed.jobCents + owed.lateTipCents === 0) throw userError("Something here was paid or changed since you reviewed it. Review it again.");
      earnings.push({ e, owed });
    }
    const amount = earnings.reduce((s, p) => s + p.owed.jobCents + p.owed.lateTipCents, 0);
    const operationKey = `rel_${batchId}_${r.worker.cleanerId}`;
    const reserved = { operationKey, state: "reserved" as const, history: [{ at: now, state: "reserved" as const, words: PAYOUT_WORDS.reserved }] };
    const paymentId: Id<"teamPayments"> = await ctx.db.insert("teamPayments", {
      companyId: ctx.companyId,
      cleanerId: r.worker.cleanerId,
      parts: earnings.map((p) => ({ earningId: p.e._id, jobCents: p.owed.jobCents, tipCents: p.owed.jobCents ? Math.max(0, p.e.tipCents - (p.e.tipsPaidCents ?? 0)) : p.owed.lateTipCents })),
      amountCents: amount,
      method: route !== "outside" ? "bank_transfer" : input.method!,
      status: "started",
      note: s || connect ? ((s ?? connect!.collection).mode === "live" ? "Company-funded ACH" : "Stripe sandbox. No real money.") : route === "test_provider" ? "Test mode release. No real money." : `Release for ${period.from} to ${period.to}.`,
      startedAt: now,
      recordedBy: ctx.member._id,
      clientKey: `${input.clientKey}-${r.worker.cleanerId}`.slice(0, 120),
      createdAt: now,
      updatedAt: now,
      batchId,
      provider: s ? { adapter: "stripe_ach" as const, ach: targets[recipients.length], ...reserved } : connect ? { adapter: "stripe_connect" as const, connect: connect.payees[recipients.length], ...reserved } : route === "test_provider" ? { adapter: "test" as const, ...reserved } : undefined,
    });
    for (const { e, owed } of earnings) {
      if (owed.jobCents) await ctx.db.patch(e._id, { status: "payment_started", paymentId, tipsPaidCents: Math.max(e.tipCents, e.tipsPaidCents ?? 0), updatedAt: now });
      else await ctx.db.patch(e._id, { tipsPaidCents: e.tipCents, updatedAt: now });
    }
    recipients.push({ cleanerId: r.worker.cleanerId, paymentId, amountCents: amount, operationKey });
  }
  const total = recipients.reduce((s, r) => s + r.amountCents, 0);
  if (s && (total !== plan.funding!.contractorPayCents || total + plan.funding!.feeBufferCents > s.maxRunCents || recipients.some((r, i) => r.amountCents !== sel.recipients[i].worker.readyCents || r.amountCents <= 0)))
    throw userError("Payment amounts changed. Review the run again.");
  if (connect && (total !== plan.connect!.cents || total + feesOf(connect.collection) !== connect.collection.cents || recipients.some((r, i) => r.amountCents !== sel.recipients[i].worker.readyCents || r.amountCents <= 0))) throw userError("Payment amounts changed. Review the run again.");
  await ctx.db.patch(batchId, { recipients, totalCents: total });
  // What earlier refused charges cost is on this run now, so no other run can carry it too.
  if (connect && connect.collection.fee.dueCents) await ctx.db.patch((await bankRow(ctx, ctx.companyId))!._id, { feesDueCents: undefined });
  if (connect) for (const cleanerId of plan.connect!.firsts) await chargeMonth(ctx, (await payeeRow(ctx, ctx.companyId, cleanerId))!, plan.connect!.month, batchId);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.released", actor: input.autopay ? SYSTEM : byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { batchId, route, ...(input.autopay ? { autopayRevision: input.autopay.revision, payday: input.autopay.dueOn } : {}), recipients: recipients.length, amountCents: total, scheduledFor, test: route === "test_provider" || s?.mode === "test" } });
  if (route !== "outside") await ctx.scheduler.runAt(scheduledFor, internal.payRelease.dispatch, { batchId });
  return { batchId, repeated: false, recipients: recipients.length, totalCents: total };
}

/**
 * Cancels what hasn't been sent: a whole scheduled run, or the transfers of a run already sending that Stripe was never
 * asked for. Each one's jobs and tips are owed again, once. A transfer already requested is left to its own status: the
 * same transaction that requests one checks it is still reserved, so the two can never both happen.
 */
export const cancelScheduled = ownerMutation({
  args: { batchId: v.id("payReleaseBatches"), reason: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const batch = await owned(ctx, args.batchId);
    const reason = args.reason.trim().slice(0, 300) || "Canceled before it was sent.";
    const canceled = await cancelUnsent(ctx, batch, reason, byMember(ctx), ctx.member._id);
    if (canceled === 0) throw userError("It was already submitted. Each payment's status is shown on its own.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.release_canceled", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { batchId: batch._id, transfers: canceled } });
    return { canceled, requested: batch.recipients.length - canceled };
  },
});

/** A run over Stripe Connect that ended before its bank was ever asked has nothing left to follow. */
const neverCharged = (batch: Doc<"payReleaseBatches">) => (batch.collection?.state === "ready" ? { collection: { ...batch.collection, state: "failed" as const, leaseUntil: 0 } } : {});

export async function cancelUnsent(ctx: MutationCtx, batch: Doc<"payReleaseBatches">, reason: string, actor: Actor, by: Id<"members">): Promise<number> {
  if (batch.status === "canceled" || batch.undo || (batch.status === "submitted" && batch.route !== "live_provider" && batch.route !== "connect")) return 0;
  let unsent = 0;
  for (const r of batch.recipients) if ((await ctx.db.get(r.paymentId))?.provider?.state === "reserved") unsent += 1;
  if (!unsent) return 0;
  const now = Date.now();
  await ctx.db.patch(batch._id, { undo: { state: "canceled", reason, ...(actor.kind === "member" ? { by } : {}), at: now }, ...(batch.status === "scheduled" ? { status: "canceled" as const, canceled: { at: now, by, reason }, ...neverCharged(batch) } : {}) });
  if (batch.collection?.state === "ready") await addFeesDue(ctx, batch.companyId, batch.collection.fee.dueCents);
  await undoUnsent(ctx, batch._id);
  // The company's money may already be on its way: whatever isn't paid out has to go back.
  if (batch.route === "connect" && batch.status === "submitted") await ctx.scheduler.runAfter(0, internal.connectPay.look, { batchId: batch._id });
  return unsent;
}

/**
 * Puts back what an ended run never sent: every job and tip owed again, once each. Nothing here can race a transfer,
 * because the run was marked ended first and every request checks that. A few payments a transaction, however large the run.
 */
export async function undoUnsent(ctx: MutationCtx, batchId: Id<"payReleaseBatches">): Promise<void> {
  const batch = (await ctx.db.get(batchId))!;
  if (!batch.undo) return;
  const { state, reason, code, by } = batch.undo;
  let jobs = 0;
  for (const r of batch.recipients) {
    const p = await ctx.db.get(r.paymentId);
    if (p?.provider?.state !== "reserved") continue;
    if (jobs > 0 && jobs + p.parts.length > UNDO_JOBS) {
      await ctx.scheduler.runAfter(0, internal.payRelease.undoRun, { batchId });
      return;
    }
    if (p.provider.failureCode) await leaveOut(ctx, p, p.provider.failureCode);
    else await settleNotPaid(ctx, p._id, state, reason, by ? { kind: "member", memberId: by } : SYSTEM, code);
    jobs += p.parts.length;
  }
}
export const undoRun = internalMutation({ args: { batchId: v.id("payReleaseBatches") }, handler: async (ctx, args) => undoUnsent(ctx, args.batchId) });

const leaveOut = (ctx: MutationCtx, p: Doc<"teamPayments">, code: string) => settleNotPaid(ctx, p._id, "failed", `${stopWords(code).words} Not sent.`, SYSTEM, code);

// ── Provider lifecycle ────────────────────────────────────────────────────────

export function withState(payment: Doc<"teamPayments">, state: PayoutState, extra: Partial<NonNullable<Doc<"teamPayments">["provider"]>> = {}) {
  const p = payment.provider!;
  const words = p.adapter !== "test" ? extra.failure ?? extra.achStatus ?? PAYOUT_WORDS[state] : PAYOUT_WORDS[state];
  return { ...p, ...extra, state, history: [...p.history, { at: Date.now(), state, words }].slice(-30) };
}

/**
 * A provider payout that did not happen: the payment is canceled with the reason and its jobs are owed again,
 * exactly as Team Pay's own cancel does. A payment the Owner already confirmed paid keeps its record; the jobs
 * are owed again and the return is on its history, so nobody is silently paid twice or not at all.
 */
export async function settleNotPaid(ctx: MutationCtx, paymentId: Id<"teamPayments">, state: "failed" | "returned" | "canceled", reason: string, actor: Actor, code?: string) {
  const payment = (await ctx.db.get(paymentId))!;
  const now = Date.now();
  if (payment.provider && STATE_RANK[payment.provider.state] >= STATE_RANK[state] && payment.provider.state !== "arrived" && payment.provider.state !== "submitted") return;
  const wasPaid = payment.status === "paid";
  await ctx.db.patch(payment._id, { status: wasPaid ? "paid" : "canceled", canceled: wasPaid ? undefined : { at: now, by: payment.recordedBy, reason: reason.slice(0, 300) }, provider: payment.provider ? withState(payment, state, { failure: reason.slice(0, 300), leaseUntil: 0, ...(code ? { failureCode: code } : {}) }) : undefined, updatedAt: now });
  const jobs = new Set<Id<"jobs">>();
  for (const part of payment.parts) {
    const e = await ctx.db.get(part.earningId);
    if (!e) continue;
    const tipsPaid = Math.max(0, (e.tipsPaidCents ?? 0) - part.tipCents);
    if (e.paymentId === payment._id && part.jobCents) await ctx.db.patch(e._id, { status: "approved", paymentId: undefined, tipsPaidCents: tipsPaid, updatedAt: now });
    else await ctx.db.patch(e._id, { tipsPaidCents: tipsPaid, updatedAt: now });
    jobs.add(e.jobId);
  }
  for (const jobId of jobs) {
    const job = await ctx.db.get(jobId);
    if (job) await syncJobEarnings(ctx, job, actor);
  }
  await recordEvent(ctx, { companyId: payment.companyId, type: `team_payment.${state}`, actor, subject: { table: "teamPayments", id: payment._id }, data: { amountCents: payment.amountCents, cleanerId: payment.cleanerId, reason: reason.slice(0, 120), ...(code ? { code } : {}) } });
  if (state !== "canceled") await cleanerPayment(ctx, payment._id, "pay_problem", actor);
}

/** Submits each reserved recipient once, with its operation key. Runs at the scheduled time. */
export const dispatch = internalMutation({
  args: { batchId: v.id("payReleaseBatches") },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch || batch.status === "canceled") return;
    if (batch.route === "live_provider") {
      if (batch.status === "scheduled" && batch.scheduledFor <= Date.now()) await pump(ctx, batch.companyId);
      return;
    }
    if (batch.route === "connect") {
      if (batch.status === "scheduled") await ctx.scheduler.runAfter(0, internal.connectPay.step, { batchId: batch._id });
      return;
    }
    if (batch.route !== "test_provider" || !routeAllowed("test_provider").ok) return;
    for (const r of batch.recipients) {
      const payment = await ctx.db.get(r.paymentId);
      if (!payment?.provider || payment.status !== "started" || payment.provider.state !== "reserved") continue;
      await submitOne(ctx, payment);
    }
    if (batch.status === "scheduled") await ctx.db.patch(batch._id, { status: "submitted" });
  },
});

// ── Company-funded ACH ───────────────────────────────────────────────────────────────────────────
//
// One company does one thing at a time: check a whole run's funds and banks, or request one transfer. The lane
// (lib/finance/achFunding.ts) is taken in a mutation, the network call happens in an action, and its answer comes back
// to a mutation that checks it still has the lane. Actions run at most once and may die at any point:
//  - before a transfer is authorized, nothing was sent, so the lane times out and the work is picked up again;
//  - after it is authorized, Stripe may have been asked, so the payment can only be read back, never asked for again.

type Payment = Doc<"teamPayments">;
type Batch = Doc<"payReleaseBatches">;

/** Gives the company's lane to whatever is next: a transfer of a run already sending, then the next run whose time has come. */
async function pump(ctx: MutationCtx, companyId: Id<"companies">): Promise<void> {
  const lane = await laneRow(ctx, companyId);
  if (lane?.work && lane.until > Date.now()) return;
  const queue = await waiting(ctx, companyId);
  const next = queue.filter(({ batch }) => batch.status === "submitted" && !batch.undo).sort((a, b) => (a.batch.startedAt ?? 0) - (b.batch.startedAt ?? 0) || a.payment._creationTime - b.payment._creationTime)[0];
  if (next?.payment.provider?.failureCode) {
    // Left out when its run started. Put back on its own, then on to whatever is next.
    await leaveOut(ctx, next.payment, next.payment.provider.failureCode);
    await ctx.scheduler.runAfter(0, internal.payRelease.pumpAch, { companyId });
    return;
  }
  if (next) {
    const token = await takeLane(ctx, companyId, next.payment._id, LANE.payment);
    if (token === null) return;
    await ctx.scheduler.runAfter(0, internal.payRelease.sendAch, { paymentId: next.payment._id, token });
    // If that worker dies, this gives the lane to whatever is next. Harmless when it didn't.
    await ctx.scheduler.runAfter(LANE.payment + 1000, internal.payRelease.pumpAch, { companyId });
    return;
  }
  const due = [...new Map(queue.filter(({ batch }) => batch.status === "scheduled" && batch.scheduledFor <= Date.now()).map(({ batch }) => [batch._id, batch])).values()].sort((a, b) => a.scheduledFor - b.scheduledFor || a.approvedAt - b.approvedAt);
  for (const batch of due) {
    if (Date.now() - batch.scheduledFor > WINDOW) {
      await stopRun(ctx, batch, "missed_window");
      continue;
    }
    if ((batch.checks ?? 0) >= 3) {
      await stopRun(ctx, batch, "balance_unavailable");
      continue;
    }
    const token = await takeLane(ctx, companyId, batch._id, LANE.batch);
    if (token === null) return;
    await ctx.db.patch(batch._id, { checks: (batch.checks ?? 0) + 1 });
    await ctx.scheduler.runAfter(0, internal.payRelease.checkBalance, { batchId: batch._id, token });
    await ctx.scheduler.runAfter(LANE.batch + 1000, internal.payRelease.pumpAch, { companyId });
    return;
  }
}

export const pumpAch = internalMutation({ args: { companyId: v.id("companies") }, handler: async (ctx, args) => pump(ctx, args.companyId) });

/** Stops a run before any transfer was requested: everything in it is owed again, and the Owner is told why. */
export async function stopRun(ctx: MutationCtx, batch: Batch, code: string, shortfallCents?: number): Promise<void> {
  const reason = `${stopWords(code).words} Nothing was sent.`;
  const now = Date.now();
  await ctx.db.patch(batch._id, { status: "canceled", canceled: { at: now, by: batch.approvedBy, reason }, undo: { state: "failed", reason, code, at: now }, stopped: { code, at: now, ...(shortfallCents ? { shortfallCents } : {}) }, ...neverCharged(batch) });
  if (batch.collection?.state === "ready") await addFeesDue(ctx, batch.companyId, batch.collection.fee.dueCents);
  await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.release_stopped", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId: batch._id, code, ...(shortfallCents ? { shortfallCents } : {}) } });
  await achAlert(ctx, batch.companyId, `run:${batch._id}:stopped`, "A pay run didn't send", `${stopWords(code).words} Nothing was sent and everyone's pay is owed again. ${stopWords(code).next}`);
  await undoUnsent(ctx, batch._id);
}

/** What must still be true of the run itself, just before the first transfer and before every one after it. */
async function runProblem(ctx: MutationCtx, batch: Batch): Promise<string | null> {
  const s = ach.sender(batch.companyId);
  if (!s) return "setup_changed";
  if (!ach.enabled(s)) return "sending_off";
  if (batch.route !== "live_provider" || !batch.source || batch.source.account !== s.account || batch.source.mode !== s.mode || batch.source.deployment !== s.deployment) return "setup_changed";
  if (batch.totalCents + (batch.reserveCents ?? 0) > s.maxRunCents) return "over_limit";
  return (await approvalProblem(ctx, batch)) ?? autopayProblem(ctx, batch);
}

/** What must still be true of any approved run before its money moves: its time, the company, and the Owner who approved it. */
export async function approvalProblem(ctx: MutationCtx, batch: Batch): Promise<string | null> {
  if (batch.scheduledFor > Date.now() || Date.now() - batch.scheduledFor > WINDOW) return "missed_window";
  return accessProblem(ctx, batch);
}

async function accessProblem(ctx: MutationCtx, batch: Batch): Promise<string | null> {
  const company = await ctx.db.get(batch.companyId);
  if (!company || company.suspendedAt || company.billingLockedAt || company.closingAt || company.deletedAt) return "company_locked";
  const owner = await ctx.db.get(batch.approvedBy);
  if (!owner || owner.companyId !== batch.companyId || owner.status !== "active" || !holds({ role: roleOf(owner.role), member: owner }, "initiate_payments") || !memberMayUse(owner, roleOf(owner.role), "finance")) return "owner_access";
  return null;
}

/** What must still be true of one contractor: the approved amounts, their bank and Stripe's answer about it, no pause, their tax form. */
async function recipientProblem(ctx: MutationCtx, p: Payment, batch: Batch): Promise<string | null> {
  const s = ach.sender(p.companyId)!;
  return owedProblem(ctx, p, batch, async (cleaner) => {
    const target = await contractorTarget(ctx, s, cleaner, await payoutOf(ctx, p.companyId, p.cleanerId), Date.now());
    if (!target.ok) return target.code;
    return ach.binding(target.transfer) !== ach.binding(p.provider?.ach ?? null) || target.last4 !== p.provider?.ach?.last4 ? "method_changed" : null;
  });
}

/** The same for any way of paying: the approved amounts, `payable` for that way, their tax form and no pause since. */
export async function owedProblem(ctx: MutationCtx, p: Payment, batch: Batch, payable: (cleaner: Doc<"cleaners">) => Promise<string | null>): Promise<string | null> {
  const row = batch.recipients.find((r) => r.paymentId === p._id);
  const cleaner = await ctx.db.get(p.cleanerId);
  if (!row || !cleaner || cleaner.companyId !== p.companyId || p.companyId !== batch.companyId || batch.approvedBy !== p.recordedBy || row.cleanerId !== p.cleanerId || row.amountCents !== p.amountCents || row.operationKey !== p.provider?.operationKey) return "amounts_changed";
  const blocked = await payable(cleaner);
  if (blocked) return blocked;
  const company = (await ctx.db.get(p.companyId))!;
  // Only this contractor's own rows: a run of 50 reads each of them in one transaction.
  const { readiness } = await cleanerReadiness(ctx, company, cleaner, Date.now());
  if (readiness.paymentBlockers.some((b) => b.kind === "tax")) return "tax";
  const pauses = await ctx.db.query("payHolds").withIndex("by_company_cleaner", (q) => q.eq("companyId", p.companyId).eq("cleanerId", p.cleanerId)).collect();
  if (pauses.some((h) => h.status === "active" && (!h.earningIds.length || p.parts.some((part) => h.earningIds.includes(part.earningId))))) return "held";
  for (const part of p.parts) {
    const e = await ctx.db.get(part.earningId);
    // The approved total, frozen while it is being paid. A tip that came since is owed on its own and changes nothing
    // here; a tip taken back since (less than what this pays) does.
    if (!e || e.companyId !== p.companyId || e.cleanerId !== p.cleanerId || (e.tipsPaidCents ?? 0) < part.tipCents || e.tipCents < (e.tipsPaidCents ?? 0) ||
        (part.jobCents && (e.paymentId !== p._id || e.status !== "payment_started" || e.approved === undefined || e.totalCents !== e.approved.totalCents || part.jobCents > e.approved.totalCents))) return "amounts_changed";
  }
  return null;
}

/** What the funding check asks Stripe about, for the worker that has the lane. IDs only. */
export const checkWork = internalQuery({
  args: { batchId: v.id("payReleaseBatches"), token: v.number() },
  handler: async (ctx, args): Promise<{ company: Id<"companies">; mode: ach.Mode; account: string; targets: Target[] } | null> => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch?.source || batch.status !== "scheduled" || !(await hasLane(ctx, batch.companyId, batch._id, args.token))) return null;
    const targets = [];
    for (const r of batch.recipients) {
      const t = (await ctx.db.get(r.paymentId))?.provider?.ach;
      if (t) targets.push({ cleanerId: r.cleanerId, binding: ach.enrolledAs(t, t.mode), recipient: t.recipient, bank: t.bank });
    }
    return { company: batch.companyId, mode: batch.source.mode, account: batch.source.account, targets };
  },
});

export const checkBalance = internalAction({
  args: { batchId: v.id("payReleaseBatches"), token: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const work = await ctx.runQuery(internal.payRelease.checkWork, args);
    if (!work) return;
    const enrollments = await askEnrollments(work.company, work.mode, work.targets);
    // Read last, so it is as close as it can be to the first transfer.
    const answer = await read(ach.balance(work.company, work));
    await ctx.runMutation(internal.payRelease.beginAch, { ...args, balance: answer.ok ? { ok: true as const, balance: answer.value } : answer, enrollments });
  },
});

/**
 * The run's one decision to start, before the first transfer: the company and its approval still stand, every contractor
 * still stands, and the cleared balance covers all of them, the whole fee buffer and everything already committed.
 * Short by a cent, or not known, and nothing is sent. A contractor who no longer qualifies is left out and owed again.
 */
export const beginAch = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), token: v.number(), balance: balanceReadValidator, enrollments: v.array(enrollmentReadValidator) },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch?.source || !(await hasLane(ctx, batch.companyId, batch._id, args.token))) return;
    const { companyId } = batch;
    await saveBalance(ctx, companyId, batch.source, args.balance);
    for (const row of args.enrollments) await saveEnrollment(ctx, companyId, row.cleanerId, row.binding, row.answer);
    if (batch.status === "scheduled") await startRun(ctx, batch, args.balance);
    await leaveLane(ctx, companyId, batch._id, args.token);
    await pump(ctx, companyId);
  },
});

async function startRun(ctx: MutationCtx, batch: Batch, balance: { ok: true; balance: ach.Balance } | { ok: false; code: string }) {
  const problem = await runProblem(ctx, batch);
  if (problem) return stopRun(ctx, batch, problem);
  if (!balance.ok) return stopRun(ctx, batch, "balance_unavailable");
  const going = [];
  const out = [];
  for (const r of batch.recipients) {
    const p = (await ctx.db.get(r.paymentId))!;
    const code = await recipientProblem(ctx, p, batch);
    if (code) out.push({ p, code });
    else going.push(p);
  }
  if (!going.length) return stopRun(ctx, batch, out[0]?.code ?? "amounts_changed");
  const funding = fundingFor({ payCents: going.map((p) => p.amountCents), reserveCents: going[0].provider!.ach!.reserveCents, clearedAvailableCents: balance.balance.availableCents, heldCents: await committed(ctx, batch.companyId, { except: batch._id }) });
  if (funding.shortfallCents! > 0) return stopRun(ctx, batch, "insufficient_funds", funding.shortfallCents!);
  const now = Date.now();
  await ctx.db.patch(batch._id, { status: "submitted", startedAt: now, availableCents: balance.balance.availableCents });
  await recordEvent(ctx, { companyId: batch.companyId, type: "team_pay.release_started", actor: SYSTEM, subject: { table: "companies", id: batch.companyId }, data: { batchId: batch._id, recipients: going.length, amountCents: funding.contractorPayCents, bufferCents: funding.feeBufferCents, availableCents: balance.balance.availableCents } });
  // Marked here, so none of them can be sent, and each put back in its own turn (pump).
  for (const { p, code } of out) await ctx.db.patch(p._id, { provider: { ...p.provider!, failureCode: code }, updatedAt: now });
  if (out.length) await notePartial(ctx, batch._id);
}

/** Tells the Owner once when some of a run went and some didn't. The run's own screen says which. */
export async function notePartial(ctx: MutationCtx, batchId: Id<"payReleaseBatches">): Promise<void> {
  const batch = (await ctx.db.get(batchId))!;
  await achAlert(ctx, batch.companyId, `run:${batchId}:partial`, "Part of a pay run wasn't sent", "Some transfers in your pay run were not sent. Their pay is owed again. The rest go on as you approved.");
}

type Work = { company: Id<"companies">; t: ach.Instruction; askedAt: number; ref?: string; generation: number };
const instruction = (p: Payment): ach.Instruction => {
  const { account, recipient, bank, mode, reserveCents, preference } = p.provider!.ach!;
  return { account, recipient, bank, mode, reserveCents, preference, amount: p.amountCents, key: p.provider!.operationKey };
};

/** One read of a payout at a time, whoever asked for it, and an answer that comes back late is dropped (saveAch). */
async function takeRead(ctx: MutationCtx, p: Payment): Promise<number | null> {
  const provider = p.provider!;
  const now = Date.now();
  if ((provider.leaseUntil ?? 0) > now) return null;
  const generation = (provider.attempts ?? 0) + 1;
  await ctx.db.patch(p._id, { provider: { ...provider, attempts: generation, leaseUntil: now + 2 * MINUTE } });
  return generation;
}

/**
 * What a worker may do about one payment. Reserved, with the lane: the transfer, once. Anything already requested: a
 * read of that payout, or of `recoverRef`, or a search for one whose answer was lost. Never a second request.
 */
export const achWork = internalMutation({
  args: { paymentId: v.id("teamPayments"), token: v.optional(v.number()), recoverRef: v.optional(v.string()), search: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<Work | null> => {
    const p = await ctx.db.get(args.paymentId);
    const provider = p?.provider;
    if (!p || provider?.adapter !== "stripe_ach" || !provider.ach || !p.batchId || p.status === "canceled") return null;
    if (provider.state === "reserved") {
      const batch = await ctx.db.get(p.batchId);
      if (args.recoverRef || args.search || batch?.status !== "submitted" || !sendable(p, batch) || !(await hasLane(ctx, p.companyId, p._id, args.token))) return null;
      return { company: p.companyId, t: instruction(p), askedAt: Date.now(), generation: 1 };
    }
    if (provider.state !== "uncertain" && provider.state !== "submitted") return null;
    const ref = provider.ref ?? args.recoverRef;
    if (args.search ? provider.ref !== undefined : !ref || !ach.isRef(ref)) return null;
    const generation = await takeRead(ctx, p);
    return generation === null ? null : { company: p.companyId, t: instruction(p), askedAt: provider.submittedAt ?? p.startedAt, ...(ref ? { ref } : {}), generation };
  },
});

/**
 * The last check, in the same transaction that marks the transfer as requested: everything the Owner approved still
 * holds, and the balance read a moment ago covers this transfer, its buffer and any transfer whose answer was lost.
 */
export const authorizeAch = internalMutation({
  args: { paymentId: v.id("teamPayments"), token: v.number(), balance: balanceReadValidator },
  handler: async (ctx, args): Promise<boolean> => {
    const p = await ctx.db.get(args.paymentId);
    // A worker that lost its lane, or a repeated delivery: nothing happens.
    if (!p?.batchId || p.provider?.adapter !== "stripe_ach" || !p.provider.ach || !(await hasLane(ctx, p.companyId, p._id, args.token))) return false;
    const batch = await ctx.db.get(p.batchId);
    if (p.status !== "started" || p.provider.state !== "reserved" || !batch || batch.status !== "submitted" || !sendable(p, batch)) {
      await leaveLane(ctx, p.companyId, p._id, args.token);
      await pump(ctx, p.companyId);
      return false;
    }
    await saveBalance(ctx, p.companyId, p.provider.ach, args.balance);
    let code = (await runProblem(ctx, batch)) ?? (await recipientProblem(ctx, p, batch));
    let shortfallCents = 0;
    if (!code && !args.balance.ok) code = "balance_unavailable";
    if (!code && args.balance.ok) {
      const lost = (await unanswered(ctx, p.companyId)).reduce((sum, row) => sum + row.amountCents + (row.provider?.ach?.reserveCents ?? 0), 0);
      shortfallCents = fundingFor({ payCents: [p.amountCents], reserveCents: p.provider.ach.reserveCents, clearedAvailableCents: args.balance.balance.availableCents, heldCents: lost }).shortfallCents!;
      if (shortfallCents > 0) code = "insufficient_funds";
    }
    if (code) {
      await settleNotPaid(ctx, p._id, "failed", `${stopWords(code).words} Not sent.`, SYSTEM, code);
      await notePartial(ctx, batch._id);
      await leaveLane(ctx, p.companyId, p._id, args.token);
      await pump(ctx, p.companyId);
      return false;
    }
    const now = Date.now();
    await ctx.db.patch(p._id, { provider: withState(p, "uncertain", { submittedAt: now, attempts: 1, leaseUntil: now + 2 * MINUTE, achStatus: "Asked Stripe to send it. Waiting for the answer." }), updatedAt: now });
    await recordEvent(ctx, { companyId: p.companyId, type: "team_payment.ach_requested", actor: SYSTEM, subject: { table: "teamPayments", id: p._id }, data: { amountCents: p.amountCents, batchId: p.batchId } });
    // Reading it back starts now, so it happens even if this worker dies before or after Stripe is asked.
    await ctx.scheduler.runAfter(5 * MINUTE, internal.payRelease.pollAch, { paymentId: p._id });
    return true;
  },
});

const POLL_FOR = 90 * DAY;

/** Reads a requested payout back: after 5 minutes, then hourly, then daily for 90 days. Works with sending turned off. */
export const pollAch = internalMutation({
  args: { paymentId: v.id("teamPayments") },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.paymentId);
    if (!p?.provider?.ach || p.status === "canceled" || (p.provider.state !== "uncertain" && p.provider.state !== "submitted")) return;
    const age = Date.now() - (p.provider.submittedAt ?? p.startedAt);
    if (age > POLL_FOR) return;
    // The next read is scheduled first, so a dropped worker never ends the checks.
    await ctx.scheduler.runAfter(age < 15 * MINUTE ? 5 * MINUTE : age < DAY / 2 ? 60 * MINUTE : DAY, internal.payRelease.pollAch, args);
    if (p.provider.ref) await ctx.scheduler.runAfter(0, internal.payRelease.sendAch, args);
    else await ctx.scheduler.runAfter(0, internal.payRelease.findAch, args);
  },
});

const resultValidator = v.object({ ref: v.string(), state: v.union(v.literal("pending"), v.literal("posted"), v.literal("review"), v.literal("canceled")), reason: v.optional(v.string()), estimatedFeeCents: v.optional(v.number()), left: v.optional(v.boolean()) });

/**
 * Records what Stripe said about one payout, once verified as exactly this one. An answer to an older question than the
 * latest is dropped. No answer leaves the payment reserved. Only Stripe's own "canceled", or its refusal of the request
 * with a full search finding nothing, makes the pay owed again.
 */
export const saveAch = internalMutation({
  args: { paymentId: v.id("teamPayments"), generation: v.number(), token: v.optional(v.number()), result: v.union(v.null(), resultValidator), refused: v.optional(v.object({ code: v.string(), nothingThere: v.boolean() })), searched: v.optional(v.object({ complete: v.boolean() })) },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.paymentId);
    if (!p) return;
    await applyAnswer(ctx, p, args);
    if (args.token !== undefined) {
      await leaveLane(ctx, p.companyId, p._id, args.token);
      await pump(ctx, p.companyId);
    }
  },
});

async function applyAnswer(ctx: MutationCtx, p: Payment, args: { generation: number; result: ach.Result | null; refused?: { code: string; nothingThere: boolean }; searched?: { complete: boolean } }) {
  const provider = p.provider;
  const { result } = args;
  if (provider?.adapter !== "stripe_ach" || provider.attempts !== args.generation || (provider.state !== "uncertain" && provider.state !== "submitted") || (provider.ref && result && result.ref !== provider.ref)) return;
  const now = Date.now();
  const paid = p.status === "paid";
  if (!result && args.refused?.nothingThere && !provider.ref) {
    await settleNotPaid(ctx, p._id, "failed", "Stripe didn't accept this transfer. Nothing was sent.", SYSTEM, `refused:${args.refused.code}`.slice(0, 80));
    if (p.batchId) await notePartial(ctx, p.batchId);
    return;
  }
  const ref = result?.ref ?? provider.ref;
  const known = { ...(ref ? { ref } : {}), leaseUntil: 0, lastCheckedAt: now, ...(args.searched ? { searched: { at: now, complete: args.searched.complete } } : {}), ...(result?.estimatedFeeCents !== undefined ? { estimatedFeeCents: result.estimatedFeeCents } : {}) };
  if (result?.state === "canceled") {
    const came = Boolean(provider.posted || result.left) || paid;
    await ctx.db.patch(p._id, { provider: { ...provider, ...known, achState: "canceled" } });
    await settleNotPaid(ctx, p._id, came ? "returned" : "canceled", came ? "The transfer came back. Their pay is owed again." : "Stripe canceled this transfer before it was sent. Their pay is owed again.", SYSTEM, provider.failureCode ?? "stripe_canceled");
    await holdReturned(ctx, p, came);
    return;
  }
  if (!result && provider.ref) {
    // Couldn't read it just now. What was last known stands.
    await ctx.db.patch(p._id, { provider: { ...provider, ...known } });
    return;
  }
  const words = !result ? "No answer from Stripe. It stays reserved while Selestial looks for it." : result.state === "posted" ? "It left your account. Confirm it once the contractor says it arrived." : result.state === "pending" ? "Stripe accepted it and is processing it." : `Stripe stopped it: ${stripeReason(result.reason)}. It stays reserved.`;
  const state: PayoutState = result?.state === "posted" ? "submitted" : "uncertain";
  const change = { ...known, achStatus: words, ...(result ? { achState: result.state, failureCode: result.state === "review" ? result.reason : undefined } : args.refused ? { failureCode: `refused:${args.refused.code}`.slice(0, 80) } : {}), ...(result?.left ? { posted: true } : {}) };
  const same = provider.achStatus === words && provider.state === state;
  await ctx.db.patch(p._id, { provider: same ? { ...provider, ...change } : withState(p, state, change), updatedAt: now });
  if (!same) await recordEvent(ctx, { companyId: p.companyId, type: "team_payment.ach_checked", actor: SYSTEM, subject: { table: "teamPayments", id: p._id }, data: { outcome: result?.state ?? "unknown", ...(result?.reason ? { code: result.reason } : {}) } });
  if (!result) await achAlert(ctx, p.companyId, `payment:${p._id}:unknown`, "A bank transfer has no answer yet", "Stripe didn't confirm one of your transfers. It stays reserved and won't be sent twice. Open the pay run to look for it.");
  if (result?.state === "review") await achAlert(ctx, p.companyId, `payment:${p._id}:stopped:${result.reason ?? "unknown"}`, paid ? "A transfer you confirmed has a problem" : "A bank transfer needs your attention", "Stripe reports that one of your transfers failed, came back or is waiting. Nothing is sent again until you review it.");
}

/** Pay that came back is owed again but paused, so no run picks it up until the Owner has looked into it. */
async function holdReturned(ctx: MutationCtx, p: Payment, came: boolean) {
  const members = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", p.companyId)).take(500);
  const reviewer = members.find((m) => m._id === p.recordedBy && m.status === "active" && isOwner(roleOf(m.role))) ?? members.find((m) => m.status === "active" && isOwner(roleOf(m.role)));
  const company = (await ctx.db.get(p.companyId))!;
  await ctx.db.insert("payHolds", { companyId: p.companyId, cleanerId: p.cleanerId, earningIds: p.parts.map((part) => part.earningId), category: "returned_payment", reason: came ? "A bank transfer for these jobs came back. Check their bank details before paying again." : "A bank transfer for these jobs was canceled at Stripe. Check why before paying again.", reviewerId: reviewer?._id ?? p.recordedBy, reviewOn: addDaysKey(localDateKey(Date.now(), company.timezone), 7), status: "active", createdBy: p.recordedBy, createdAt: Date.now() });
  await achAlert(ctx, p.companyId, `payment:${p._id}:returned`, came ? "A bank transfer came back" : "A bank transfer was canceled", "Their pay is owed again and paused until you review it. The original payment stays on the record.");
}

/** With the lane, requests one transfer. Without it, reads back one already requested. */
export const sendAch = internalAction({
  args: { paymentId: v.id("teamPayments"), token: v.optional(v.number()), recoverRef: v.optional(v.string()) },
  handler: async (ctx, args): Promise<void> => {
    const { paymentId, token } = args;
    const work: Work | null = await ctx.runMutation(internal.payRelease.achWork, args);
    if (!work) return;
    if (work.ref) {
      const result = await ach.payout(work.company, work.t, work.ref).catch(() => null);
      await ctx.runMutation(internal.payRelease.saveAch, { paymentId, generation: work.generation, result });
      return;
    }
    const answer = await read(ach.balance(work.company, work.t));
    if (!(await ctx.runMutation(internal.payRelease.authorizeAch, { paymentId, token: token!, balance: answer.ok ? { ok: true as const, balance: answer.value } : answer }))) return;
    let result: ach.Result | null = null;
    let refused: { code: string; nothingThere: boolean } | undefined;
    try {
      result = await ach.payout(work.company, work.t);
    } catch (error) {
      if (error instanceof ach.AchError && error.kind === "refused") {
        // Stripe says it didn't take the request. Believed only once its own list shows nothing under this key.
        const look = await ach.find(work.company, work.t, work.askedAt).catch(() => null);
        result = look?.found ?? null;
        refused = { code: error.code ?? "request", nothingThere: look !== null && look.complete && look.found === null };
      }
    }
    await ctx.runMutation(internal.payRelease.saveAch, { paymentId, generation: work.generation, token, result, ...(refused && !result ? { refused } : {}) });
  },
});

/** Looks through the company's own Stripe payouts for one whose answer was lost. Reads only; links it only when it matches exactly. */
export const findAch = internalAction({
  args: { paymentId: v.id("teamPayments") },
  handler: async (ctx, { paymentId }): Promise<void> => {
    const work: Work | null = await ctx.runMutation(internal.payRelease.achWork, { paymentId, search: true });
    if (!work) return;
    const look = await ach.find(work.company, work.t, work.askedAt).catch(() => null);
    await ctx.runMutation(internal.payRelease.saveAch, { paymentId, generation: work.generation, result: look?.found ?? null, searched: { complete: look?.complete ?? false } });
  },
});

/** Asks Stripe to cancel a payout it already stopped on, so nobody can retry it there. Moves no money. */
export const cancelAch = internalAction({
  args: { paymentId: v.id("teamPayments") },
  handler: async (ctx, { paymentId }): Promise<void> => {
    const work: Work | null = await ctx.runMutation(internal.payRelease.achWork, { paymentId });
    if (!work?.ref) return;
    const result = await ach.cancelStopped(work.company, work.t, work.ref).catch(() => null);
    await ctx.runMutation(internal.payRelease.saveAch, { paymentId, generation: work.generation, result });
  },
});

/**
 * For an operator with access to the deployment, after Stripe Support confirmed in writing that a request with no answer
 * was never created (docs/finance/company-ach.md). Refused while Stripe's list hasn't been searched in full since, or
 * within three days of the request. The pay is owed again but paused for the Owner's review.
 */
export const releaseUnanswered = internalMutation({
  args: { paymentId: v.id("teamPayments"), operationKey: v.string(), evidence: v.string() },
  handler: async (ctx, args) => {
    const p = await ctx.db.get(args.paymentId);
    const provider = p?.provider;
    if (!p || provider?.adapter !== "stripe_ach" || provider.operationKey !== args.operationKey || provider.state !== "uncertain" || provider.ref) throw userError("Only a transfer with no answer and no Stripe reference can be released.");
    if (args.evidence.trim().length < 20) throw userError("Say what Stripe confirmed, when, and the case number.");
    if (Date.now() - (provider.submittedAt ?? p.startedAt) < 3 * DAY || !provider.searched?.complete || Date.now() - provider.searched.at > DAY) throw userError("Wait three days and search Stripe's full list again first.");
    await settleNotPaid(ctx, p._id, "canceled", "Stripe confirmed this transfer was never created.", SYSTEM, "never_created");
    await holdReturned(ctx, p, false);
    await recordEvent(ctx, { companyId: p.companyId, type: "team_payment.ach_released", actor: SYSTEM, subject: { table: "teamPayments", id: p._id }, data: { evidence: args.evidence.trim().slice(0, 300) } });
    return { released: true };
  },
});

async function submitOne(ctx: MutationCtx, payment: Doc<"teamPayments">) {
  const answer = await testSubmit(ctx, { companyId: payment.companyId, cleanerId: payment.cleanerId, operationKey: payment.provider!.operationKey, amountCents: payment.amountCents });
  const now = Date.now();
  if (answer.kind === "accepted") await ctx.db.patch(payment._id, { provider: withState(payment, "submitted", { ref: answer.ref, submittedAt: now }), updatedAt: now });
  else if (answer.kind === "rejected") await settleNotPaid(ctx, payment._id, "failed", answer.reason, SYSTEM);
  else {
    await ctx.db.patch(payment._id, { provider: withState(payment, "uncertain", { submittedAt: now }), updatedAt: now });
    await ctx.scheduler.runAfter(60_000, internal.payRelease.reconcile, { paymentId: payment._id });
  }
}

/**
 * Looks a payout up by its operation key before anything is sent again. Found: its state is applied. Not found:
 * it is marked so the Owner can release the jobs or send it again with the same key. Never a new key.
 */
export const reconcile = internalMutation({
  args: { paymentId: v.id("teamPayments") },
  handler: async (ctx, args) => reconcileOne(ctx, args.paymentId),
});

async function reconcileOne(ctx: MutationCtx, paymentId: Id<"teamPayments">) {
  const payment = await ctx.db.get(paymentId);
  if (payment?.provider?.adapter !== "test" || (payment.provider.state !== "uncertain" && payment.provider.state !== "not_found")) return { state: payment?.provider?.state ?? null };
  const found = await testLookup(ctx, payment.provider.operationKey);
  const now = Date.now();
  if (!found.found) {
    await ctx.db.patch(payment._id, { provider: withState(payment, "not_found", { lastCheckedAt: now }), updatedAt: now });
    return { state: "not_found" as const };
  }
  if (found.companyId !== payment.companyId) return { state: payment.provider.state };
  if (found.state === "failed") {
    await settleNotPaid(ctx, payment._id, "failed", "The test provider refused this recipient.", SYSTEM);
    return { state: "failed" as const };
  }
  await ctx.db.patch(payment._id, { provider: withState(payment, found.state === "arrived" ? "arrived" : "submitted", { ref: found.ref, lastCheckedAt: now }), updatedAt: now });
  return { state: found.state };
}

/** The Owner's "check now" on a payout already requested: the same lookup, never a resend. Works with sending turned off. */
export const checkPayout = ownerMutation({
  args: { paymentId: v.id("teamPayments") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const payment = await owned(ctx, args.paymentId);
    if (payment.provider?.adapter === "stripe_ach") {
      if (payment.provider.ref) await ctx.scheduler.runAfter(0, internal.payRelease.sendAch, { paymentId: payment._id });
      else if (payment.provider.state === "uncertain") await ctx.scheduler.runAfter(0, internal.payRelease.findAch, { paymentId: payment._id });
      else throw userError("It hasn't been sent, so there is nothing to check.");
      return { state: payment.provider.state };
    }
    if (payment.provider?.adapter === "stripe_connect") {
      if (!payment.batchId || (payment.provider.state === "reserved" && (await ctx.db.get(payment.batchId))?.status !== "submitted")) throw userError("It hasn't been sent, so there is nothing to check.");
      await ctx.scheduler.runAfter(0, internal.connectPay.look, { batchId: payment.batchId });
      return { state: payment.provider.state };
    }
    return reconcileOne(ctx, args.paymentId);
  },
});

/**
 * Links a transfer whose answer was lost to the payout the Owner found in their own Stripe Dashboard. Nothing is taken on
 * trust: the account, contractor, bank, amount, currency, mode and operation key must all match, or it stays unlinked.
 */
export const linkPayout = ownerMutation({
  args: { paymentId: v.id("teamPayments"), ref: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const payment = await owned(ctx, args.paymentId);
    const ref = args.ref.trim();
    if (payment.provider?.adapter !== "stripe_ach" || payment.provider.state !== "uncertain" || payment.provider.ref) throw userError("Only a transfer with no answer can be linked.");
    if (!ach.isRef(ref)) throw userError("Copy the payout ID from Stripe. It starts with poi_.");
    await ctx.scheduler.runAfter(0, internal.payRelease.sendAch, { paymentId: payment._id, recoverRef: ref });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_payment.ach_link_requested", actor: byMember(ctx), subject: { table: "teamPayments", id: payment._id } });
    return null;
  },
});

/** Stops a failed or returned payout for good in the company's Stripe account, so its pay can be owed again. */
export const stopFailedPayout = ownerMutation({
  args: { paymentId: v.id("teamPayments"), confirmed: v.boolean() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    refuseImpersonation(ctx.identity);
    const payment = await owned(ctx, args.paymentId);
    if (payment.provider?.adapter !== "stripe_ach" || payment.provider.achState !== "review" || payment.provider.state !== "uncertain" || !payment.provider.ref) throw userError("Only a transfer Stripe has stopped can be ended here. Check its status first.");
    if (!args.confirmed) throw userError("Confirm that it should be stopped for good.");
    await ctx.scheduler.runAfter(0, internal.payRelease.cancelAch, { paymentId: payment._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_payment.ach_stop_requested", actor: byMember(ctx), subject: { table: "teamPayments", id: payment._id } });
    return null;
  },
});

/** After a lookup found nothing: send it again with the same operation key, or release the jobs to be owed again. */
export const resolveNotFound = ownerMutation({
  args: { paymentId: v.id("teamPayments"), action: v.union(v.literal("resend"), v.literal("release")) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const payment = await owned(ctx, args.paymentId);
    if (payment.provider?.adapter !== "test" || payment.provider.state !== "not_found" || payment.status !== "started") throw userError("Check the payout first. Only one the provider has no record of can be sent again or released.");
    if (!routeAllowed("test_provider").ok) throw userError(routeAllowed("test_provider").ok ? "" : "The test payout provider isn't turned on for this deployment.");
    if (args.action === "release") await settleNotPaid(ctx, payment._id, "canceled", "The provider had no record of it; released by the Owner.", byMember(ctx));
    else await submitOne(ctx, payment);
    return null;
  },
});

/**
 * Applies one provider notification: verified first (signature, then that the payout belongs to the company that
 * made it), applied once by its id, and never moving a payout backwards. Arrival is shown to the Owner, who still
 * confirms receipt; failure or a return makes the jobs owed again and keeps the history.
 */
export const applyProviderEvent = internalMutation({
  args: { eventId: v.string(), type: v.string(), operationKey: v.string() },
  handler: async (ctx, args) => {
    if ((await ctx.db.query("payProviderEvents").withIndex("by_event", (q) => q.eq("eventId", args.eventId)).take(1)).length) return { applied: false, why: "duplicate" };
    const payment = (await ctx.db.query("teamPayments").withIndex("by_operation", (q) => q.eq("provider.operationKey", args.operationKey)).take(1))[0];
    const transfer = await testLookup(ctx, args.operationKey);
    if (payment?.provider?.adapter !== "test" || !transfer.found || transfer.companyId !== payment.companyId) return { applied: false, why: "unknown_payout" };
    await ctx.db.insert("payProviderEvents", { companyId: payment.companyId, eventId: args.eventId.slice(0, 200), operationKey: args.operationKey, type: args.type.slice(0, 60), receivedAt: Date.now() });
    const next: PayoutState | null = args.type === "payout.paid" ? "arrived" : args.type === "payout.failed" ? "failed" : args.type === "payout.returned" ? "returned" : args.type === "payout.submitted" ? "submitted" : null;
    if (!next) return { applied: false, why: "ignored_type" };
    const current = payment.provider.state;
    if (STATE_RANK[next] <= STATE_RANK[current] || current === "failed" || current === "canceled" || current === "returned") return { applied: false, why: "older_than_current" };
    const row = (await ctx.db.query("testPayouts").withIndex("by_key", (q) => q.eq("operationKey", args.operationKey)).take(1))[0];
    if (row) await ctx.db.patch(row._id, { state: next });
    if (next === "failed" || next === "returned") await settleNotPaid(ctx, payment._id, next, next === "failed" ? "The provider reported the payout failed." : "The bank returned the payout.", SYSTEM);
    else await ctx.db.patch(payment._id, { provider: withState(payment, next, next === "arrived" ? { arrivedAt: Date.now() } : {}), updatedAt: Date.now() });
    return { applied: true, why: next };
  },
});

// The test provider's signed notifications arrive at /webhooks/pay-release-test (convex/http.ts) and go to applyProviderEvent.

// ── The review reminder ──────────────────────────────────────────────────────────────────────────

/** When to remind the Owner to review team pay. Manual approval is the default and stays the only way to pay. */
export const saveSchedule = ownerMutation({
  args: { cadence: v.union(v.literal("manual"), v.literal("once"), v.literal("weekly"), v.literal("biweekly")), startOn: v.optional(v.string()), time: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)) throw userError("Choose a time of day.");
    if (args.cadence !== "manual" && (!args.startOn || !DATE.test(args.startOn))) throw userError("Choose the first review day.");
    const today = localDateKey(Date.now(), ctx.company.timezone);
    if (args.cadence === "once" && args.startOn! < today) throw userError("Choose a review day from today on.");
    const row = (await ctx.db.query("payReleaseSettings").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(1))[0];
    const fields = { cadence: args.cadence, startOn: args.cadence === "manual" ? undefined : args.startOn, time: args.time, updatedBy: ctx.member._id, updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, { ...fields, remindedFor: undefined });
    else await ctx.db.insert("payReleaseSettings", { companyId: ctx.companyId, ...fields });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.schedule_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { cadence: args.cadence } });
    return null;
  },
});

export const dismissReminder = ownerMutation({
  args: { reminderId: v.id("payReleaseReminders") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const row = await owned(ctx, args.reminderId);
    if (row.status === "open") await ctx.db.patch(row._id, { status: "done", doneAt: Date.now() });
    return null;
  },
});

/** Hourly: opens the review reminder when a review day's time has come, a page of companies at a time. It never selects, approves or pays. */
export const remindSweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<number> => {
    const page = await ctx.db.query("payReleaseSettings").paginate({ cursor: args.cursor ?? null, numItems: 200 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.payRelease.remindSweep, { cursor: page.continueCursor });
    let opened = 0;
    for (const row of page.page) {
      if (row.cadence === "manual") continue;
      const company = await ctx.db.get(row.companyId);
      if (!company) continue;
      const today = localDateKey(Date.now(), company.timezone);
      const due = nextReviewOn(row, today);
      if (!due || due !== today || row.remindedFor === due || Date.now() < localMoment(due, row.time, company.timezone)) continue;
      const period = row.cadence === "once" ? { from: addDaysKey(due, -14), to: addDaysKey(due, -1) } : periodFor(due, row.cadence);
      await ctx.db.insert("payReleaseReminders", { companyId: row.companyId, reviewOn: due, period, status: "open", createdAt: Date.now() });
      await ctx.db.patch(row._id, { remindedFor: due });
      await recordEvent(ctx, { companyId: row.companyId, type: "team_pay.review_reminder", actor: SYSTEM, subject: { table: "companies", id: row.companyId }, data: { reviewOn: due } });
      opened += 1;
    }
    return opened;
  },
});

/** The runs released recently, with where each one and each transfer stands, worked out from the payments themselves. */
export const batches = ownerQuery({
  /** One run by its ID, however old. Without it, the newest. */
  args: { batchId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const id = args.batchId === undefined ? null : ctx.db.normalizeId("payReleaseBatches", args.batchId), one = id ? await ctx.db.get(id) : null;
    const rows = args.batchId !== undefined ? (one && one.companyId === ctx.companyId ? [one] : []) : await ctx.db.query("payReleaseBatches").withIndex("by_company_approved", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(20);
    const lane = await laneRow(ctx, ctx.companyId);
    const out = [];
    for (const b of rows) {
      const recipients = [];
      const connect = b.route === "connect";
      const live = b.route === "live_provider" || connect;
      const checking = live && b.status === "scheduled" && lane?.work === b._id;
      for (const r of b.recipients) {
        const p = await ctx.db.get(r.paymentId);
        const c = await ctx.db.get(r.cleanerId);
        const provider = p?.provider;
        recipients.push({
          paymentId: r.paymentId, name: c?.name ?? "Cleaner", amountCents: r.amountCents, status: p?.status ?? "canceled", paidOn: p?.paidOn ?? null,
          payout: provider ? { state: provider.state, words: PAYOUT_WORDS[provider.state], ref: provider.ref && !ctx.support ? ach.suffix(provider.ref) : null, history: provider.history } : null,
          transfer: live ? { ...(connect ? connectRecipientStage(p, b) : recipientStage(p, b, checking)), requestedAt: provider?.submittedAt ?? null, checkedAt: provider?.lastCheckedAt ?? null, estimatedFeeCents: provider?.estimatedFeeCents ?? null } : null,
        });
      }
      const scheduledWords = momentWords(b.scheduledFor, ctx.company.timezone);
      const approver = await ctx.db.get(b.approvedBy);
      out.push({
        batchId: b._id, route: b.route, testMode: b.source?.mode === "test" || b.collection?.mode === "test" || b.route === "test_provider", period: b.period, status: b.status, totalCents: b.totalCents, scheduledFor: b.scheduledFor, scheduledWords, approvedAt: b.approvedAt, recipients,
        run: live ? {
          ...(connect ? connectRunStage(b, recipients.map((r) => r.transfer!.stage), scheduledWords, ctx.company.timezone) : runStage(b, recipients.map((r) => r.transfer!.stage), checking, scheduledWords)),
          /** Where the company's own money is, step by step. Null for a run not paid over Stripe Connect. */
          collection: connect ? connectTimeline(b) : null,
          canCancel: !b.undo && recipients.some((r) => r.payout?.state === "reserved"),
          approvedBy: approver?.name ?? "An Owner", autopay: b.autopay ? { payday: b.autopay.dueOn, revision: b.autopay.revision } : null, startedAt: b.startedAt ?? null, bufferCents: b.reserveCents ?? 0, availableCents: b.availableCents ?? null, shortfallCents: b.stopped?.shortfallCents ?? null,
          next: b.stopped ? stopWords(b.stopped.code).next : null,
          actualFees: b.actualFees ? { cents: b.actualFees.cents, reference: b.actualFees.reference } : null,
          estimatedFeesCents: recipients.some((r) => r.transfer!.estimatedFeeCents !== null) ? recipients.reduce((sum, r) => sum + (r.transfer!.estimatedFeeCents ?? 0), 0) : null,
        } : null,
      });
    }
    return out;
  },
});
