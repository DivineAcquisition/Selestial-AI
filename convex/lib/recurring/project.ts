/**
 * Keeps the Recurring list in step with the plans (docs/recurring/00-architecture.md).
 *
 * Something about a plan changed: whoever changed it says so with `mark…`, which leaves one small row and schedules one step.
 * That step works the plan out again from the records and writes its row, its issues and the company's counts together. Ten
 * changes in one step are one working-out. If the step is lost, the hourly sweep finds the small row. Nothing here books,
 * bills, charges or tells anyone anything.
 *
 * With Recurring off for the deployment, every function here returns at once.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { HORIZON_DAYS as CLIENTS_HORIZON, seriesDays } from "../clients/plans";
import { staffing } from "../dispatch/crew";
import { invoiceState } from "../finance/invoiceState";
import { addDays, cadenceDates, weekdayOf, type Cadence } from "../sales/cadence";
import { todayIn, versionFor, versionsOf } from "../sales/plans";
import { businessSettingsOf } from "../settings/business";
import { openedFor, recurringOn } from "./controls";
import { ANSWER_BY, BENEFITS_DAYS, detect, issueKey, STAFF_BY, type Facts } from "./issues";
import { loadAny, salesRef, serviceRef, termsOf, type PlanRef, type Terms } from "./sources";
import { startOfDate } from "../time";

type Ctx = QueryCtx | MutationCtx;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Sorts after every real time. */
export const NEVER = 9_000_000_000_000;
export const SHARDS = 16;
const shardOf = (ref: string) => [...ref].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) % SHARDS;

// ── Saying something changed ────────────────────────────────────────────────────────────────────────

export async function markPlan(ctx: MutationCtx, companyId: Id<"companies">, ref: PlanRef): Promise<void> {
  if (!recurringOn() || !(await openedFor(ctx, companyId))) return;
  const waiting = await ctx.db
    .query("recurringDirty")
    .withIndex("by_ref", (q) => q.eq("ref", ref))
    .first();
  if (waiting) return;
  await ctx.db.insert("recurringDirty", { companyId, ref, at: Date.now() });
  await ctx.scheduler.runAfter(0, internal.recurringSweep.refresh, { ref });
}
export const markService = (ctx: MutationCtx, plan: Pick<Doc<"servicePlans">, "_id" | "companyId">) => markPlan(ctx, plan.companyId, serviceRef(plan._id));
export const markSales = (ctx: MutationCtx, plan: Pick<Doc<"recurringPlans">, "_id" | "companyId">) => markPlan(ctx, plan.companyId, salesRef(plan._id));

/** A client or an address changed: each of their plans shows the new one. */
export async function markCustomer(ctx: MutationCtx, customer: Pick<Doc<"customers">, "_id" | "companyId">): Promise<void> {
  if (!recurringOn()) return;
  const rows = await ctx.db
    .query("recurringPlanIndex")
    .withIndex("by_company_customer", (q) => q.eq("companyId", customer.companyId).eq("customerId", customer._id))
    .take(100);
  for (const row of rows) await markPlan(ctx, row.companyId, row.ref as PlanRef);
}

/** The plan a visit belongs to. Either link is enough: a Clients plan is named on the visit, a Sales plan names the visit. */
export async function refOfJob(ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId" | "planId">): Promise<{ ref: PlanRef; day: string | null } | null> {
  if (job.planId) return { ref: serviceRef(job.planId), day: (job as Doc<"jobs">).planDate ?? null };
  const visit = await ctx.db
    .query("planVisits")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .first();
  return visit ? { ref: salesRef(visit.planId), day: visit.date } : null;
}

/** A visit was made, moved, finished, cancelled or staffed. It carries its plan's name, so a day can be listed without asking each visit.
 * `andPlan` is off only while the whole list is made, when every plan is worked out afterwards anyway. */
export async function markJob(ctx: MutationCtx, jobId: Id<"jobs">, andPlan = true): Promise<void> {
  if (!recurringOn()) return;
  const job = await ctx.db.get(jobId);
  const of = job && (await openedFor(ctx, job.companyId)) ? await refOfJob(ctx, job) : null;
  if (!job || !of) return;
  if (job.recurring?.ref !== of.ref) await ctx.db.patch(job._id, { recurring: { on: true, ref: of.ref } });
  if (andPlan) await markPlan(ctx, job.companyId, of.ref);
}

