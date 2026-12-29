/**
 * Finance › Team Pay › Pay run › Autopay: an Owner's standing authorization to pay named contractors on a schedule, from
 * the company's own Stripe account (docs/finance/company-ach-autopay.md).
 *
 * It is a different thing from the review reminder, which never pays, and nothing turns one into the other. It is off
 * unless ACH_AUTOPAY is "on", and one-time runs never depend on it. It has no way of its own to send: a payday opens an
 * ordinary run (openRun in convex/payRelease.ts), so the reservation, funding check, banks, one-at-a-time sending, reading
 * back and history are the same ones, and every transfer is checked against the active authorization again as it goes.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { areaBuilders, type MemberAccess } from "./lib/builders";
import { payoutOf } from "./lib/cleaners/guided";
import { money } from "./lib/dispatch/pay";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { contractorTarget, fundingFor, JOBS_EACH, WINDOW } from "./lib/finance/achFunding";
import { achAlert, recipientStage, refuseImpersonation, runStage } from "./lib/finance/achRuns";
import { contractorWords, leftWords, stopWords } from "./lib/finance/achWords";
import { requireFinance } from "./lib/finance/authority";
import { authorizationProblem, autopayOn, CADENCES, cutoffFor, paydayAfter, paydayBefore, planOf, type Calendar } from "./lib/finance/autopay";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { localMoment, momentWords } from "./lib/finance/release";
import { localDateKey } from "./lib/finance/settings";
import * as ach from "./lib/finance/stripeAch";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { literals } from "./lib/statuses";
import { cancelUnsent, openRun, releaseFacts, type Facts, type RunPlan } from "./payRelease";

const { ownerMutation, ownerQuery } = areaBuilders("finance");
type Ctx = (QueryCtx | MutationCtx) & MemberAccess;
type Plan = Doc<"payAutopays">;
type Authorization = Doc<"payAutopayAuthorizations">;
const SYSTEM: Actor = { kind: "system" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const dayWords = (date: string, year = true) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const calendarOf = (a: Pick<Authorization, "firstOn" | "cadence" | "endOn">): Calendar => ({ firstOn: a.firstOn, cadence: a.cadence, endOn: a.endOn });

/** The next `count` paydays from a day on, each with its moment and what it covers. */
function upcoming(c: Calendar, after: string, time: string, timezone: string, count: number) {
  const out: { on: string; at: number; words: string; covers: string }[] = [];
  for (let on = paydayAfter(c, after); on && out.length < count; on = paydayAfter(c, on)) {
    const at = localMoment(on, time, timezone);
    out.push({ on, at, words: momentWords(at, timezone), covers: `Work through the end of ${dayWords(cutoffFor(on), false)} that you approved by then` });
  }
  return out;
}

// ── Reviewing and authorizing ────────────────────────────────────────────────────────────────────

const choices = {
  cadence: literals(CADENCES),
  firstOn: v.string(),
  time: v.string(),
  endOn: v.union(v.string(), v.null()),
  contractors: v.array(v.object({ cleanerId: v.id("cleaners"), capCents: v.number() })),
  runLimitCents: v.number(),
};
type Choices = { cadence: (typeof CADENCES)[number]; firstOn: string; time: string; endOn: string | null; contractors: { cleanerId: Id<"cleaners">; capCents: number }[]; runLimitCents: number };

const CADENCE_WORDS = { weekly: "Every week", biweekly: "Every two weeks", monthly: "Every month" } as const;

