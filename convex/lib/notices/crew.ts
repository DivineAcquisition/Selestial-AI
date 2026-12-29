/**
 * What a cleaner hears beyond Dispatch's own texts: an email with the visit they took, a word when their report is missing,
 * and one when it is approved or their payment is recorded. Dispatch goes on sending everything it did.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { expectedFinish } from "../dispatch/focusLinks";
import type { Actor } from "../events";
import { sender } from "../finance/stripeAch";
import { connectOpenTo, connectPlatform } from "../finance/stripeConnectPay";
import { greetingName } from "../greeting";
import { usableName } from "../messaging/identity";
import { atLocalMinute, startOfDate } from "../time";
import { askOffice, obligationByKey, obligationKey, owe } from "./engine";
import { longDay, visitPageLink, visitVars } from "./facts";
import { openConcernsFor } from "../retention/concerns";
import { running } from "./settings";
import { linksFor, stillTrue } from "./truth";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SYSTEM: Actor = { kind: "system" };

/** A cleaner's messages carry the company's own name, the one they work for, as Dispatch's texts do. */
async function crewVars(ctx: MutationCtx, company: Doc<"companies">, cleaner: Doc<"cleaners">, job: Doc<"jobs">) {
  const vars = await visitVars(ctx, company, cleaner, job);
  const name = usableName(company.name);
  return vars && name ? { ...vars, company: name } : null;
}

const jobLink = (ctx: MutationCtx, company: Doc<"companies">, assignment: Doc<"assignments">, actor: Actor) => linksFor(ctx, company, { jobId: assignment.jobId, assignmentId: assignment._id, cleanerId: assignment.cleanerId } as Doc<"noticeObligations">, actor);

/** A visit they accepted, by email beside the text. It makes no assignment and changes none. */
export async function emailAssignment(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, assignment: Doc<"assignments">, cleaner: Doc<"cleaners">, actor: Actor): Promise<void> {
  if (!(await running(ctx, company._id, "assignment_email"))) return;
  await owe(ctx, { company, rule: "assignment_email", moment: `${assignment._id}`, cleaner, jobId: job._id, assignmentId: assignment._id, visitAt: job.startsAt, expiresAt: job.startsAt, vars: await crewVars(ctx, company, cleaner, job), ...(await jobLink(ctx, company, assignment, actor)), actor });
}

/** When a cleaner's report is late: their own finish from when they checked in, or after a report was sent back, plus the company's grace. */
export function reportDueAt(job: Doc<"jobs">, assignment: Doc<"assignments">, graceMinutes: number): number {
  return Math.max(expectedFinish(job, assignment), job.endsAt, job.completionReturn?.at ?? 0) + graceMinutes * MINUTE;
}

/**
 * Looks at one cleaner on one visit under way. Asked once for each round of reporting. Still nothing after as long again,
 * a manager is asked. Someone who hasn't checked in is a different problem, and Dispatch is already on it.
 */
export async function chaseReport(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, assignment: Doc<"assignments">, cleaner: Doc<"cleaners">, now: number): Promise<void> {
  if (job.status !== "in_progress" || !assignment.checkIn || assignment.completion || job.completionReportedAt !== undefined) return;
  const on = await running(ctx, company._id, "completion_missing");
  if (!on) return;
  const grace = on.rule.minutes ?? 45;
  const due = reportDueAt(job, assignment, grace);
  if (now < due) return;
  const moment = `${assignment._id}:${job.completionReturns ?? 0}`;
  const existing = await obligationByKey(ctx, company._id, obligationKey({ rule: "completion_missing", moment, cleaner }));
  if (!existing) {
    await owe(ctx, { company, rule: "completion_missing", moment, cleaner, jobId: job._id, assignmentId: assignment._id, visitAt: job.startsAt, expiresAt: job.endsAt + 12 * HOUR, vars: await crewVars(ctx, company, cleaner, job), ...(await jobLink(ctx, company, assignment, SYSTEM)), actor: SYSTEM });
    return;
  }
  // Asked, and still nothing: whoever closes visits decides. Previewing opens no to-do.
  if (existing.taskId || existing.escalatedAt || existing.state === "preview" || existing.state === "superseded" || now < due + grace * MINUTE || (await stillTrue(ctx, existing, now)) !== null) return;
  await ctx.db.patch(existing._id, { escalatedAt: now });
  await askOffice(ctx, existing, `${cleaner.name} was asked for their report and hasn't sent it.`);
}