/** The plan an invoice bills: named on it, by the month or contract it is for, or by its visit. */
export async function refOfInvoice(ctx: Ctx, invoice: Doc<"invoices">): Promise<PlanRef | null> {
  if (invoice.servicePlan) return serviceRef(invoice.servicePlan.planId);
  if (invoice.monthly) return salesRef(invoice.monthly.planId);
  if (invoice.contractFee) {
    const contract = await ctx.db.get(invoice.contractFee.contractId);
    const setup = contract ? await ctx.db.get(contract.setupId) : null;
    const lead = setup?.sites.find((site) => site.planId)?.planId;
    return lead ? salesRef(lead) : null;
  }
  const jobId = invoice.jobId ?? invoice.coveredJobIds?.[0];
  const job = jobId ? await ctx.db.get(jobId) : null;
  return job ? ((await refOfJob(ctx, job))?.ref ?? null) : null;
}

/** An invoice was made, or money on it moved. */
export async function markInvoice(ctx: MutationCtx, invoiceId: Id<"invoices">, andPlan = true): Promise<void> {
  if (!recurringOn()) return;
  const invoice = await ctx.db.get(invoiceId);
  const ref = invoice && (await openedFor(ctx, invoice.companyId)) ? await refOfInvoice(ctx, invoice) : null;
  if (!invoice || !ref) return;
  if (invoice.recurring?.ref !== ref) await ctx.db.patch(invoice._id, { recurring: { on: true, ref } });
  if (andPlan) await markPlan(ctx, invoice.companyId, ref);
  await markDays(ctx, invoice);
}

/** The days this invoice's money moved on are added up again, each in a step of its own and once however much changed. */
async function markDays(ctx: MutationCtx, invoice: Doc<"invoices">): Promise<void> {
  const company = await ctx.db.get(invoice.companyId);
  if (!company) return;
  const of = { payments: await ctx.db.query("payments").withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id)).take(50), refunds: await ctx.db.query("refunds").withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id)).take(50) };
  const days = new Set([...of.payments.flatMap((row) => (row.succeededAt ? [todayIn(company.timezone, row.succeededAt)] : [])), ...of.refunds.flatMap((row) => (row.settledAt ? [todayIn(company.timezone, row.settledAt)] : []))]);
  for (const day of days) {
    const row = await ctx.db
      .query("recurringMoneyDays")
      .withIndex("by_company_day", (q) => q.eq("companyId", company._id).eq("day", day))
      .unique();
    if (row && !row.done) continue;
    if (row) await ctx.db.patch(row._id, { done: false });
    else await ctx.db.insert("recurringMoneyDays", { companyId: company._id, day, currency: "usd", collectedCents: 0, refundedCents: 0, payments: 0, done: false, computedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.recurringMoney.workDay, { companyId: company._id, day });
  }
}

// ── Working a plan out ──────────────────────────────────────────────────────────────────────────────

/** The plan's visits around now, whichever way its source keeps them. */
async function visitsAround(ctx: Ctx, terms: Terms, now: number) {
  if (terms.source === "service") {
    const planId = terms.planId as Id<"servicePlans">;
    const rows = (from: number, to: number, order: "asc" | "desc", take: number) =>
      ctx.db
        .query("jobs")
        .withIndex("by_company_plan", (q) => q.eq("companyId", terms.companyId).eq("planId", planId).gte("startsAt", from).lt("startsAt", to))
        .order(order)
        .take(take);
    return { ahead: await rows(now, now + 400 * DAY, "asc", 80), behind: await rows(0, now, "desc", 20), undecided: [] as { day: string; visitId: string }[], decided: new Set<string>() };
  }
  const planId = terms.planId as Id<"recurringPlans">;
  const today = todayIn(terms.timezone, now);
  // A visit moved on its own keeps the day its series gave it, so the days just past are read with the ones ahead.
  const near = await ctx.db
    .query("planVisits")
    .withIndex("by_plan_date", (q) => q.eq("planId", planId).gte("date", addDays(today, -21)))
    .take(160);
  const past = await ctx.db
    .query("planVisits")
    .withIndex("by_plan_date", (q) => q.eq("planId", planId).lt("date", addDays(today, -21)))
    .order("desc")
    .take(8);
  const jobs = (await Promise.all([...past, ...near].filter((row) => row.jobId && row.state !== "cancelled").map((row) => ctx.db.get(row.jobId!)))).filter((job): job is Doc<"jobs"> => job !== null);
  return {
    ahead: jobs.filter((job) => job.startsAt >= now).sort((a, b) => a.startsAt - b.startsAt),
    behind: jobs.filter((job) => job.startsAt < now).sort((a, b) => b.startsAt - a.startsAt),
    undecided: near.filter((row) => row.state === "exception" && row.date >= today).map((row) => ({ day: row.date, visitId: row._id as string })),
    decided: new Set(near.filter((row) => !(row.state === "cancelled" && row.exception?.startsWith("Replaced"))).map((row) => row.date)),
  };
}