/** What these choices would authorize, worked out on the server, and everything that stops them. */
async function drafted(ctx: Ctx, args: Choices, now: number) {
  const tz = ctx.company.timezone;
  const found = ach.configured(ctx.companyId);
  const s = found.ok ? found.sender : null;
  const problems: string[] = [];
  if (!autopayOn()) problems.push("Recurring autopay is turned off here. You can still send and schedule each run yourself.");
  if (!s) problems.push("Finish setting up bank transfers first.");
  else if (!ach.enabled(s)) problems.push("ACH sending is turned off here.");
  const dated = DATE.test(args.firstOn) && TIME.test(args.time) && (args.endOn === null || DATE.test(args.endOn));
  const firstAt = dated ? localMoment(args.firstOn, args.time, tz) : null;
  if (firstAt === null) problems.push("Choose the first payday and its time.");
  else if (firstAt <= now) problems.push("Choose a first payday that hasn't passed.");
  else if (firstAt > now + 366 * 86_400_000) problems.push("Choose a first payday within a year.");
  if (dated && args.endOn !== null && args.endOn < args.firstOn) problems.push("The last payday is before the first one.");
  if (!args.contractors.length) problems.push("Choose at least one contractor.");
  if (args.contractors.length > 50) problems.push("Autopay can cover up to 50 contractors.");
  if (new Set(args.contractors.map((c) => c.cleanerId)).size !== args.contractors.length) problems.push("A contractor is listed twice.");
  const contractors = [];
  for (const choice of args.contractors.slice(0, 50)) {
    const cleaner = await ctx.db.get(choice.cleanerId);
    // Another company's contractor is nobody here.
    if (!cleaner || cleaner.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    const target = s ? await contractorTarget(ctx, s, cleaner, await payoutOf(ctx, ctx.companyId, cleaner._id), now) : null;
    if (target && !target.ok) problems.push(`${cleaner.name}: ${contractorWords(target.code).words} ${contractorWords(target.code).next}`);
    if (!Number.isSafeInteger(choice.capCents) || choice.capCents <= 0) problems.push(`Set the most ${cleaner.name} can be sent on one payday.`);
    contractors.push({ cleanerId: cleaner._id, name: cleaner.name, capCents: choice.capCents, last4: target?.ok ? target.last4 : null, binding: target?.ok ? ach.binding(target.transfer) : null });
  }
  if (!Number.isSafeInteger(args.runLimitCents) || args.runLimitCents <= 0) problems.push("Set the most one payday can need.");
  else if (s && args.runLimitCents > s.maxRunCents) problems.push(`The most a run can need here is ${money(s.maxRunCents)}.`);
  const calendar: Calendar = { firstOn: args.firstOn, cadence: args.cadence, ...(args.endOn ? { endOn: args.endOn } : {}) };
  const next = dated ? upcoming(calendar, cutoffFor(args.firstOn), args.time, tz, 3) : [];
  const words = !s || !dated ? [] : [
    `${CADENCE_WORDS[args.cadence]} from ${momentWords(firstAt!, tz)}, ${args.endOn ? `until ${dayWords(args.endOn)} at the latest` : "until I cancel"}, Selestial may send bank transfers to the ${contractors.length === 1 ? "contractor" : `${contractors.length} contractors`} named here without asking me again.`,
    "Each payday sends every amount I approved for work completed through the day before, including older amounts not paid yet. I still approve each job's pay first.",
    `Never more than ${money(args.runLimitCents)} for one payday, including a ${money(s.reserveCents)} fee buffer for each transfer, or more than each contractor's own limit. Over a limit, nothing is sent and I review it.`,
    `The money comes from our company's own Stripe balance, account ${ach.suffix(s.account)}. Our company pays Stripe's fees. If the cleared balance doesn't cover a payday, nothing is sent.`,
    "New contractors, changed bank details, a different paying account, fee buffer or time zone need my review first. I can pause, skip or cancel at any time; a transfer already requested can't be called back.",
    ...(s.mode === "test" ? ["Stripe sandbox only. No real money moves."] : []),
  ];
  const facts = {
    company: ctx.companyId, owner: ctx.member._id, environment: s ? `${s.deployment}|${s.mode}` : "", source: s?.account ?? "", currency: "usd", fees: s ? `buffer:${s.reserveCents}|limit:${s.maxRunCents}` : "", timezone: tz,
    cadence: args.cadence, firstOn: args.firstOn, time: args.time, endOn: args.endOn ?? "", cutoff: "prior_day", runLimit: args.runLimitCents, words: words.join("|"),
    contractors: contractors.map((c) => `${c.cleanerId}:${c.capCents}:${c.binding}:${c.last4}`).join(","),
    // Authorizing on top of a revision nobody reviewed is refused.
    replaces: (await planOf(ctx, ctx.companyId))?.revision ?? 0,
  };
  return { s, problems, contractors, next, words, facts };
}

/** Exactly what the Owner would authorize, with the next three paydays, and what stops it. Changes nothing. */
export const review = ownerQuery({
  args: { ...choices, asOf: v.number() },
  handler: async (ctx, { asOf, ...args }) => {
    requireFinance(ctx, "initiate_payments");
    if (ctx.support) throw userError("Selestial Support can't review or change autopay. The Owner can.", "not_allowed");
    const d = await drafted(ctx, args, asOf);
    return { ok: d.problems.length === 0, problems: d.problems, next: d.next.map(({ on, words, covers }) => ({ on, words, covers })), contractors: d.contractors.map((c) => ({ cleanerId: c.cleanerId, name: c.name, capCents: c.capCents, last4: c.last4 })), words: d.words, bindsTo: await bindsTo("team_pay.autopay", d.facts), sandbox: d.s?.mode === "test" };
  },
});

/**
 * Turns autopay on, changes it or resumes it: always a new authorization the Owner reviewed and agreed to in these words.
 * The one before is kept as it was. Transfers still waiting under it are canceled: they were never agreed to under this one.
 */
export const authorize = ownerMutation({
  args: { ...choices, bindsTo: v.string(), clientKey: v.string(), confirmed: v.boolean() },
  handler: async (ctx, { bindsTo: given, clientKey, confirmed, ...args }) => {
    requireFinance(ctx, "initiate_payments");
    refuseImpersonation(ctx.identity);
    if (!/^[\w-]{8,80}$/.test(clientKey)) throw userError("Reload the page and try again.");
    const repeat = await ctx.db.query("payAutopayAuthorizations").withIndex("by_company_clientKey", (q) => q.eq("companyId", ctx.companyId).eq("clientKey", clientKey)).unique();
    if (repeat) {
      if (repeat.bindsTo !== given) throw userError("This approval was already used for something else. Review it again.");
      return { revision: repeat.revision, repeated: true };
    }
    if (!confirmed) throw userError("Confirm the authorization.");
    await requireRecentSignIn(ctx, "let Selestial pay contractors on a schedule");
    const now = Date.now();
    const d = await drafted(ctx, args, now);
    if (d.problems.length) throw userError(d.problems[0]);
    await requireSame(given, "team_pay.autopay", d.facts);
    const s = d.s!;
    const before = await planOf(ctx, ctx.companyId);
    const revision = (before?.revision ?? 0) + 1;
    const authorizationId = await ctx.db.insert("payAutopayAuthorizations", {
      companyId: ctx.companyId, revision, cadence: args.cadence, firstOn: args.firstOn, time: args.time, timezone: ctx.company.timezone, ...(args.endOn ? { endOn: args.endOn } : {}), cutoff: "prior_day",
      contractors: d.contractors.map((c) => ({ cleanerId: c.cleanerId, capCents: c.capCents, binding: c.binding!, last4: c.last4! })),
      runLimitCents: args.runLimitCents, reserveCents: s.reserveCents, currency: "usd", source: { mode: s.mode, account: s.account, deployment: s.deployment }, words: d.words,
      approvedBy: ctx.member._id, approvedAt: now, bindsTo: given, clientKey,
    });
    const first = d.next[0];
    const fields = { status: "active" as const, authorizationId, revision, nextOn: first.on, nextAt: first.at, skipOn: undefined, paused: undefined, updatedAt: now };
    if (before) await ctx.db.patch(before._id, fields);
    else await ctx.db.insert("payAutopays", { companyId: ctx.companyId, createdAt: now, ...fields });
    if (before) await stopWaiting(ctx, before, "Autopay was authorized again with changes.", byMember(ctx), ctx.member._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.autopay_authorized", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision, cadence: args.cadence, contractors: d.contractors.length, runLimitCents: args.runLimitCents, firstOn: args.firstOn } });
    return { revision, repeated: false };
  },
});

// ── Pausing, skipping, canceling ─────────────────────────────────────────────────────────────────

/** Cancels what this plan's runs haven't asked Stripe for yet. A transfer already requested is read back as usual. */
async function stopWaiting(ctx: MutationCtx, plan: Plan, reason: string, actor: Actor, by: Id<"members">): Promise<number> {
  const runs = await ctx.db.query("payAutopayRuns").withIndex("by_autopay_due", (q) => q.eq("autopayId", plan._id)).order("desc").take(5);
  let canceled = 0;
  for (const run of runs) {
    const batch = run.batchId ? await ctx.db.get(run.batchId) : null;
    if (batch) canceled += await cancelUnsent(ctx, batch, reason, actor, by);
  }
  return canceled;
}

async function planHere(ctx: MutationCtx & MemberAccess): Promise<Plan> {
  const plan = await planOf(ctx, ctx.companyId);
  if (!plan) throw userError("Autopay isn't set up.");
  return plan;
}

/** Stops every payday, and every transfer Stripe hasn't been asked for, from this moment. Only a new authorization resumes it. */
export const pause = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "initiate_payments");
    const plan = await planHere(ctx);
    if (plan.status !== "active") return { canceled: 0, already: true };
    await ctx.db.patch(plan._id, { status: "paused", nextOn: undefined, nextAt: undefined, skipOn: undefined, paused: { code: "by_owner", at: Date.now(), by: ctx.member._id }, updatedAt: Date.now() });
    const canceled = await stopWaiting(ctx, plan, "Autopay was paused.", byMember(ctx), ctx.member._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.autopay_paused", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision: plan.revision, canceled } });
    return { canceled, already: false };
  },
});

