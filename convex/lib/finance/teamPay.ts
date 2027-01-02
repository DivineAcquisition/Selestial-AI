/**
 * Team Pay: what each cleaner earned on each completed job, worked out by code from the record.
 *
 *  base     the cleaner's pay method (a share, a tier's share, a fixed amount, or an hourly rate) applied
 *           to the job's price or to the minutes paid, with the company's crew rules (split, lead premium)
 *  minutes  worked: check-in to submitting the job complete; else scheduled (flagged); or the Owner's
 *           correction, with its reason
 *  + adjustments the Owner added, each with a reason (a reversed one stays in the history)
 *  + tips   received tips for the job, split evenly across the crew
 *
 * Nothing here guesses. A missing price or pay method leaves the base empty and says why. After the
 * Owner approves, a change that would alter the total sends it back to review; once a payment is
 * started, the earning is frozen and only a later tip is shown as owed on its own.
 */
import { getConvexSize, type Value } from "convex/values";

import { assignmentEntries, summarize as summarizeTime } from "../field/time";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { jobAssignments } from "../dispatch/facts";
import { money, payFor } from "../dispatch/pay";
import { payWords } from "../recruiter/offers";
import { crewPayOf } from "../dispatch/policy";
import { recordEvent, type Actor } from "../events";

const MINUTE = 60_000;
const SYSTEM: Actor = { kind: "system" };

export function hoursWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Minutes from check-in to submitting the job complete. Null when either is missing or it makes no sense. */
export function workedMinutes(assignment: Pick<Doc<"assignments">, "checkIn" | "completion">): number | null {
  const start = assignment.checkIn?.at;
  const end = assignment.completion?.submittedAt;
  if (start === undefined || end === undefined || end <= start) return null;
  const minutes = Math.round((end - start) / MINUTE);
  return minutes >= 1 && minutes <= 16 * 60 ? minutes : null;
}

/** Splits a tip evenly; the cents that don't divide go to the first cleaners in the list, one each. */
export function splitEvenly(cents: number, cleanerIds: Id<"cleaners">[]): { cleanerId: Id<"cleaners">; cents: number }[] {
  if (cleanerIds.length === 0) return [];
  const each = Math.floor(cents / cleanerIds.length);
  const extra = cents - each * cleanerIds.length;
  return cleanerIds.map((cleanerId, i) => ({ cleanerId, cents: each + (i < extra ? 1 : 0) }));
}

/** Where a job's pay stands, in the cleaner's words and the Owner's. */
export const EARNING_STATE_WORDS = { calculated: "Being reviewed", needs_review: "Being reviewed", approved: "Approved, not paid yet", payment_started: "Payment started, not confirmed", paid: "Paid", void: "Set aside" } as const;
export const TEAM_PAY_METHOD_WORDS = { zelle: "Zelle", venmo: "Venmo", cash: "Cash", check: "Check", bank_transfer: "Bank transfer", payroll: "Payroll", other: "Other" } as const;

/**
 * A payment's reference (a check number, a transfer or payroll reference) by its last four characters, so a
 * full account or routing number typed there never shows on an ordinary screen.
 */
export function maskReference(reference: string | undefined): string | null {
  const clean = reference?.replace(/\s+/g, "") ?? "";
  if (!clean) return null;
  return clean.length <= 4 ? "on file" : `ending ${clean.slice(-4)}`;
}

/**
 * How much of a company's payments one page reads. A payment that went by bank keeps its whole story, so size is what runs
 * out first: one call may read 16 MB, and the rest of Finance needs most of it. This is over six weeks of a team of 400 paid
 * every week by bank transfer, and more than twice as long for one paid in another way.
 */
const PAID_SCAN = 8000;
const PAID_BYTES = 5 * 1024 * 1024;

/**
 * The payments to a company's team confirmed since a moment, oldest first. Totals are added up from these, so the newest are
 * the ones kept if there are too many, and `complete` says whether that happened: the oldest 500 used to be read, and a large
 * team's "paid this month" left out this month.
 */