/** The days the plan's own rules give from today through what should be booked, leaving out its pauses, skips and end. */
export async function expectedDays(ctx: Ctx, found: NonNullable<Awaited<ReturnType<typeof loadAny>>>, company: Doc<"companies">, from: string, through: string): Promise<string[]> {
  if (found.source === "service") {
    const plan = found.plan;
    return plan.kind === "recurring" && plan.state === "active" ? seriesDays(plan, from > plan.startsOn ? from : plan.startsOn, through) : [];
  }
  const plan = found.plan;
  if (plan.status !== "active") return [];
  const versions = await versionsOf(ctx, plan._id);
  const hours = businessSettingsOf(company).hours;
  const closed = new Set(hours.length ? [0, 1, 2, 3, 4, 5, 6].filter((day) => !hours.some((row) => row.weekday === day)) : []);
  const until = plan.endDate && plan.endDate < through ? plan.endDate : through;
  const days = new Set<string>();
  for (const version of versions) {
    const start = [from, version.effectiveFrom, plan.startDate].sort().at(-1)!;
    for (const day of cadenceDates(version.cadence as Cadence, version.anchorDate ?? version.effectiveFrom, start, until, 400)) if (versionFor(versions, day)?._id === version._id) days.add(day);
  }
  return [...days].sort().filter((day) => !closed.has(weekdayOf(day)) && !(plan.pause && day >= plan.pause.from && (!plan.pause.until || day <= plan.pause.until)));
}

/** The plan's invoices, newest first. A Clients plan's are named on them; another's carry its ref once they have been seen. */
export async function invoicesOf(ctx: Ctx, terms: Pick<Terms, "companyId" | "customerId" | "ref">, take = 40): Promise<Doc<"invoices">[]> {
  const rows = await ctx.db
    .query("invoices")
    .withIndex("by_company_customer", (q) => q.eq("companyId", terms.companyId).eq("customerId", terms.customerId))
    .order("desc")
    .take(200);
  const out: Doc<"invoices">[] = [];
  for (const row of rows) {
    const ref = row.recurring?.ref ?? (await refOfInvoice(ctx, row));
    if (ref === terms.ref) out.push(row);
    if (out.length >= take) break;
  }
  return out;
}

const UNANSWERED: readonly Doc<"payments">["status"][] = ["processing", "checking"];

async function moneyFacts(ctx: Ctx, terms: Terms, now: number): Promise<Facts["money"]> {
  const out: Facts["money"] = { unknown: null, failed: null, overdue: null, noPermission: false };
  let late = 0;
  for (const invoice of await invoicesOf(ctx, terms, 24)) {
    if (invoice.status !== "open") continue;
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_company_invoice", (q) => q.eq("companyId", invoice.companyId).eq("invoiceId", invoice._id))
      .order("desc")
      .take(20);
    // A bank debit takes days on its own. A card answers in seconds, so one that hasn't is a question for a person.
    const silent = payments.find((p) => (p.status === "checking" || (p.status === "processing" && p.method === "card")) && now - p.createdAt > ANSWER_BY);
    if (silent && !out.unknown) out.unknown = { invoiceId: invoice._id, cents: silent.amountCents, since: silent.createdAt };
    const last = payments.find((p) => p.status !== "canceled" && p.status !== "voided");
    if (last?.automatic && last.status === "failed" && !payments.some((p) => UNANSWERED.includes(p.status)) && !out.failed) out.failed = { invoiceId: invoice._id, cents: invoice.totals.balanceCents };
    if (invoiceState(invoice, now) === "overdue") {
      late += 1;
      out.overdue = { invoiceId: invoice._id, cents: invoice.totals.balanceCents - invoice.totals.processingCents, count: late };
    }
  }
  if (terms.collect === "card" && terms.source === "service" && terms.state !== "ended") {
    const rows = await ctx.db
      .query("paymentAuthorizations")
      .withIndex("by_company_plan", (q) => q.eq("companyId", terms.companyId).eq("scope.planId", terms.planId as Id<"servicePlans">))
      .take(20);
    out.noPermission = !rows.some((row) => row.status === "active" && row.customerId === terms.customerId);
  }
  return out;
}

