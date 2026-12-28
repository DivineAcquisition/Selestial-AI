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
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { payoutOf } from "./lib/cleaners/guided";
import { PAY_METHOD_WORDS } from "./lib/cleaners/onboarding";
import { companyFacts, readinessOf } from "./lib/cleaners/records";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { money } from "./lib/dispatch/pay";
import * as ach from "./lib/finance/stripeAch";
import { memberMayUse } from "./lib/areas";
import { holds, requireFinance } from "./lib/finance/authority";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { localMoment, momentWords, nextReviewOn, PAYOUT_WORDS, periodFor, routeAllowed, STATE_RANK, testLookup, testSubmit, type Route } from "./lib/finance/release";
import { teamPayMethodValidator, TEAM_PAY_METHODS, type PayoutState } from "./lib/finance/schema";
import { localDateKey, startOfLocalDate } from "./lib/finance/settings";
import { liveAdjustments, owedOn, syncJobEarnings } from "./lib/finance/teamPay";
import { isOwner, roleOf } from "./lib/roles";

const { ownerMutation, ownerQuery } = areaBuilders("finance");
type Ctx = (QueryCtx | MutationCtx) & MemberAccess;
const SYSTEM: Actor = { kind: "system" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const routeValidator = v.union(v.literal("outside"), v.literal("test_provider"), v.literal("live_provider"));

// ── Reading the period ───────────────────────────────────────────────────────────────────────────

type ItemState = "ready" | "held" | "review" | "in_flight" | "paid" | "excluded";
type Reason = { code: string; words: string; resolve: string };

function checkPeriod(from: string, to: string) {
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw userError("Choose a pay period: a start day on or before its end day.");
}

async function loadEarnings(ctx: Ctx, fromStart: number) {
  const out: Doc<"earnings">[] = [];
  for (const status of ["calculated", "needs_review", "approved", "payment_started", "paid"] as const) {
    out.push(
      ...(await ctx.db
        .query("earnings")
        .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("jobStartsAt", status === "paid" ? fromStart - 120 * 86_400_000 : 0))
        .take(600)),
    );
  }
  return out;
}

/**
 * Everything the release screen and its review need, worked out once from the records. `period` decides what
 * "this period" means; anything approved and owed up to its last day is ready, so an older unpaid job is never
 * stranded by choosing a later period.
 */
async function releaseFacts(ctx: Ctx, period: { from: string; to: string }, now: number) {
  checkPeriod(period.from, period.to);
  const tz = ctx.company.timezone;
  const fromStart = startOfLocalDate(period.from, tz);
  const toEnd = startOfLocalDate(period.to, tz) + 86_400_000; // the next local midnight, approximately; refined by date keys below
  void toEnd;
  const earnings = await loadEarnings(ctx, fromStart);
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
  const paidPayments = await ctx.db.query("teamPayments").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "paid").gte("createdAt", fromStart - 31 * 86_400_000)).take(800);
  const workers = [];
  for (const [cleanerId, list] of byCleaner) {
    const cleaner = await ctx.db.get(cleanerId as Id<"cleaners">);
    if (!cleaner || cleaner.companyId !== ctx.companyId) continue;
    const payout = await payoutOf(ctx, ctx.companyId, cleaner._id);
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
    const jobs = await Promise.all(list.map((e) => ctx.db.get(e.jobId)));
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
      method: payout ? { label: PAY_METHOD_WORDS[payout.method].label, verified: payout.status === "confirmed", id: payout._id as string, recordedAt: payout.recordedAt } : null,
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
      paidCents: paidPayments.filter((p) => p.cleanerId === cleaner._id && p.paidOn && p.paidOn >= period.from && p.paidOn <= period.to).reduce((s, p) => s + p.amountCents, 0),
      dueOn,
      overdue: Boolean(dueOn && dueOn < today) || own.some((h) => h.reviewOn < today),
      bind: `${cleaner._id}:${cleaner.engagement}:${payout ? `${payout._id}:${payout.status}:${payout.method}:${payout.recordedAt}` : "none"}:${own.map((h) => h._id).join("+")}`,
    });
  }
  workers.sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.name.localeCompare(b.name));
  return { workers, settings, nextOn, today, tz };
}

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
      others: f.workers.filter((w) => w.route !== "contractor").map((w) => ({ cleanerId: w.cleanerId, name: w.name, route: w.route, reasons: w.reasons, outstandingCents: w.outstandingCents })),
      schedule: {
        cadence: f.settings?.cadence ?? "manual",
        startOn: f.settings?.startOn ?? null,
        time,
        next: f.nextOn ? { on: f.nextOn, at: localMoment(f.nextOn, time, f.tz), words: momentWords(localMoment(f.nextOn, time, f.tz), f.tz), period: f.settings && f.settings.cadence !== "once" ? periodFor(f.nextOn, f.settings.cadence) : null, cutoffWords: `Jobs through the end of ${addDaysKey(f.nextOn, -1)}, ${f.tz} time` } : null,
      },
      reminder: reminder ? { reminderId: reminder._id, reviewOn: reminder.reviewOn, period: reminder.period } : null,
      routes: { outside: routeAllowed("outside"), test: routeAllowed("test_provider"), live: achGate(ctx), sandbox: ach.sender(ctx.companyId)?.mode === "test" },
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

