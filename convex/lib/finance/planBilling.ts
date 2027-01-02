/**
 * What a service plan that started online charges after its first payment (convex/lib/booking/repeat.ts has the words): a
 * finished visit for a plan charged by the visit, or a month for a plan charged by the month. Each becomes one ordinary
 * invoice, which the customer's saved card or its pay link settles (autopay.ts). A plan without `billing` is invoiced by
 * hand, as it always was.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { addDays } from "../agreements/store";
import { dayBefore, longDate, nextMonth } from "../booking/repeat";
import { recordEvent } from "../events";
import { liveTaskByKey, openTask } from "../taskState";
import { emptyTotals, liveInvoiceForJob, paidByFee, recompute } from "./ledger";
import { cleanLines } from "./money";
import { newPublicId } from "./payLinks";
import type { InvoiceLine } from "./schema";
import { priceOn } from "../clients/plans";
import { controlOn } from "../recurring/controls";
import { markService } from "../recurring/project";
import { dueAfterDays, invoiceNumber, settingsOf, settingsRow } from "./settings";

const SYSTEM = { kind: "system" } as const;

/** A month that began longer ago than this was missed (its company was suspended, say): the Owner decides whether it is charged. */
const MISSED_AFTER_DAYS = 7;

type Bill = { plan: Doc<"servicePlans">; line: Omit<InvoiceLine, "id" | "quantity" | "amountCents" | "taxable" | "kind">; job?: Doc<"jobs">; month?: { from: string; through: string }; draft?: boolean };

async function makeInvoice(ctx: MutationCtx, bill: Bill): Promise<Id<"invoices">> {
  const { plan, line, job, month } = bill;
  const now = Date.now();
  const company = (await ctx.db.get(plan.companyId))!;
  const row = await settingsRow(ctx, plan.companyId);
  const settings = settingsOf(row);
  const taxable = line.serviceId !== undefined && settings.taxableServiceIds.includes(line.serviceId) && (settings.taxRateBps ?? 0) > 0;
  const number = bill.draft ? undefined : invoiceNumber(settings);
  if (number) {
    if (row) await ctx.db.patch(row._id, { nextInvoiceNumber: settings.nextInvoiceNumber + 1 });
    else await ctx.db.insert("financeSettings", { companyId: plan.companyId, taxableServiceIds: [], paymentTermsDays: settings.paymentTermsDays, allowPartialPayments: settings.allowPartialPayments, nextInvoiceNumber: settings.nextInvoiceNumber + 1, invoicePrefix: settings.invoicePrefix, revision: 0, updatedAt: now });
  }
  const invoiceId = await ctx.db.insert("invoices", {
    companyId: plan.companyId,
    customerId: plan.customerId,
    propertyId: plan.propertyId,
    ...(job ? { jobId: job._id } : {}),
    ...(number ? { number, publicId: newPublicId(), issuedAt: now, dueAt: dueAfterDays(now, settings.paymentTermsDays, company.timezone) } : {}),
    status: bill.draft ? "draft" : "open",
    lines: cleanLines([{ id: "plan1", kind: "service", quantity: 1, amountCents: line.unitCents, taxable, ...line, description: line.description.slice(0, 190) }]),
    taxRateBps: taxable ? (settings.taxRateBps ?? 0) : 0,
    ...(taxable ? { taxLabel: settings.taxLabel } : {}),
    totals: emptyTotals(),
    servicePlan: { planId: plan._id, ...(month ? { month } : {}) },
    revision: bill.draft ? 0 : 1,
    createdAt: now,
    updatedAt: now,
  });
  const after = await recompute(ctx, invoiceId);
  await recordEvent(ctx, { companyId: plan.companyId, type: bill.draft ? "invoice.created" : "invoice.issued", actor: SYSTEM, subject: { table: "invoices", id: invoiceId }, data: { amountCents: after.totals.totalCents, source: "service_plan" } });
  return invoiceId;
}

/**
 * The invoice for a finished visit of a plan charged by the visit: the one it already has, or a new one at the visit's own
 * price. Null when the visit isn't billed here: a month's fee covers it, or the plan is invoiced by hand.
 */