async function benefitFacts(ctx: Ctx, terms: Terms, today: string): Promise<Facts["benefits"]> {
  if (terms.source !== "service") return null;
  const membership = await ctx.db
    .query("memberships")
    .withIndex("by_plan", (q) => q.eq("planId", terms.planId as Id<"servicePlans">))
    .first();
  if (!membership || membership.state !== "active") return null;
  const lots = await ctx.db
    .query("membershipLots")
    .withIndex("by_membership_period", (q) => q.eq("membershipId", membership._id))
    .order("desc")
    .take(24);
  const soon = lots.filter((lot) => lot.expiresOn >= today && lot.expiresOn <= addDays(today, BENEFITS_DAYS) && lot.given + lot.adjusted - lot.reserved - lot.spent - lot.expired > 0).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  const first = soon[0];
  return first ? { expiresOn: first.expiresOn, units: first.given + first.adjusted - first.reserved - first.spent - first.expired } : null;
}

type Row = Omit<Doc<"recurringPlanIndex">, "_id" | "_creationTime">;
type Count = { pending: number; running: number; paused: number; ended: number; attention: number; attentionWork: number; monthlyCents: number; pausedMonthlyCents: number; pendingMonthlyCents: number; visitsMonthCents: number };
const ZERO: Count = { pending: 0, running: 0, paused: 0, ended: 0, attention: 0, attentionWork: 0, monthlyCents: 0, pausedMonthlyCents: 0, pendingMonthlyCents: 0, visitsMonthCents: 0 };

/** What one row adds to its company's counts. */
export function countOf(row: Pick<Row, "state" | "attention" | "issues" | "held" | "monthlyCents" | "visitsMonthCents">): Count {
  const runs = !row.held;
  return {
    ...ZERO,
    [row.state]: 1,
    attention: row.attention ? 1 : 0,
    attentionWork: row.issues > 0 ? 1 : 0,
    monthlyCents: runs && row.state === "running" ? row.monthlyCents : 0,
    pausedMonthlyCents: runs && row.state === "paused" ? row.monthlyCents : 0,
    pendingMonthlyCents: runs && row.state === "pending" ? row.monthlyCents : 0,
    visitsMonthCents: runs && row.state === "running" ? row.visitsMonthCents : 0,
  };
}

async function addToCounts(ctx: MutationCtx, companyId: Id<"companies">, shard: number, before: Row | null, after: Row | null): Promise<void> {
  const a = before ? countOf(before) : ZERO;
  const b = after ? countOf(after) : ZERO;
  const keys = Object.keys(ZERO) as (keyof Count)[];
  if (keys.every((key) => a[key] === b[key])) return;
  const row = await ctx.db
    .query("recurringCounts")
    .withIndex("by_company_shard", (q) => q.eq("companyId", companyId).eq("shard", shard))
    .unique();
  const next = Object.fromEntries(keys.map((key) => [key, (row?.[key] ?? 0) + b[key] - a[key]])) as Count;
  if (row) await ctx.db.patch(row._id, next);
  else await ctx.db.insert("recurringCounts", { companyId, shard, ...next });
}