/** Ends the authorization. What was agreed to and what happened stay on the record. */
export const cancel = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "initiate_payments");
    const plan = await planHere(ctx);
    if (plan.status === "canceled") return { canceled: 0, already: true };
    await ctx.db.patch(plan._id, { status: "canceled", nextOn: undefined, nextAt: undefined, skipOn: undefined, paused: undefined, updatedAt: Date.now() });
    const canceled = await stopWaiting(ctx, plan, "Autopay was canceled.", byMember(ctx), ctx.member._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.autopay_canceled", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision: plan.revision, canceled } });
    return { canceled, already: false };
  },
});

/** Leaves out one payday, the next one shown, or puts it back. What it would have paid stays owed for the one after. */
export const skipNext = ownerMutation({
  args: { payOn: v.string(), skip: v.boolean() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "initiate_payments");
    const plan = await planHere(ctx);
    if (plan.status !== "active" || plan.nextOn !== args.payOn) throw userError("That isn't the next payday any more. Look again.");
    await ctx.db.patch(plan._id, { skipOn: args.skip ? args.payOn : undefined, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.skip ? "team_pay.autopay_skip" : "team_pay.autopay_unskip", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision: plan.revision, payday: args.payOn } });
    return null;
  },
});

// ── Paydays ──────────────────────────────────────────────────────────────────────────────────────