export async function paidSince(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">, since: number): Promise<{ payments: Doc<"teamPayments">[]; complete: boolean }> {
  const payments: Doc<"teamPayments">[] = [];
  let bytes = 0;
  let complete = true;
  const rows = ctx.db
    .query("teamPayments")
    .withIndex("by_company_status_paid", (q) => q.eq("companyId", companyId).eq("status", "paid").gte("paidAt", since))
    .order("desc");
  for await (const row of rows) {
    if (payments.length >= PAID_SCAN || bytes >= PAID_BYTES) {
      complete = false;
      break;
    }
    bytes += getConvexSize(row as Value);
    payments.push(row);
  }
  return { payments: payments.reverse(), complete };
}

/** Everything on its way to the team: one payment for each person at most times, so a large team's are all read. */
export async function paymentsGoing(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">): Promise<Doc<"teamPayments">[]> {
  return ctx.db
    .query("teamPayments")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "started"))
    .order("desc")
    .take(1000);
}

export const liveAdjustments = (earning: Pick<Doc<"earnings">, "adjustments">) => earning.adjustments.filter((a) => !a.reversed).reduce((sum, a) => sum + a.cents, 0);

/** The tips received for a job, as cents per cleaner. */
async function tipsByCleaner(ctx: MutationCtx, job: Pick<Doc<"jobs">, "_id" | "companyId">) {
  const tips = await ctx.db
    .query("tips")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(100);
  const out = new Map<string, number>();
  for (const tip of tips) {
    if (tip.status !== "received") continue;
    for (const share of tip.allocations) out.set(share.cleanerId, (out.get(share.cleanerId) ?? 0) + share.cents);
  }
  return out;
}

/** The accepted crew of a job, lead first, in the order they took it. */
export async function jobCrew(ctx: MutationCtx, job: Doc<"jobs">): Promise<Doc<"assignments">[]> {
  return (await jobAssignments(ctx, job)).filter((a) => a.status === "accepted").sort((a, b) => (a.role === "lead" ? -1 : b.role === "lead" ? 1 : (a.respondedAt ?? a.offeredAt) - (b.respondedAt ?? b.offeredAt)));
}

const FROZEN: readonly Doc<"earnings">["status"][] = ["payment_started", "paid"];

/**
 * Works out every crew member's earnings for one job and writes them. Safe to call any number of times:
 * an unchanged job changes nothing. Returns the earnings now on the job.
 */