export async function invoiceForVisit(ctx: MutationCtx, job: Doc<"jobs">): Promise<Id<"invoices"> | null> {
  const plan = job.planId ? await ctx.db.get(job.planId) : null;
  if (!plan || plan.companyId !== job.companyId) return null;
  const live = await liveInvoiceForJob(ctx, job);
  if (live) return live._id;
  if (plan.billing?.kind !== "per_visit" || plan.billing.collect === "draft" || job.recovery || !job.priceCents || (await paidByFee(ctx, job))) return null;
  if (!(await controlOn(ctx, job.companyId, "make_invoices"))) return null;
  const name = job.serviceSnapshot?.name ?? job.serviceType;
  return makeInvoice(ctx, { plan, job, line: { description: `${name} · ${longDate(job.planDate ?? new Date(job.startsAt).toISOString().slice(0, 10))}`, unitCents: job.priceCents, ...(job.serviceSnapshot?.serviceId ? { serviceId: job.serviceSnapshot.serviceId } : {}) } });
}

/**
 * Bills the month that begins on the plan's own date, once, and moves the date on in the same step. A month whose date
 * falls in a pause isn't billed, and an ended plan has no more. How many visits the month has changes nothing.
 * A month that was missed is a draft: the customer agreed to a charge on its date, not to several at once months later.
 */
export async function billMonth(ctx: MutationCtx, planId: Id<"servicePlans">, today: string): Promise<Id<"invoices"> | null> {
  const plan = await ctx.db.get(planId);
  const billing = plan?.billing;
  if (!plan || billing?.kind !== "monthly" || !billing.nextOn || billing.nextOn > today) return null;
  // Switched off: nothing is made and its date doesn't move, so the month is still there when it is switched on again.
  if (!(await controlOn(ctx, plan.companyId, "make_invoices"))) return null;
  const from = billing.nextOn;
  const next = nextMonth(from, billing.anchorDay ?? Number(from.slice(8)));
  // A month that began before the plan's last day is still owed, though the plan was ended meanwhile. It is never collected by
  // itself then: the Owner looks at a draft, because what a client owes for a last month is for a person to say.
  const over = plan.endsOn !== undefined ? from >= plan.endsOn : plan.state === "ended";
  const last = plan.state === "ended";
  await ctx.db.patch(planId, { billing: { ...billing, nextOn: over ? undefined : next }, updatedAt: Date.now() });
  await markService(ctx, plan);
  const paused = plan.state === "paused" || (plan.pausedFrom !== undefined && from >= plan.pausedFrom && (plan.pausedUntil === undefined || from < plan.pausedUntil));
  if (over || paused || plan.state === "setup" || plan.migration?.held) return null;
  const service = await ctx.db.get(plan.serviceId);
  const through = dayBefore(next);
  const missed = from < addDays(today, -MISSED_AFTER_DAYS);
  // A plan a manager set up is always drafted, so only one that would have been charged is news.
  if (missed && billing.collect !== "draft") await sayMissed(ctx, plan.companyId);
  return makeInvoice(ctx, { plan, month: { from, through }, draft: missed || last || billing.collect === "draft", line: { description: `${service?.name ?? "Monthly plan"} · ${longDate(from)} to ${longDate(through)}`, unitCents: priceOn(plan, from).monthCents ?? billing.cents, ...(service ? { serviceId: service.key } : {}) } });
}

/** One task for the company, however many plans and months it is about: each month is a draft of its own. */
async function sayMissed(ctx: MutationCtx, companyId: Id<"companies">): Promise<void> {
  const key = `missed-months:${companyId}`;
  if (await liveTaskByKey(ctx, companyId, key)) return;
  await openTask(ctx, {
    companyId,
    agent: "sales",
    title: "Monthly plans have months that weren't billed",
    nextAction: "Selestial made a draft invoice for each month that was missed. In Revenue, issue the ones you want the customer to pay and discard the rest. Nothing was charged, and no customer was told.",
    dueAt: Date.now() + 24 * 60 * 60_000,
    completionCondition: "Every draft for a missed month was issued or discarded.",
    key,
    actor: SYSTEM,
  });
}