/** Every five minutes: each plan whose payday has come gets it worked, one plan to a transaction. Never touches a reminder. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const due = await ctx.db.query("payAutopays").withIndex("by_status_next", (q) => q.eq("status", "active").gt("nextAt", 0).lte("nextAt", Date.now())).take(200);
    for (const plan of due) await ctx.scheduler.runAfter(0, internal.payAutopay.occur, { autopayId: plan._id, payOn: plan.nextOn! });
    return due.length;
  },
});

/**
 * Works one payday, once. It is claimed by its row in payAutopayRuns and by moving the plan on, in the same transaction
 * that opens the run, so a repeated call finds nothing to do. One more than an hour late is recorded as missed and paid by
 * nobody: the plan moves on a payday at a time, and what was owed waits for the next one or for the Owner.
 */
export const occur = internalMutation({
  args: { autopayId: v.id("payAutopays"), payOn: v.string() },
  handler: async (ctx, args) => {
    let plan = await ctx.db.get(args.autopayId);
    let payOn: string | undefined = args.payOn;
    for (let i = 0; i < 60; i += 1) {
      if (!plan || plan.status !== "active" || payOn === undefined || plan.nextOn !== payOn || plan.nextAt === undefined || plan.nextAt > Date.now()) return;
      const late = Date.now() - plan.nextAt > WINDOW;
      await workPayday(ctx, plan, payOn, plan.nextAt, late);
      if (!late) return;
      // Coming back after a gap: the missed ones are written down one by one, and only one still in its hour is paid.
      plan = await ctx.db.get(args.autopayId);
      payOn = plan?.nextOn;
    }
    await ctx.scheduler.runAfter(0, internal.payAutopay.sweep, {});
  },
});

type Outcome = Pick<Doc<"payAutopayRuns">, "outcome"> & Partial<Pick<Doc<"payAutopayRuns">, "code" | "neededCents" | "limitCents" | "leftOut" | "batchId" | "totalCents">>;