async function writeIssues(ctx: MutationCtx, terms: Terms, found: ReturnType<typeof detect>, now: number): Promise<{ open: number; money: number; top: Row["topIssue"] }> {
  const wanted = new Map(found.map((issue) => [issueKey(terms.ref, issue), issue]));
  const current = await ctx.db
    .query("recurringIssues")
    .withIndex("by_ref_status", (q) => q.eq("ref", terms.ref).eq("status", "open"))
    .take(100);
  for (const row of current) {
    const still = wanted.get(row.key);
    if (!still) await ctx.db.patch(row._id, { status: "settled", settledAt: now, settledBy: { kind: "system" }, reason: "The records put it right." });
    else if (JSON.stringify(still.facts ?? null) !== JSON.stringify(row.facts ?? null) || still.urgency !== row.urgency) await ctx.db.patch(row._id, { facts: still.facts, urgency: still.urgency, lastSeenAt: now });
  }
  const open = new Set(current.filter((row) => wanted.has(row.key)).map((row) => row.key));
  for (const [key, issue] of wanted) {
    if (open.has(key)) continue;
    const before = await ctx.db
      .query("recurringIssues")
      .withIndex("by_company_key", (q) => q.eq("companyId", terms.companyId).eq("key", key))
      .first();
    // Someone looked at this very thing and set it aside. It stays that way until it is another visit, day or invoice.
    if (before?.status === "set_aside") {
      wanted.delete(key);
      continue;
    }
    if (before) await ctx.db.patch(before._id, { status: "open", facts: issue.facts, urgency: issue.urgency, lastSeenAt: now, settledAt: undefined, settledBy: undefined, reason: undefined });
    else
      await ctx.db.insert("recurringIssues", {
        companyId: terms.companyId,
        ref: terms.ref,
        customerId: terms.customerId,
        propertyId: terms.propertyId,
        code: issue.code,
        period: issue.period,
        key,
        money: issue.money,
        urgency: issue.urgency,
        status: "open",
        ...(issue.jobId ? { jobId: issue.jobId as Id<"jobs"> } : {}),
        ...(issue.invoiceId ? { invoiceId: issue.invoiceId as Id<"invoices"> } : {}),
        ...(issue.facts ? { facts: issue.facts } : {}),
        firstSeenAt: now,
        lastSeenAt: now,
      });
  }
  const rows = [...wanted.values()];
  // The list is read by people who may not see money, so the one it shows is never about money when anything else is open.
  return { open: rows.filter((row) => !row.money).length, money: rows.filter((row) => row.money).length, top: (rows.find((row) => !row.money) ?? rows[0])?.code };
}