type Facts = Awaited<ReturnType<typeof releaseFacts>>;

function selection(f: Facts, cleanerIds: Id<"cleaners">[]) {
  const chosen = f.workers.filter((w) => cleanerIds.includes(w.cleanerId));
  const recipients = chosen.filter((w) => w.eligible && w.readyCents > 0).map((w) => ({ worker: w, items: w.items.filter((i) => i.state === "ready" && i.owedCents > 0) }));
  const excluded = [
    ...chosen.filter((w) => !w.eligible || w.readyCents === 0).map((w) => ({ cleanerId: w.cleanerId, name: w.name, words: w.reasons[0]?.words ?? "Nothing ready to pay in this period.", resolve: w.reasons[0]?.resolve ?? null })),
    ...chosen.flatMap((w) => w.items.filter((i) => i.state === "held" || (i.state === "review" && w.eligible)).map((i) => ({ cleanerId: w.cleanerId, name: `${w.name}, ${i.service} on ${i.date}`, words: i.why ?? "Not ready.", resolve: i.state === "review" ? "Approve it in Team Pay." : "Resume the pause to include it." }))),
  ];
  const unknown = cleanerIds.filter((id) => !f.workers.some((w) => w.cleanerId === id));
  return { recipients, excluded, unknown };
}

function achGate(ctx: Ctx): ReturnType<typeof routeAllowed> {
  const s = ach.sender(ctx.companyId);
  return s && ach.enabled(s) && !ctx.support ? { ok: true } : routeAllowed("live_provider");
}

function achPlan(ctx: Ctx, sel: ReturnType<typeof selection>, route: Route) {
  const s = route === "live_provider" ? ach.sender(ctx.companyId) : null;
  let gate = route === "live_provider" ? achGate(ctx) : routeAllowed(route);
  const targets = sel.recipients.map(({ worker }) =>
    s && worker.engagement === "contractor" && worker.method?.verified && worker.method.label === PAY_METHOD_WORDS.bank_transfer.label
      ? ach.destination(s, worker.cleanerId, worker.method.id) : null);
  const reserve = (s?.reserveCents ?? 0) * targets.length;
  const amount = sel.recipients.reduce((sum, r) => sum + r.worker.readyCents, 0);
  if (s && gate.ok) {
    const missing = sel.recipients.filter((_, i) => !targets[i]).map(r => r.worker.name);
    if (missing.length) gate = { ok: false, words: "Confirm direct deposit and complete Stripe bank enrollment for " + missing.join(", ") + "." };
    else if (targets.length > 50 || !Number.isSafeInteger(amount + reserve) || amount + reserve > s.maxRunCents)
      gate = { ok: false, words: "Split this run. The limit is 50 contractors and " + money(s.maxRunCents) + " including the fee buffer." };
  }
  return { gate, targets, reserve, s };
}

async function reviewFacts(ctx: Ctx, f: Facts, sel: ReturnType<typeof selection>, route: Route, scheduledFor: number, period: { from: string; to: string }) {
  return {
    company: ctx.companyId,
    role: ctx.role,
    ...(route === "live_provider" ? { destinations: achPlan(ctx, sel, route).targets.map(ach.binding).join("|"), owner: ctx.member._id, amounts: sel.recipients.map(r => r.items.map(i => i.owedCents).join(",")).join("|") } : {}),
    route,
    period: `${period.from}..${period.to}`,
    scheduledFor,
    recipients: sel.recipients.map((r) => `${r.worker.bind}=${r.items.map((i) => i.bind).join(",")}`).join(";"),
  };
}