async function workPayday(ctx: MutationCtx, plan: Plan, payOn: string, dueAt: number, late: boolean): Promise<void> {
  const taken = await ctx.db.query("payAutopayRuns").withIndex("by_autopay_due", (q) => q.eq("autopayId", plan._id).eq("dueAt", dueAt)).first();
  const a = (await ctx.db.get(plan.authorizationId))!;
  const company = await ctx.db.get(plan.companyId);
  const now = Date.now();
  // The plan moves on first, from the calendar and never from today, so whatever happens below can't repeat or shift it.
  const nextOn = paydayAfter(calendarOf(a), payOn);
  await ctx.db.patch(plan._id, nextOn ? { nextOn, nextAt: localMoment(nextOn, a.time, a.timezone), skipOn: undefined, updatedAt: now } : { status: "ended", nextOn: undefined, nextAt: undefined, skipOn: undefined, updatedAt: now });
  if (taken) return;

  const stop = await authorizationProblem(ctx, a, company);
  const result: Outcome =
    plan.skipOn === payOn ? { outcome: "skipped" }
    : late ? { outcome: "missed", code: "missed_window" }
    : stop ? { outcome: "blocked", code: stop.code }
    : await openPayday(ctx, plan, a, company!, payOn, dueAt);
  await ctx.db.insert("payAutopayRuns", { companyId: plan.companyId, autopayId: plan._id, authorizationId: a._id, revision: a.revision, dueOn: payOn, dueAt, leftOut: [], at: now, ...result });
  await recordEvent(ctx, { companyId: plan.companyId, type: `team_pay.autopay_${result.outcome}`, actor: SYSTEM, subject: { table: "companies", id: plan.companyId }, data: { payday: payOn, revision: a.revision, ...(result.code ? { code: result.code } : {}), ...(result.batchId ? { batchId: result.batchId } : {}), ...(result.totalCents ? { amountCents: result.totalCents } : {}) } });

  // Something the Owner agreed to is no longer so: nothing more goes until they look and authorize it again.
  if (stop?.again && plan.skipOn !== payOn) {
    const fresh = (await ctx.db.get(plan._id))!;
    if (fresh.status === "active") await ctx.db.patch(plan._id, { status: "paused", nextOn: undefined, nextAt: undefined, paused: { code: stop.code, at: now } });
    await achAlert(ctx, plan.companyId, `autopay:${plan._id}:${a.revision}:paused`, "Autopay is paused until you review it", `${stopWords(stop.code).words} Nothing was sent. ${stopWords(stop.code).next}`);
  } else if (result.outcome === "blocked" || result.outcome === "missed") {
    await achAlert(ctx, plan.companyId, `autopay:${plan._id}:${payOn}`, result.outcome === "missed" ? "An autopay payday was missed" : "An autopay payday wasn't sent", `${stopWords(result.code!).words} Nothing was sent and everyone is still owed. ${stopWords(result.code!).next}`);
  } else if (result.leftOut?.some((row) => row.code !== "approved_late")) {
    await achAlert(ctx, plan.companyId, `autopay:${plan._id}:${payOn}:left`, "Autopay left someone out", "One of your authorized contractors is owed something this payday didn't pay. See why in the autopay history.");
  }
}

/**
 * Chooses what this payday pays and opens one ordinary run for it. Only the authorized contractors, at the authorized
 * banks, and only pay the Owner approved by this moment for work completed through the day before. Over any limit, or too
 * much to read at once, nothing is opened: the run is never trimmed or split to fit.
 */