export async function syncJobEarnings(ctx: MutationCtx, job: Doc<"jobs">, actor: Actor = SYSTEM): Promise<Doc<"earnings">[]> {
  const company = (await ctx.db.get(job.companyId))!;
  const existing = await ctx.db
    .query("earnings")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(50);
  const now = Date.now();
  // A visit cancelled after a cleaner checked in still has that cleaner to pay for their time: they stay on it for a
  // person to review (platform review P4-013). So does a cleaner the office took off the visit after they checked in
  // and worked (platform review P4-079: they got nothing, and nothing was flagged).
  const all = job.status === "completed" || job.status === "cancelled" ? await jobAssignments(ctx, job) : [];
  const releasedAfterCheckIn = all.filter((a) => a.status !== "accepted" && a.checkIn !== undefined && a.endCause === "released");
  const crew = job.status === "completed" ? [...(await jobCrew(ctx, job)), ...releasedAfterCheckIn] : job.status === "cancelled" ? all.filter((a) => a.checkIn !== undefined && (a.endCause === "job_cancelled" || a.endCause === "released")) : [];
  const tips = await tipsByCleaner(ctx, job);
  const rule = crewPayOf(company);
  const scheduled = Math.round((job.endsAt - job.startsAt) / MINUTE);

  // An earning whose assignment is no longer on the crew, or a job no longer completed: set aside unless already being paid.
  for (const earning of existing) {
    if (crew.some((a) => a._id === earning.assignmentId) || earning.status === "void") continue;
    if (FROZEN.includes(earning.status)) continue;
    await ctx.db.patch(earning._id, { status: "void", voidReason: job.status === "completed" ? "The cleaner is no longer on this job." : "The job is no longer completed.", updatedAt: now });
    await recordEvent(ctx, { companyId: job.companyId, type: "earning.voided", actor, subject: { table: "earnings", id: earning._id }, data: { jobId: job._id } });
  }

  for (const assignment of crew) {
    const cleaner = await ctx.db.get(assignment.cleanerId);
    if (!cleaner) continue;
    const current = existing.find((e) => e.assignmentId === assignment._id);
    const tipCents = tips.get(cleaner._id) ?? 0;
    if (current && FROZEN.includes(current.status)) {
      // Being paid or paid: frozen. A tip that came later is shown as owed on its own.
      if (current.tipCents !== tipCents) await ctx.db.patch(current._id, { tipCents, updatedAt: now });
      continue;
    }
    // The cleaner's own time record (check-in to check-out) when it is complete; otherwise check-in to submitting.
    // Breaks are never taken off on their own: they are flagged for the Owner, who corrects the hours if they
    // should be. A time record is never approved pay: the earning still goes to the Owner (lib/field/time.ts).
    const timeRecord = summarizeTime(await assignmentEntries(ctx, assignment));
    const worked = timeRecord.complete && timeRecord.workMinutes >= 1 && timeRecord.workMinutes <= 16 * 60 ? timeRecord.workMinutes : workedMinutes(assignment);
    const correction = current?.hoursCorrection;
    const paidMinutes = correction?.minutes ?? worked ?? scheduled;
    const source = correction ? "corrected" : worked !== null ? "worked" : "scheduled";
    // The rate this job was first worked out with stays with it. The first time, it is the pay in effect when the
    // visit was done, not a change approved since (platform review P4-014: "jobs already offered keep the pay they
    // stated", yet a visit worked out later was paid at the new rate).
    const used = current?.payUsed ?? payUsedFor({ pay: await payAtVisit(ctx, cleaner, assignment, job, scheduled) }, rule.tiers ?? []);
    const answer = payFor({ pay: used ? toSetting(used) : undefined }, { ...job, endsAt: job.startsAt + paidMinutes * MINUTE }, { rule, role: assignment.role ?? "lead" });
    // Hours read as "2 h 15 min" here, the way the Owner and the cleaner see them everywhere in Team Pay.
    const basis = answer.ok && used?.kind === "hourly" ? answer.basis.replace(/for [\d.]+ hours?/, `for ${hoursWords(paidMinutes)}`) : answer.ok ? answer.basis : "";
    const basisWords = answer.ok && used?.kind === "share" && used.tierName ? `${used.tierName} tier, ${basis}` : basis;
    const method: Doc<"earnings">["method"] = !used ? (cleaner.pay?.kind === "tier" ? "tier" : "none") : used.kind === "share" && used.tierName ? "tier" : used.kind;
    const baseCents = answer.ok ? answer.payCents : null;
    const adjustments = current?.adjustments ?? [];
    const adjustmentCents = adjustments.filter((a) => !a.reversed).reduce((s, a) => s + a.cents, 0);
    const totalCents = baseCents === null ? null : baseCents + adjustmentCents + tipCents;

    const flags: string[] = [];
    const supplier = !answer.ok && cleaner.engagement === "subcontractor" && cleaner.subcontractorId ? await ctx.db.get(cleaner.subcontractorId) : null;
    if (!answer.ok)
      flags.push(
        cleaner.engagement === "subcontractor"
          ? `${cleaner.name} works through ${supplier?.name ?? "a subcontractor company"}, which is paid for their work; Team Pay doesn't work out that company's pay yet.`
          : cleaner.pay?.kind === "tier" && !used
            ? `${cleaner.name} is on a pay tier that no longer exists, so their pay can't be worked out.`
            : `${cleaner.name} ${answer.reason}.`,
      );
    if (method === "hourly" && source === "scheduled") flags.push("No check-in or completion time, so the scheduled hours were used.");
    if (timeRecord.openWork) flags.push(`${cleaner.name}'s check-out is missing, so the time record is not finished.`);
    if (timeRecord.complete && timeRecord.breakMinutes > 0 && method === "hourly") flags.push(`${cleaner.name} recorded ${hoursWords(timeRecord.breakMinutes)} of breaks. They are not taken off; correct the hours if they should be.`);
    if (method === "hourly" && source === "worked" && Math.abs(paidMinutes - scheduled) > Math.max(30, scheduled * 0.25)) flags.push(`Worked ${hoursWords(paidMinutes)}; ${hoursWords(scheduled)} was scheduled.`);
    // An offer of $0 means no amount was recorded with the offer, not that the cleaner agreed to nothing.
    if (answer.ok && method !== "hourly" && assignment.payCents > 0 && Math.abs(answer.payCents - assignment.payCents) >= 100) flags.push(`Offered ${money(assignment.payCents)} when they took the job; it works out to ${money(answer.payCents)} now.`);
    if (job.completionReview?.decision === "closed_without_review") flags.push("The job was closed without a review.");
    if (assignment.completion?.incomplete) flags.push("The cleaner reported the job incomplete.");
    // Took the place after the visit had started and never checked in: nothing shows they worked it (P4-015).
    if (!assignment.checkIn && assignment.respondedAt !== undefined && assignment.respondedAt > job.startsAt) flags.push(`${cleaner.name} accepted after the visit started and never checked in. Check they worked it before paying.`);
    if (assignment.status !== "accepted" && assignment.endCause === "released") flags.push(`${cleaner.name} was taken off the visit after checking in. Decide what they are owed for their time.`);
    else if (job.status === "cancelled") flags.push(`The visit was cancelled after ${cleaner.name} checked in. Decide what they are owed for their time.`);

    let status: Doc<"earnings">["status"] = baseCents === null || flags.length ? "needs_review" : "calculated";
    let approved = current?.approved;
    if (current?.status === "approved" && current.approved) {
      if (totalCents === current.approved.totalCents) status = "approved";
      else {
        flags.unshift(`Changed after you approved it: ${money(current.approved.totalCents)} then, ${totalCents === null ? "can't be worked out" : money(totalCents)} now. Approve it again.`);
        status = "needs_review";
        approved = undefined;
      }
    }

    const fields = {
      status,
      method,
      basis: answer.ok ? basisWords : "Can't be worked out yet",
      payUsed: answer.ok ? used : current?.payUsed,
      facts: {
        priceCents: job.priceCents ?? null,
        crewSize: Math.max(1, job.requiredCrew ?? 1),
        lead: (assignment.role ?? "lead") === "lead",
        scheduledMinutes: scheduled,
        workedMinutes: worked,
        paidMinutes,
        minutesSource: source,
        offeredCents: assignment.payCents,
        checkInAt: assignment.checkIn?.at ?? null,
        completedAt: assignment.completion?.submittedAt ?? null,
      } as Doc<"earnings">["facts"],
      baseCents,
      tipCents,
      totalCents,
      flags,
      approved,
      jobStartsAt: job.startsAt,
    };
    if (!current) {
      const id = await ctx.db.insert("earnings", { companyId: job.companyId, cleanerId: cleaner._id, jobId: job._id, assignmentId: assignment._id, adjustments: [], createdAt: now, updatedAt: now, ...fields });
      await recordEvent(ctx, { companyId: job.companyId, type: "earning.calculated", actor, subject: { table: "earnings", id }, data: { amountCents: totalCents, jobId: job._id, cleanerId: cleaner._id } });
      continue;
    }
    const changed =
      current.status !== status || current.totalCents !== totalCents || current.basis !== fields.basis || JSON.stringify(current.flags) !== JSON.stringify(flags) || JSON.stringify(current.facts) !== JSON.stringify(fields.facts);
    if (!changed) continue;
    await ctx.db.patch(current._id, { ...fields, updatedAt: now });
    if (current.status === "approved" && status === "needs_review") {
      await recordEvent(ctx, { companyId: job.companyId, type: "earning.reopened", actor, subject: { table: "earnings", id: current._id }, data: { amountCents: totalCents } });
    }
  }
  return ctx.db
    .query("earnings")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(50);
}

