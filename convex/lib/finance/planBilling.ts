/**
 * What a service plan that started online charges after its first payment (convex/lib/booking/repeat.ts has the words): a
 * finished visit for a plan charged by the visit, or a month for a plan charged by the month. Each becomes one ordinary
 * invoice, which the customer's saved card or its pay link settles (autopay.ts). A plan without `billing` is invoiced by
 * hand, as it always was.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { dayBefore, longDate, nextMonth } from "../booking/repeat";
import { recordEvent } from "../events";
import { emptyTotals, liveInvoiceForJob, paidByFee, recompute } from "./ledger";
import { cleanLines } from "./money";
import { newPublicId } from "./payLinks";
import type { InvoiceLine } from "./schema";
import { dueAfterDays, invoiceNumber, settingsOf, settingsRow } from "./settings";

const SYSTEM = { kind: "system" } as const;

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
  const name = job.serviceSnapshot?.name ?? job.serviceType;
  return makeInvoice(ctx, { plan, job, line: { description: `${name} · ${longDate(job.planDate ?? new Date(job.startsAt).toISOString().slice(0, 10))}`, unitCents: job.priceCents, ...(job.serviceSnapshot?.serviceId ? { serviceId: job.serviceSnapshot.serviceId } : {}) } });
}

/**
 * Bills the month that begins on the plan's own date, once, and moves the date on in the same step. A month whose date
 * falls in a pause isn't billed, and an ended plan has no more. How many visits the month has changes nothing.
 */
export async function billMonth(ctx: MutationCtx, planId: Id<"servicePlans">, today: string): Promise<Id<"invoices"> | null> {
  const plan = await ctx.db.get(planId);
  const billing = plan?.billing;
  if (!plan || billing?.kind !== "monthly" || !billing.nextOn || billing.nextOn > today) return null;
  const from = billing.nextOn;
  const next = nextMonth(from, billing.anchorDay ?? Number(from.slice(8)));
  const over = plan.state === "ended" || (plan.endsOn !== undefined && from >= plan.endsOn);
  await ctx.db.patch(planId, { billing: { ...billing, nextOn: over ? undefined : next }, updatedAt: Date.now() });
  const paused = plan.state === "paused" || (plan.pausedFrom !== undefined && from >= plan.pausedFrom && (plan.pausedUntil === undefined || from < plan.pausedUntil));
  if (over || paused || plan.state === "setup" || plan.migration?.held) return null;
  const service = await ctx.db.get(plan.serviceId);
  const through = dayBefore(next);
  return makeInvoice(ctx, { plan, month: { from, through }, draft: billing.collect === "draft", line: { description: `${service?.name ?? "Monthly plan"} · ${longDate(from)} to ${longDate(through)}`, unitCents: billing.cents, ...(service ? { serviceId: service.key } : {}) } });
}