async function openPayday(ctx: MutationCtx, plan: Plan, a: Authorization, company: Doc<"companies">, payOn: string, dueAt: number): Promise<Outcome> {
  const owner = (await ctx.db.get(a.approvedBy))!;
  const s = ach.sender(a.companyId)!;
  const now = Date.now();
  // The Owner who authorized this, in their own company: the same reads and the same reservation as when they press the button.
  const as = { ...ctx, identity: null as never, member: owner, company, companyId: company._id, role: "owner" as const, support: null };
  // The days since the last payday name the run. Anything older and still owed is in it too, as agreed.
  const period = { from: paydayBefore(calendarOf(a), payOn), to: cutoffFor(payOn) };
  const f: Facts = await releaseFacts(as, period, now);
  if (f.cut) return { outcome: "blocked", code: "too_many" };

  const leftOut: Doc<"payAutopayRuns">["leftOut"] = [];
  const recipients: Parameters<typeof openRun>[1]["sel"]["recipients"] = [];
  const targets: NonNullable<RunPlan["targets"][number]>[] = [];
  let over = false;
  for (const allowed of a.contractors) {
    const w = f.workers.find((row) => row.cleanerId === allowed.cleanerId);
    const known = f.cleaners.get(allowed.cleanerId);
    if (!w || !known) continue;
    const leave = (code: string, items: { owedCents: number }[]) => {
      const cents = items.reduce((sum, i) => sum + i.owedCents, 0);
      if (cents > 0) leftOut.push({ cleanerId: allowed.cleanerId, code, cents });
    };
    const inTime = w.items.filter((i) => i.date <= period.to);
    leave("held", inTime.filter((i) => i.state === "held"));
    const ready = inTime.filter((i) => i.state === "ready" && i.owedCents > 0);
    // Nobody reviewed a tip that came after its job's pay started, or pay for a visit that never finished.
    leave("late_tip", ready.filter((i) => i.lateTipCents > 0));
    leave("not_completed", ready.filter((i) => i.lateTipCents === 0 && !i.completed));
    leave("approved_late", ready.filter((i) => i.lateTipCents === 0 && i.completed && (i.approvedAt === null || i.approvedAt > dueAt)));
    const items = ready.filter((i) => i.lateTipCents === 0 && i.completed && i.approvedAt !== null && i.approvedAt <= dueAt);
    const target = await contractorTarget(ctx, s, known.cleaner, known.payout, now);
    // Stripe is asked again just before the run starts, so an old answer is fine here. A different bank is not.
    const bound = target.transfer !== undefined && target.transfer !== null && (target.ok || ["not_checked", "stale", "unavailable"].includes(target.code)) ? target.transfer : null;
    const code = !w.eligible ? (w.reasons.some((r) => r.code === "paused") ? "held" : w.reasons.some((r) => r.code === "tax") ? "tax" : target.ok ? "method_changed" : target.code) : !bound ? (target.ok ? "method_changed" : target.code) : ach.binding(bound) !== allowed.binding || (target.ok && target.last4 !== allowed.last4) ? "method_changed" : null;
    if (code) {
      leave(code, w.eligible ? items : inTime.filter((i) => i.state === "excluded"));
      continue;
    }
    if (!items.length) continue;
    // Too many for one transfer, or one read: a person decides how to split it, never this.
    if (items.length > JOBS_EACH) return { outcome: "blocked", code: "too_many", leftOut };
    const readyCents = items.reduce((sum, i) => sum + i.owedCents, 0);
    if (readyCents > allowed.capCents) {
      over = true;
      leave("over_contractor_limit", items);
    }
    recipients.push({ worker: { ...w, readyCents }, items });
    targets.push({ ok: true, transfer: bound!, last4: allowed.last4 });
  }
  if (!recipients.length) return { outcome: "empty", leftOut };
  const funding = fundingFor({ payCents: recipients.map((r) => r.worker.readyCents), reserveCents: a.reserveCents, clearedAvailableCents: null });
  const needed = { neededCents: funding.requiredAvailableCents, limitCents: a.runLimitCents, leftOut };
  if (over) return { outcome: "blocked", code: "over_contractor_limit", ...needed };
  if (funding.requiredAvailableCents > a.runLimitCents) return { outcome: "blocked", code: "over_run_limit", ...needed };
  if (recipients.length > 50 || funding.requiredAvailableCents > s.maxRunCents) return { outcome: "blocked", code: "over_limit", ...needed };
  const clientKey = `autopay-${plan._id}-${dueAt}`;
  const run = await openRun(as, { sel: { recipients }, plan: { s, targets, funding }, earnings: f.earnings, autopay: { autopayId: plan._id, authorizationId: a._id, revision: a.revision, dueOn: payOn }, route: "live_provider", period, scheduledFor: dueAt, bindsTo: a.bindsTo, clientKey, request: clientKey, now });
  return { outcome: "released", leftOut, batchId: run.batchId, totalCents: run.totalCents };
}

// ── The panel ────────────────────────────────────────────────────────────────────────────────────