type PayUsed = NonNullable<Doc<"earnings">["payUsed"]>;

/** The cleaner's pay method resolved to numbers, as it is right now. Undefined when there is none to use. */
/** The cleaner's pay arrangement in effect when the visit started, from their pay history. */
async function payAtVisit(ctx: MutationCtx, cleaner: Doc<"cleaners">, assignment: Doc<"assignments">, job: Doc<"jobs">, scheduledMinutes: number): Promise<Doc<"cleaners">["pay"]> {
  const history = await ctx.db
    .query("payArrangements")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", cleaner.companyId).eq("cleanerId", cleaner._id))
    .take(100);
  const at = job.startsAt;
  const inEffect = history.find((row) => row.effectiveFrom <= at && (row.effectiveTo === undefined || row.effectiveTo > at));
  if (inEffect) return inEffect.pay;
  // Changed since, with no record of the earlier rate: an hourly visit is paid at the rate its offer stated.
  if (history.some((row) => row.effectiveFrom > at) && cleaner.pay?.kind === "hourly" && assignment.payCents > 0 && scheduledMinutes > 0) {
    return { kind: "hourly", hourlyCents: Math.round((assignment.payCents * 60) / scheduledMinutes) };
  }
  return cleaner.pay;
}

export function payUsedFor(cleaner: Pick<Doc<"cleaners">, "pay">, tiers: readonly { id: string; name: string; shareBps: number }[]): PayUsed | undefined {
  const pay = cleaner.pay;
  if (!pay) return undefined;
  if (pay.kind === "tier") {
    const tier = tiers.find((t) => t.id === pay.tierId);
    return tier ? { kind: "share", shareBps: tier.shareBps, tierName: tier.name } : undefined;
  }
  if (pay.kind === "share") return { kind: "share", shareBps: pay.shareBps };
  return pay;
}