/** Exactly what would be paid, to whom, how and when, and what is left out and why. Changes nothing. */
export const preview = ownerQuery({
  args: { cleanerIds: v.array(v.id("cleaners")), from: v.string(), to: v.string(), route: routeValidator, scheduledFor: v.optional(v.number()), asOf: v.number() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    if (!Number.isSafeInteger(args.asOf) || (args.scheduledFor !== undefined && !Number.isSafeInteger(args.scheduledFor)))
      throw userError("Review the payment time.");
    const f = await releaseFacts(ctx, { from: args.from, to: args.to }, args.asOf);
    const sel = selection(f, args.cleanerIds);
    const scheduledFor = args.scheduledFor ?? args.asOf;
    const { gate, targets, reserve, s } = achPlan(ctx, sel, args.route);
    const total = sel.recipients.reduce((s, r) => s + r.items.reduce((t, i) => t + i.owedCents, 0), 0);
    return {
      route: args.route,
      testMode: args.route === "test_provider" || s?.mode === "test",
      gate,
      recipients: sel.recipients.map((r, i) => ({ cleanerId: r.worker.cleanerId, name: r.worker.name, method: targets[i] ? `ACH · method …${targets[i].bank.slice(-6)}` : r.worker.method?.label ?? null, amountCents: r.items.reduce((t, i) => t + i.owedCents, 0), lines: r.items.map((i) => ({ earningId: i.earningId, date: i.date, service: i.service, basis: i.basis, owedCents: i.owedCents, lateTipCents: i.lateTipCents })), warnings: r.worker.warnings })),
      excluded: sel.excluded,
      totalCents: total,
      feesCents: s ? null : 0,
      feesWords: s ? `Have ${money(total + reserve)} available, including a ${money(reserve)} buffer. Your company pays actual Stripe fees separately from contractor pay. The buffer is not a fee quote.` : args.route === "test_provider" ? "Test mode: no fees, and no real money moves." : "Selestial charges nothing for this. Any fee your bank or payment app charges isn't known here.",
      currency: "USD",
      funding: s ? `${s.mode === "test" ? "Sandbox" : "Company"} Stripe balance …${s.account.slice(-6)}` : args.route === "test_provider" ? "Test balance. No real money." : "Paid by you, outside Selestial, the way you usually pay.",
      when: { scheduledFor, words: momentWords(scheduledFor, f.tz), arrival: s ? "Submission time only. Confirm receipt after the bank credits each contractor." : args.route === "test_provider" ? "Test mode: nothing arrives in a bank." : "When it arrives depends on how you pay. It stays in flight until you confirm they received it." },
      lines: [
        `${money(total)} to ${sel.recipients.length} contractor${sel.recipients.length === 1 ? "" : "s"} for ${args.from} to ${args.to}.`,
        s ? s.mode === "live" ? "I authorize these ACH transfers from our company balance, including Stripe fees. Each transfer can succeed or fail separately." : "Stripe sandbox only. No real money moves." :
        args.route === "test_provider" ? "Test mode: sent to the test provider only. No real money moves." : "Selestial doesn't send this money. Approving marks each payment started; pay them, then confirm each one arrived.",
      ],
      bindsTo: await bindsTo("team_pay.release", await reviewFacts(ctx, f, sel, args.route, scheduledFor, { from: args.from, to: args.to })),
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
    const repeat = (await ctx.db.query("payReleaseBatches").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", args.clientKey)).take(1))[0];
    if (repeat) return { batchId: repeat._id, repeated: true, recipients: repeat.recipients.length, totalCents: repeat.totalCents };
    if (!args.confirmed) throw userError("Confirm the release.");
    if (!Number.isSafeInteger(args.asOf) || (args.scheduledFor !== undefined &&
        (!Number.isSafeInteger(args.scheduledFor) || args.scheduledFor < Date.now() || args.scheduledFor > Date.now() + 30 * 86_400_000)))
      throw userError("Choose a time in the next 30 days or send now.");
    if (args.route === "outside" && !args.method) throw userError("Choose how you'll pay them.");
    const now = Date.now();
    // The review's own time is reused so the facts match; a review older than an hour is looked at again.
    if (args.asOf > now + 60_000 || now - args.asOf > 60 * 60_000) throw userError("This review is out of date. Review it again.");
    const f = await releaseFacts(ctx, { from: args.from, to: args.to }, args.asOf);
    const sel = selection(f, args.cleanerIds);
    const scheduledFor = args.scheduledFor ?? args.asOf;
    const { gate, targets, reserve, s } = achPlan(ctx, sel, args.route);
    if (!gate.ok) throw userError(gate.words);
    await requireSame(args.bindsTo, "team_pay.release", await reviewFacts(ctx, f, sel, args.route, scheduledFor, { from: args.from, to: args.to }));
    if (sel.recipients.length === 0) throw userError("Nobody selected has anything ready to pay.");
    const route = args.route;
    const batchId = await ctx.db.insert("payReleaseBatches", { companyId: ctx.companyId, route, period: { from: args.from, to: args.to }, recipients: [], totalCents: 0, feesCents: s ? undefined : 0, reserveCents: s ? reserve : undefined, currency: "usd", scheduledFor, approvedBy: ctx.member._id, approvedAt: now, bindsTo: args.bindsTo, clientKey: args.clientKey, status: route === "outside" ? "submitted" : "scheduled" });
    const recipients = [];
    for (const r of sel.recipients) {
      const earnings = [];
      for (const item of r.items) {
        const e = (await ctx.db.get(item.earningId))!;
        const owed = owedOn(e);
        // Reserved here, in the same transaction as the approval: a concurrent release or outside record sees it taken.
        if (owed.jobCents + owed.lateTipCents === 0) throw userError("Something here was paid or changed since you reviewed it. Review it again.");
        earnings.push({ e, owed });
      }
      const amount = earnings.reduce((s, p) => s + p.owed.jobCents + p.owed.lateTipCents, 0);
      const operationKey = `rel_${batchId}_${r.worker.cleanerId}`;
      const paymentId = await ctx.db.insert("teamPayments", {
        companyId: ctx.companyId,
        cleanerId: r.worker.cleanerId,
        parts: earnings.map((p) => ({ earningId: p.e._id, jobCents: p.owed.jobCents, tipCents: p.owed.jobCents ? Math.max(0, p.e.tipCents - (p.e.tipsPaidCents ?? 0)) : p.owed.lateTipCents })),
        amountCents: amount,
        method: route !== "outside" ? "bank_transfer" : args.method!,
        status: "started",
        note: s ? (s.mode === "live" ? "Company-funded ACH" : "Stripe sandbox. No real money.") : route === "test_provider" ? "Test mode release. No real money." : `Release for ${args.from} to ${args.to}.`,
        startedAt: now,
        recordedBy: ctx.member._id,
        clientKey: `${args.clientKey}-${r.worker.cleanerId}`.slice(0, 120),
        createdAt: now,
        updatedAt: now,
        batchId,
        provider: s ? {
          adapter: "stripe_ach", ach: targets[recipients.length]!, operationKey, state: "reserved",
          history: [{ at: now, state: "reserved", words: PAYOUT_WORDS.reserved }],
        } : route === "test_provider" ? { adapter: "test", operationKey, state: "reserved", history: [{ at: now, state: "reserved", words: PAYOUT_WORDS.reserved }] } : undefined,
      });
      for (const { e, owed } of earnings) {
        if (owed.jobCents) await ctx.db.patch(e._id, { status: "payment_started", paymentId, tipsPaidCents: Math.max(e.tipCents, e.tipsPaidCents ?? 0), updatedAt: now });
        else await ctx.db.patch(e._id, { tipsPaidCents: e.tipCents, updatedAt: now });
      }
      recipients.push({ cleanerId: r.worker.cleanerId, paymentId, amountCents: amount, operationKey });
    }
    const total = recipients.reduce((s, r) => s + r.amountCents, 0);
    if (s && (!Number.isSafeInteger(total + reserve) || total + reserve > s.maxRunCents ||
        recipients.some((r, i) => r.amountCents !== sel.recipients[i].worker.readyCents || r.amountCents <= 0)))
      throw userError("Payment amounts changed. Review the run again.");
    await ctx.db.patch(batchId, { recipients, totalCents: total });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.released", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { batchId, route, recipients: recipients.length, amountCents: total, test: route === "test_provider" || s?.mode === "test" } });
    if (route !== "outside") await ctx.scheduler.runAt(scheduledFor, internal.payRelease.dispatch, { batchId });
    return { batchId, repeated: false, recipients: recipients.length, totalCents: total };
  },
});

/** Cancels a scheduled release before it is submitted. Each recipient's jobs are owed again. */
export const cancelScheduled = ownerMutation({
  args: { batchId: v.id("payReleaseBatches"), reason: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const batch = await owned(ctx, args.batchId);
    if (batch.status !== "scheduled") throw userError("It was already submitted. Each payment's status is shown on its own.");
    const reason = args.reason.trim().slice(0, 300) || "Canceled before it was sent.";
    for (const r of batch.recipients) await settleNotPaid(ctx, r.paymentId, "canceled", reason, byMember(ctx));
    await ctx.db.patch(batch._id, { status: "canceled", canceled: { at: Date.now(), by: ctx.member._id, reason } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.release_canceled", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { batchId: batch._id } });
    return null;
  },
});

// ── Provider lifecycle ────────────────────────────────────────────────────────

function withState(payment: Doc<"teamPayments">, state: PayoutState, extra: Partial<NonNullable<Doc<"teamPayments">["provider"]>> = {}) {
  const p = payment.provider!;
  const words = p.adapter === "stripe_ach" ? extra.failure ?? extra.achStatus ?? PAYOUT_WORDS[state] : PAYOUT_WORDS[state];
  return { ...p, ...extra, state, history: [...p.history, { at: Date.now(), state, words }].slice(-30) };
}

/**
 * A provider payout that did not happen: the payment is canceled with the reason and its jobs are owed again,
 * exactly as Team Pay's own cancel does. A payment the Owner already confirmed paid keeps its record; the jobs
 * are owed again and the return is on its history, so nobody is silently paid twice or not at all.
 */
async function settleNotPaid(ctx: MutationCtx, paymentId: Id<"teamPayments">, state: "failed" | "returned" | "canceled", reason: string, actor: Actor) {
  const payment = (await ctx.db.get(paymentId))!;
  const now = Date.now();
  if (payment.provider && STATE_RANK[payment.provider.state] >= STATE_RANK[state] && payment.provider.state !== "arrived" && payment.provider.state !== "submitted") return;
  const wasPaid = payment.status === "paid";
  await ctx.db.patch(payment._id, { status: wasPaid ? "paid" : "canceled", canceled: wasPaid ? undefined : { at: now, by: payment.recordedBy, reason: reason.slice(0, 300) }, provider: payment.provider ? withState(payment, state, { failure: reason.slice(0, 300) }) : undefined, updatedAt: now });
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
  await recordEvent(ctx, { companyId: payment.companyId, type: `team_payment.${state}`, actor, subject: { table: "teamPayments", id: payment._id }, data: { amountCents: payment.amountCents, cleanerId: payment.cleanerId, reason: reason.slice(0, 120) } });
}

/** Submits each reserved recipient once, with its operation key. Runs at the scheduled time. */
export const dispatch = internalMutation({
  args: { batchId: v.id("payReleaseBatches") },
  handler: async (ctx, args) => {
    const batch = await ctx.db.get(args.batchId);
    if (!batch || batch.status === "canceled") return;
    if (batch.route === "live_provider") {
      if (batch.status !== "scheduled" || batch.scheduledFor > Date.now()) return;
      const first = await ctx.db.get(batch.recipients[0].paymentId);
      const source = first?.provider?.ach;
      if (!source || first.companyId !== batch.companyId) return;
      const request = {
        batchId: batch._id, company: batch.companyId, account: source.account, mode: source.mode,
        amount: batch.totalCents, reserveCents: batch.reserveCents ?? 0,
      };
      await ctx.scheduler.runAfter(0, internal.payRelease.checkBalance, request);
      // Abandoned preflight: close only a run that has never entered dispatch.
      await ctx.scheduler.runAfter(5 * MINUTE, internal.payRelease.beginAch, { batchId: batch._id, funded: false });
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

export const checkBalance = internalAction({
  args: { batchId: v.id("payReleaseBatches"), company: v.string(), account: v.string(),
    mode: v.union(v.literal("test"), v.literal("live")), amount: v.number(), reserveCents: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const funded = await ach.funded(args.company, args).catch(() => false);
    await ctx.runMutation(internal.payRelease.beginAch, { batchId: args.batchId, funded });
  },
});

export const beginAch = internalMutation({
  args: { batchId: v.id("payReleaseBatches"), funded: v.boolean() },
  handler: async (ctx, { batchId, funded }) => {
    const batch = await ctx.db.get(batchId);
    if (!batch || batch.route !== "live_provider" || batch.status !== "scheduled" || batch.scheduledFor > Date.now()) return;
    if (!funded) {
      const reason = "Could not verify the full company balance including fees. No transfers requested.";
      for (const r of batch.recipients) await settleNotPaid(ctx, r.paymentId, "failed", reason, SYSTEM);
      await ctx.db.patch(batchId, { status: "canceled", canceled: { at: Date.now(), by: batch.approvedBy, reason } });
      return;
    }
    await ctx.db.patch(batchId, { status: "submitted" });
    for (const { paymentId } of batch.recipients) {
      await ctx.scheduler.runAfter(0, internal.payRelease.sendAch, { paymentId });
      // A dropped action can release only an untouched reservation, never an uncertain POST.
      await ctx.scheduler.runAfter(5 * MINUTE, internal.payRelease.authorizeAch, { paymentId, funded: false });
    }
  },
});

// Stripe actions perform network I/O only. A transaction fences every POST, including
// concurrent scheduler deliveries. Once uncertain, a payment can only be read back.
type Payment = Doc<"teamPayments">;
type Batch = Doc<"payReleaseBatches">;
type Work = { company: string; t: ach.Instruction; ref?: string; generation: number };
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

async function stillAuthorized(ctx: MutationCtx, p: Payment, batch: Batch) {
  const a = p.provider?.ach;
  const s = ach.sender(p.companyId);
  const row = batch.recipients.find(r => r.paymentId === p._id);
  if (!s || !a || !ach.enabled(s) || !row || batch.companyId !== p.companyId ||
      batch.approvedBy !== p.recordedBy || batch.route !== "live_provider" ||
      batch.status !== "submitted" || batch.scheduledFor > Date.now() ||
      Date.now() - batch.scheduledFor > 60 * MINUTE ||
      row.cleanerId !== p.cleanerId || row.amountCents !== p.amountCents || row.operationKey !== p.provider?.operationKey ||
      batch.totalCents + (batch.reserveCents ?? 0) > s.maxRunCents ||
      ach.binding(ach.destination(s, p.cleanerId, a.preference)) !== ach.binding(a)) return false;

  const company = await ctx.db.get(p.companyId);
  const owner = await ctx.db.get(p.recordedBy);
  const cleaner = await ctx.db.get(p.cleanerId);
  if (!company || company.suspendedAt || company.billingLockedAt || company.closingAt || company.deletedAt ||
      !owner || owner.companyId !== p.companyId || owner.status !== "active" ||
      !holds(roleOf(owner.role), "initiate_payments") || !memberMayUse(owner, roleOf(owner.role), "finance") ||
      !cleaner || cleaner.companyId !== p.companyId || cleaner.engagement !== "contractor") return false;
  const method = await payoutOf(ctx, p.companyId, p.cleanerId);
  if (method?._id !== a.preference || method.status !== "confirmed" || method.method !== "bank_transfer") return false;
  const readiness = readinessOf(cleaner, await companyFacts(ctx, company), company, Date.now());
  if (readiness.paymentBlockers.some(b => b.kind === "tax")) return false;
  const pauses = await ctx.db.query("payHolds").withIndex("by_company_cleaner",
    q => q.eq("companyId", p.companyId).eq("cleanerId", p.cleanerId)).collect();
  if (pauses.some(h => h.status === "active" && (!h.earningIds.length ||
      p.parts.some(part => h.earningIds.includes(part.earningId))))) return false;
  for (const part of p.parts) {
    const e = await ctx.db.get(part.earningId);
    if (!e || e.companyId !== p.companyId || e.cleanerId !== p.cleanerId ||
        (e.tipsPaidCents ?? 0) < part.tipCents ||
        (part.jobCents && (e.paymentId !== p._id || e.status !== "payment_started" ||
          (e.totalCents ?? 0) - e.tipCents !== part.jobCents - part.tipCents))) return false;
  }
  return true;
}

export const achWork = internalMutation({
  args: { paymentId: v.id("teamPayments"), readOnly: v.optional(v.boolean()), recoverRef: v.optional(v.string()), automatic: v.boolean() },
  handler: async (ctx, args): Promise<Work | null> => {
    const p = await ctx.db.get(args.paymentId);
    const provider = p?.provider;
    if (!p || !provider?.ach || provider.adapter !== "stripe_ach" || !p.batchId ||
        !["reserved", "uncertain", "submitted"].includes(provider.state) || p.status === "canceled") return null;
    const batch = await ctx.db.get(p.batchId);
    if (!batch || batch.status !== "submitted" || batch.route !== "live_provider") return null;
    const t = { ...provider.ach, amount: p.amountCents, key: provider.operationKey };
    const now = Date.now();
    const generation = (provider.attempts ?? 0) + 1;
    if (provider.state === "reserved") {
      if (args.readOnly || args.recoverRef || p.status !== "started") return null;
      // No POST until authorizeAch commits. A dropped preflight is safe to repeat.
      return { company: p.companyId, t, generation };
    }
    const ref = provider.ref ?? args.recoverRef;
    if (!ref || !/^poi_[A-Za-z0-9_]+$/.test(ref)) return null;
    if ((provider.leaseUntil ?? 0) > now) {
      if (args.automatic && provider.ref) await ctx.scheduler.runAfter(3 * MINUTE, internal.payRelease.sendAch, { paymentId: p._id, readOnly: true });
      return null;
    }
    if (args.automatic && provider.ref && now - (provider.submittedAt ?? p.startedAt) < 90 * DAY) {
      // Schedule before GET so a dropped action cannot terminate reconciliation.
      const delay = generation <= 3 ? 5 * MINUTE : generation <= 12 ? 60 * MINUTE : DAY;
      await ctx.scheduler.runAfter(delay, internal.payRelease.sendAch, { paymentId: p._id, readOnly: true });
    }
    await ctx.db.patch(p._id, { provider: { ...provider, attempts: generation, leaseUntil: now + 2 * MINUTE } });
    return { company: p.companyId, t, ref, generation };
  },
});

export const authorizeAch = internalMutation({
  args: { paymentId: v.id("teamPayments"), funded: v.boolean() },
  handler: async (ctx, args): Promise<boolean> => {
    const p = await ctx.db.get(args.paymentId);
    if (!p?.batchId || p.status !== "started" || p.provider?.adapter !== "stripe_ach" ||
        p.provider.state !== "reserved") return false;
    const batch = await ctx.db.get(p.batchId);
    if (!args.funded || !batch || !await stillAuthorized(ctx, p, batch)) {
      await settleNotPaid(ctx, p._id, "failed", args.funded
        ? "Authorization, hold, timing or bank details changed. Review this payment again."
        : "Company balance and fee coverage could not be verified. No transfer requested.", SYSTEM);
      return false;
    }
    const now = Date.now();
    await ctx.db.patch(p._id, { provider: withState(p, "uncertain", {
      submittedAt: now, attempts: 1, leaseUntil: now + 2 * MINUTE,
      achStatus: "Awaiting Stripe confirmation. If unresolved, reconcile in Stripe before paying again.",
    }), updatedAt: now });
    await recordEvent(ctx, { companyId: p.companyId, type: "team_payment.ach_requested", actor: SYSTEM,
      subject: { table: "teamPayments", id: p._id }, data: { amountCents: p.amountCents, batchId: p.batchId } });
    return true;
  },
});

export const saveAch = internalMutation({
  args: { paymentId: v.id("teamPayments"), generation: v.number(), automatic: v.boolean(),
    result: v.union(v.null(), v.object({ ref: v.string(), state: v.union(v.literal("pending"),
      v.literal("posted"), v.literal("review"), v.literal("canceled")) })) },
  handler: async (ctx, { paymentId, generation, result, automatic }) => {
    const p = await ctx.db.get(paymentId);
    const provider = p?.provider;
    if (!p || provider?.adapter !== "stripe_ach" || provider.attempts !== generation ||
        !["uncertain", "submitted"].includes(provider.state) || (provider.ref && result && result.ref !== provider.ref)) return;
    if (result?.state === "canceled") {
      if (!provider.ref) await ctx.db.patch(paymentId, { provider: { ...provider, ref: result.ref } });
      await settleNotPaid(ctx, paymentId, p.status === "paid" ? "returned" : "canceled",
        "Stripe canceled this payout. Earnings are owed again.", SYSTEM);
      return;
    }
    const now = Date.now();
    const ref = result?.ref ?? provider.ref;
    const state = result?.state === "posted" ? "submitted" : "uncertain";
    const words = result?.state === "posted" ? "ACH sent. Confirm only after receipt." :
      result?.state === "pending" ? "Stripe processing. Awaiting bank submission." :
      result?.state === "review" ? "Stripe needs attention. Check for a return or failed transfer. Pay remains reserved." :
      ref ? "Stripe status unavailable. Checking again." : "Unknown outcome. Reconcile in Stripe. Do not pay again.";
    const change = { ref, leaseUntil: 0, lastCheckedAt: now, achStatus: words };
    await ctx.db.patch(paymentId, { provider: provider.achStatus === words ? { ...provider, ...change } :
      withState(p, state, change), updatedAt: now });
    if (provider.achStatus !== words) await recordEvent(ctx, { companyId: p.companyId, type: "team_payment.ach_checked",
      actor: SYSTEM, subject: { table: "teamPayments", id: paymentId }, data: { outcome: result?.state ?? "unknown" } });
    if (automatic && ref && !provider.ref) {
      await ctx.scheduler.runAfter(5 * MINUTE, internal.payRelease.sendAch, { paymentId, readOnly: true });
    }
  },
});

export const sendAch = internalAction({
  // recoverRef is operator-only, for a lost creation response. Even then the Stripe
  // account, method, recipient, amount and original operation must all match.
  args: { paymentId: v.id("teamPayments"), readOnly: v.optional(v.boolean()), recoverRef: v.optional(v.string()), manual: v.optional(v.boolean()) },
  handler: async (ctx, { paymentId, readOnly, recoverRef, manual }): Promise<void> => {
    const work: Work | null = await ctx.runMutation(internal.payRelease.achWork, { paymentId, readOnly, recoverRef, automatic: !manual });
    if (!work) return;
    if (!work.ref) {
      const funded = await ach.funded(work.company, work.t).catch(() => false);
      if (!await ctx.runMutation(internal.payRelease.authorizeAch, { paymentId, funded })) return;
    }
    const result = await ach.payout(work.company, work.t, work.ref).catch(() => null);
    await ctx.runMutation(internal.payRelease.saveAch, { paymentId, generation: work.generation, result, automatic: !manual });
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

/** The Owner's "check now" on an uncertain payout: the same lookup, never a resend. */
export const checkPayout = ownerMutation({
  args: { paymentId: v.id("teamPayments") },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const payment = await owned(ctx, args.paymentId);
    if (payment.provider?.adapter === "stripe_ach") {
      if (!payment.provider.ref) throw userError("No verified Stripe reference. Reconcile with Stripe before taking further action.");
      await ctx.scheduler.runAfter(0, internal.payRelease.sendAch, { paymentId: payment._id, readOnly: true, manual: true });
      return { state: payment.provider.state };
    }
    return reconcileOne(ctx, args.paymentId);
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

/** Hourly: opens the review reminder when a review day's time has come. It never selects, approves or pays. */
export const remindSweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("payReleaseSettings").take(500);
    let opened = 0;
    for (const row of rows) {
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

/** The batches released recently, with each recipient's payout state, for the release history. */
export const batches = ownerQuery({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    const rows = await ctx.db.query("payReleaseBatches").withIndex("by_company_approved", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(20);
    const out = [];
    for (const b of rows) {
      const recipients = [];
      let sandbox = false;
      for (const r of b.recipients) {
        const p = await ctx.db.get(r.paymentId);
        if (p?.provider?.ach?.mode === "test") sandbox = true;
        const c = await ctx.db.get(r.cleanerId);
        recipients.push({ paymentId: r.paymentId, name: c?.name ?? "Cleaner", amountCents: r.amountCents, status: p?.status ?? "canceled", payout: p?.provider ? { state: p.provider.state, words: p.provider.adapter === "stripe_ach" ? p.provider.history.at(-1)?.words ?? PAYOUT_WORDS.reserved : PAYOUT_WORDS[p.provider.state], ref: p.provider.ref ? `…${p.provider.ref.slice(-6)}` : null, history: p.provider.history } : null });
      }
      out.push({ batchId: b._id, route: b.route, testMode: sandbox || b.route === "test_provider", period: b.period, status: b.status, totalCents: b.totalCents, scheduledWords: momentWords(b.scheduledFor, ctx.company.timezone), approvedAt: b.approvedAt, recipients });
    }
    return out;
  },
});