/** Works one plan out from its records and writes its row. Run twice, it writes the same. */
export async function refreshPlan(ctx: MutationCtx, ref: string): Promise<"written" | "removed" | "missing"> {
  const before = await ctx.db
    .query("recurringPlanIndex")
    .withIndex("by_ref", (q) => q.eq("ref", ref))
    .unique();
  const found = await loadAny(ctx, ref);
  const company = found ? await ctx.db.get(found.plan.companyId) : null;
  if (!found || !company || (found.source === "service" && found.plan.kind !== "recurring" && found.plan.state === "ended" && !before)) {
    if (!before) return "missing";
    await ctx.db.delete(before._id);
    await addToCounts(ctx, before.companyId, before.shard, before, null);
    return "removed";
  }
  const now = Date.now();
  const terms = await termsOf(ctx, found, company);
  const today = todayIn(terms.timezone, now);
  const [customer, property, contacts] = await Promise.all([
    ctx.db.get(terms.customerId),
    ctx.db.get(terms.propertyId),
    ctx.db
      .query("clientContacts")
      .withIndex("by_company_customer", (q) => q.eq("companyId", terms.companyId).eq("customerId", terms.customerId))
      .take(20),
  ]);
  const around = await visitsAround(ctx, terms, now);
  const ahead = around.ahead.filter((job) => job.status === "scheduled" || job.status === "in_progress");
  const next = ahead[0] ?? null;
  const assignments = next
    ? await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", terms.companyId).eq("jobId", next._id))
        .take(40)
    : [];
  const crew = next ? staffing(next, assignments) : null;
  const names: string[] = [];
  for (const row of assignments.filter((one) => one.status === "accepted").slice(0, 3)) names.push((await ctx.db.get(row.cleanerId))?.name ?? "A cleaner");
  const late = around.behind.find((job) => job.status === "scheduled" && job.endsAt < now - 12 * HOUR) ?? null;
  const last = around.behind.find((job) => job.status === "completed") ?? null;

  const horizonDays = found.source === "service" ? CLIENTS_HORIZON : found.plan.horizonDays;
  const service = found.source === "service" ? await ctx.db.get(found.plan.serviceId) : null;
  const taken = new Set([...around.ahead, ...around.behind].filter((job) => job.status !== "cancelled" || job.skipped).map((job) => job.planDate ?? todayIn(terms.timezone, job.startsAt)));
  const days = terms.state !== "ended" && !terms.held ? await expectedDays(ctx, found, company, addDays(today, 1), addDays(today, horizonDays - 1)) : [];
  const facts: Facts = {
    now,
    today,
    horizonDays,
    next: next ? { jobId: next._id, day: todayIn(terms.timezone, next.startsAt), startsAt: next.startsAt, open: crew!.open, held: next.migration?.held ?? false } : null,
    late: late ? { jobId: late._id, day: todayIn(terms.timezone, late.startsAt), endsAt: late.endsAt } : null,
    missing: days.filter((day) => !taken.has(day) && !around.decided.has(day)).slice(0, 20),
    undecided: around.undecided,
    serviceArchived: service !== null && service.status !== "active",
    money: await moneyFacts(ctx, terms, now),
    benefits: await benefitFacts(ctx, terms, today),
  };
  const issues = await writeIssues(ctx, terms, detect(terms, facts), now);
  const client = customer?.name ?? "A client";
  const address = property ? [property.label?.trim() || property.address.line1, property.address.city].filter(Boolean).join(", ") : "";
  const contract = terms.contractId ? await ctx.db.get(terms.contractId) : null;
  const searchText = [client, ...contacts.filter((row) => row.status === "active").flatMap((row) => [row.name, row.email ?? ""]), property?.label ?? "", property?.address.line1 ?? "", property?.address.city ?? "", property?.address.postalCode ?? "", terms.service, contract?.title ?? ""].join(" ").replace(/\s+/g, " ").trim().slice(0, 800);
  const row: Row = {
    companyId: terms.companyId,
    ref,
    source: terms.source,
    ...(terms.source === "service" ? { servicePlanId: terms.planId as Id<"servicePlans"> } : { salesPlanId: terms.planId as Id<"recurringPlans"> }),
    ...(terms.contractId ? { contractId: terms.contractId } : {}),
    customerId: terms.customerId,
    propertyId: terms.propertyId,
    client,
    sortName: `${client.toLowerCase()} ${ref}`,
    address,
    searchText,
    service: terms.service,
    workKind: property?.kind ?? "home",
    state: terms.state,
    held: terms.held,
    frequency: terms.frequency,
    frequencyWords: terms.frequencyWords,
    basis: terms.basis,
    collect: terms.collect,
    cents: terms.cents,
    unit: terms.unit,
    monthlyCents: terms.monthlyCents,
    visitsMonthCents: terms.visitsMonthCents,
    timezone: terms.timezone,
    startsOn: terms.startsOn,
    ...(terms.lastDay ? { lastDay: terms.lastDay } : {}),
    ...(terms.pause ? { pausedFrom: terms.pause.from, ...(terms.pause.until ? { pausedUntil: terms.pause.until } : {}) } : {}),
    ...(next ? { nextAt: next.startsAt, nextJobId: next._id } : {}),
    nextSort: next?.startsAt ?? NEVER,
    ...(last ? { lastAt: last.startsAt } : {}),
    cleaners: names,
    assigned: crew !== null && crew.open === 0,
    ...(terms.billsOn ? { billsOn: terms.billsOn } : {}),
    issues: issues.open,
    moneyIssues: issues.money,
    ...(issues.top ? { topIssue: issues.top } : {}),
    attention: issues.open + issues.money > 0,
    shard: before?.shard ?? shardOf(ref),
    checkAt: nextLook(next, now, startOfDate(addDays(today, 1), terms.timezone)),
    projectedAt: now,
  };
  if (before) await ctx.db.replace(before._id, row);
  else await ctx.db.insert("recurringPlanIndex", row);
  await addToCounts(ctx, row.companyId, row.shard, before, row);
  return "written";
}

/** When time alone could change what the row says: a visit comes within three days, starts or is over, or a day begins. */
function nextLook(next: Doc<"jobs"> | null, now: number, tomorrow: number): number {
  const moments = [tomorrow];
  if (next) moments.push(next.startsAt - STAFF_BY, next.startsAt - DAY, next.startsAt + 1, next.endsAt + 12 * HOUR);
  return Math.max(now + 15 * 60_000, Math.min(...moments.filter((at) => at > now)));
}

export const totalsOf = async (ctx: Ctx, companyId: Id<"companies">): Promise<Count> => {
  const rows = await ctx.db
    .query("recurringCounts")
    .withIndex("by_company_shard", (q) => q.eq("companyId", companyId))
    .take(SHARDS + 4);
  return (Object.keys(ZERO) as (keyof Count)[]).reduce((sum, key) => ({ ...sum, [key]: rows.reduce((total, row) => total + row[key], 0) }), ZERO);
};