function toSetting(used: PayUsed) {
  return used.kind === "share" ? { kind: "share" as const, shareBps: used.shareBps } : used;
}

/**
 * What is still owed on an earning: the approved total not yet paid, plus any tip that arrived after paying started.
 * Tips already paid on their own are not owed again: a late tip paid while the job's payment was under way stays paid
 * when that payment is canceled (platform review P4-078: it was paid a second time). Only tips still in the total
 * count, so the job's own pay is never reduced.
 */
export function owedOn(earning: Doc<"earnings">): { jobCents: number; lateTipCents: number } {
  if (earning.status === "approved") return { jobCents: Math.max(0, (earning.totalCents ?? 0) - Math.min(earning.tipsPaidCents ?? 0, earning.tipCents)), lateTipCents: 0 };
  if (earning.status === "payment_started" || earning.status === "paid") return { jobCents: 0, lateTipCents: Math.max(0, earning.tipCents - (earning.tipsPaidCents ?? 0)) };
  return { jobCents: 0, lateTipCents: 0 };
}

/** The cleaner's pay method in words, with a tier's name and share: "Proven tier · 40% of each job". */
export function payMethodWords(pay: Doc<"cleaners">["pay"], tiers: Doc<"companies">["payTiers"]): string {
  if (!pay) return "No pay set";
  switch (pay.kind) {
    case "share":
    case "hourly":
      return payWords(pay);
    case "tier": {
      const tier = (tiers ?? []).find((t) => t.id === pay.tierId);
      return tier ? `${tier.name} tier · ${payWords({ kind: "share", shareBps: tier.shareBps })}` : "A pay tier that no longer exists";
    }
    case "fixed":
      return `${money(pay.perJobCents)} per job`;
  }
}