/**
 * A manager reviewed a crew's report and closed the visit. Each cleaner who reported hears it was approved, once for the
 * round. The client can be told the visit is finished, unless they have a concern open. An administrative close, without a
 * review, comes nowhere near here, so nothing is ever called approved that wasn't.
 */
export async function visitReviewed(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, crew: Doc<"assignments">[], actor: Actor): Promise<void> {
  if (await running(ctx, company._id, "report_approved")) {
    for (const assignment of crew) {
      if (assignment.status !== "accepted" || !assignment.completion) continue;
      const cleaner = await ctx.db.get(assignment.cleanerId);
      if (cleaner) await owe(ctx, { company, rule: "report_approved", moment: `${assignment._id}:${job.completionReturns ?? 0}`, cleaner, jobId: job._id, assignmentId: assignment._id, visitAt: job.startsAt, expiresAt: Date.now() + 48 * HOUR, vars: await crewVars(ctx, company, cleaner, job), actor });
    }
  }
  if (!(await running(ctx, company._id, "visit_summary"))) return;
  const customer = await ctx.db.get(job.customerId);
  if (!customer || (await openConcernsFor(ctx, company._id, customer._id)).count > 0) return;
  await owe(ctx, { company, rule: "visit_summary", moment: `${job._id}`, customer, jobId: job._id, visitAt: job.startsAt, expiresAt: Date.now() + 72 * HOUR, vars: await visitVars(ctx, company, customer, job), careLinkId: await visitPageLink(ctx, company, job, actor), actor });
}

/**
 * Whether a real payout provider can carry this company's payments, so that one that failed is known (docs/finance/connect-pay.md,
 * docs/finance/company-ach.md). Both are off until an operator sets them up for a company. Test money tells nobody anything.
 */
export function payoutsConnected(companyId: Id<"companies">): boolean {
  if (sender(companyId)?.mode === "live") return true;
  const connect = connectOpenTo(companyId) ? connectPlatform() : null;
  return connect?.ok === true && connect.platform.mode === "live";
}

const testMoney = (provider: Doc<"teamPayments">["provider"]) => provider !== undefined && (provider.adapter === "test" || provider.connect?.mode === "test" || provider.ach?.mode === "test");
const hadLeft = (payment: Doc<"teamPayments">) => payment.status === "paid" || payment.provider?.ref !== undefined || payment.provider?.posted === true || payment.provider?.state === "returned";

/**
 * The Owner's own record that a cleaner was paid, or a provider's that a payment failed. A payment made with test money looks
 * real, so it says nothing to anyone. One that was stopped before it left (their bank wasn't ready, say) is owed again, and
 * the Owner sees it: the cleaner was never told it was coming, so they aren't told that it isn't.
 */
export async function cleanerPayment(ctx: MutationCtx, paymentId: Id<"teamPayments">, rule: "pay_sent" | "pay_problem", actor: Actor): Promise<void> {
  const payment = await ctx.db.get(paymentId);
  if (!payment || testMoney(payment.provider) || !(await running(ctx, payment.companyId, rule))) return;
  if (rule === "pay_problem" && !hadLeft(payment)) return;
  const company = await ctx.db.get(payment.companyId);
  const cleaner = await ctx.db.get(payment.cleanerId);
  if (!company || !cleaner) return;
  const name = usableName(company.name);
  const paid = payment.paidOn ? atLocalMinute(startOfDate(payment.paidOn, company.timezone), 12 * 60, company.timezone) : Date.now();
  await owe(ctx, { company, rule, moment: `${payment._id}`, cleaner, teamPaymentId: payment._id, expiresAt: Date.now() + 72 * HOUR, vars: name ? { first_name: greetingName(cleaner.name), company: name, day: longDay(paid, company.timezone) } : null, actor });
}