/** Autopay as the Owner sees it: whether it is on, what was agreed to, the next paydays and what happened on past ones. */
export const panel = ownerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    if (ctx.support) throw userError("Selestial Support can't open autopay. The Owner can.", "not_allowed");
    const tz = ctx.company.timezone;
    const s = ach.sender(ctx.companyId);
    const plan = await planOf(ctx, ctx.companyId);
    const a = plan ? await ctx.db.get(plan.authorizationId) : null;
    const nameOf = async (id: Id<"cleaners">) => (await ctx.db.get(id))?.name ?? "Contractor";
    const problem = plan?.status === "active" && a ? await authorizationProblem(ctx, a, ctx.company) : null;

    // Who could be added now: independent contractors Stripe confirms for ACH. A new hire is here, never in the plan by itself.
    const cleaners = s ? (await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId)).take(500)).filter((c) => c.engagement === "contractor" && c.status !== "ended") : [];
    const candidates = [];
    for (const cleaner of cleaners) {
      const target = await contractorTarget(ctx, s!, cleaner, await payoutOf(ctx, ctx.companyId, cleaner._id), args.asOf);
      const agreed = a?.contractors.find((c) => c.cleanerId === cleaner._id);
      candidates.push({ cleanerId: cleaner._id, name: cleaner.name, ready: target.ok, last4: target.ok ? target.last4 : null, why: target.ok ? null : contractorWords(target.code).words, included: Boolean(agreed) && plan?.status === "active", changed: Boolean(agreed) && (!target.ok ? target.code === "method_changed" : ach.binding(target.transfer) !== agreed!.binding || target.last4 !== agreed!.last4) });
    }
    candidates.sort((x, y) => x.name.localeCompare(y.name));

    const history = [];
    for (const row of await ctx.db.query("payAutopayRuns").withIndex("by_company_due", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(12)) {
      const batch = row.batchId ? await ctx.db.get(row.batchId) : null;
      const stages = batch ? await Promise.all(batch.recipients.map(async (r) => recipientStage(await ctx.db.get(r.paymentId), batch, false).stage)) : [];
      const run = batch ? runStage(batch, stages, false, "") : null;
      history.push({
        payOn: row.dueOn, day: dayWords(row.dueOn), outcome: row.outcome, revision: row.revision, totalCents: row.totalCents ?? null,
        // A run that was opened says how it went, from its own transfers.
        stage: run?.stage ?? null,
        words: row.outcome === "released" ? run!.words : row.outcome === "empty" ? "Nothing approved was owed." : row.outcome === "skipped" ? "You skipped it." : `${stopWords(row.code!).words} Nothing was sent.${row.neededCents && row.limitCents && row.code !== "over_contractor_limit" ? ` It needed ${money(row.neededCents)}; the limit is ${money(row.limitCents)}.` : ""}`,
        next: row.outcome === "blocked" || row.outcome === "missed" ? stopWords(row.code!).next : null,
        leftOut: await Promise.all(row.leftOut.map(async (l) => ({ name: await nameOf(l.cleanerId), cents: l.cents, words: leftWords(l.code) }))),
      });
    }
    const agreements = [];
    for (const row of await ctx.db.query("payAutopayAuthorizations").withIndex("by_company_revision", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(10))
      agreements.push({ revision: row.revision, at: row.approvedAt, by: (await ctx.db.get(row.approvedBy))?.name ?? "An Owner", words: row.words, contractors: await Promise.all(row.contractors.map(async (c) => ({ name: await nameOf(c.cleanerId), capCents: c.capCents, last4: c.last4 }))) });

    return {
      on: autopayOn(),
      connected: s !== null,
      sandbox: s?.mode === "test",
      timezone: tz,
      today: localDateKey(args.asOf, tz),
      limits: s ? { runCents: s.maxRunCents, bufferPerTransferCents: s.reserveCents } : null,
      candidates,
      plan: plan && a ? {
        status: plan.status,
        paused: plan.paused ? { words: plan.paused.code === "by_owner" ? "You paused it." : stopWords(plan.paused.code).words, next: "Review it to start again." } : null,
        // On, but a payday would be stopped as things are now.
        warning: problem ? stopWords(problem.code) : null,
        cadence: a.cadence, firstOn: a.firstOn, time: a.time, endOn: a.endOn ?? null, runLimitCents: a.runLimitCents,
        contractors: a.contractors.map((c) => ({ cleanerId: c.cleanerId, capCents: c.capCents })),
        next: plan.status === "active" && plan.nextOn ? upcoming(calendarOf(a), cutoffFor(plan.nextOn), a.time, a.timezone, 3).map(({ on, words, covers }) => ({ on, words, covers, skipped: plan.skipOn === on })) : [],
      } : null,
      agreements,
      history,
    };
  },
});
