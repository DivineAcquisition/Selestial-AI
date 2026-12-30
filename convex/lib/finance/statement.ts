/**
 * One cleaner's own earnings statement: their completed jobs since a date, how each job's pay was worked out, hours,
 * adjustments and their reasons, tips, and what has been approved and paid. Shared by the private statement link
 * (convex/statement.ts) and the signed-in cleaner's My Work (convex/myWork.ts earnings), so both show the same
 * figures from the same records. Nothing about other cleaners, and nothing about customers beyond the service, day
 * and town of each job. Completing a job is never read as being paid: paid comes only from Team Pay's own records.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { localDateKey } from "./settings";
import { EARNING_STATE_WORDS as STATE_WORDS, hoursWords, owedOn, TEAM_PAY_METHOD_WORDS as METHOD_WORDS } from "./teamPay";

export async function cleanerStatement(ctx: QueryCtx, company: Doc<"companies">, cleaner: Doc<"cleaners">, since: number, now: number) {
  const tz = company.timezone;
  const earnings = (
    await ctx.db
      .query("earnings")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id).gte("jobStartsAt", since))
      .order("desc")
      .take(300)
  ).filter((e) => e.status !== "void");
  const jobs = [];
  for (const e of earnings) {
    const job = await ctx.db.get(e.jobId);
    const property = job ? await ctx.db.get(job.propertyId) : null;
    jobs.push({
      id: e._id,
      date: localDateKey(e.jobStartsAt, tz),
      service: job?.serviceSnapshot?.name ?? job?.serviceType ?? "Job",
      town: property?.address.city ?? null,
      basis: e.basis,
      hours: e.method === "hourly" ? hoursWords(e.facts.paidMinutes) : null,
      hoursNote: e.hoursCorrection ? `Hours corrected: ${e.hoursCorrection.reason}` : e.facts.minutesSource === "scheduled" && e.method === "hourly" ? "Scheduled hours used" : null,
      baseCents: e.baseCents,
      adjustments: e.adjustments.filter((a) => !a.reversed).map((a) => ({ cents: a.cents, reason: a.reason })),
      tipCents: e.tipCents,
      totalCents: e.totalCents,
      state: STATE_WORDS[e.status],
      paid: e.status === "paid",
      owedCents: owedOn(e).jobCents + owedOn(e).lateTipCents,
    });
  }
  const payments = (
    await ctx.db
      .query("teamPayments")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id).gte("createdAt", since))
      .order("desc")
      .take(100)
  ).filter((p) => p.status !== "canceled");
  return {
    company: company.name,
    cleaner: cleaner.name,
    employee: cleaner.engagement === "employee",
    from: localDateKey(since, tz),
    to: localDateKey(now, tz),
    jobs,
    payments: payments.map((p) => ({ id: p._id, amountCents: p.amountCents, method: METHOD_WORDS[p.method], status: p.provider?.state === "returned" ? "Came back, owed again" : p.status === "paid" ? "Paid" : "Started, not confirmed", on: p.paidOn ?? localDateKey(p.startedAt, tz), jobs: p.parts.length })),
    totals: {
      earnedCents: jobs.reduce((s, j) => s + (j.totalCents ?? 0), 0),
      paidCents: payments.filter((p) => p.status === "paid" && p.provider?.state !== "returned").reduce((s, p) => s + p.amountCents, 0),
      onTheWayCents: payments.filter((p) => p.status === "started").reduce((s, p) => s + p.amountCents, 0),
      approvedUnpaidCents: jobs.filter((j) => j.state === "Approved, not paid yet").reduce((s, j) => s + (j.totalCents ?? 0), 0),
    },
  };
}
