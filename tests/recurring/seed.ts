/**
 * A made-up company's repeating clients, by the thousand, for tests/recurring/load.mjs. It is copied beside the functions of a
 * throwaway backend and never deployed anywhere else. Every row is a copy of one the product made itself, for a client named
 * "Template", with another client's id, address and days.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx } from "../../convex/_generated/server";

const DAY = 86_400_000;
/** A record as it would be written again: without what the database itself adds, and without these. */
function bare<D extends { _id: unknown; _creationTime: number }, K extends keyof D = never>(row: D, ...keys: K[]): Omit<D, "_id" | "_creationTime" | K> {
  const left = { ...row };
  for (const key of ["_id", "_creationTime", ...keys] as (keyof D)[]) delete left[key];
  return left;
}
const CADENCES = ["every_7_days", "every_14_days", "every_14_days", "every_28_days", "once_per_month"] as const;
const STEP = { every_7_days: 7, every_14_days: 14, every_28_days: 28, once_per_month: 30, twice_per_month: 15 } as const;

async function template(ctx: MutationCtx, companyId: Id<"companies">) {
  const customer = (await ctx.db.query("customers").withIndex("by_company_status", (q) => q.eq("companyId", companyId)).first())!;
  const plan = (await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id)).first())!;
  const job = (await ctx.db.query("jobs").withIndex("by_company_customer_start", (q) => q.eq("companyId", companyId).eq("customerId", customer._id)).first())!;
  const invoice = (await ctx.db.query("invoices").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customer._id)).first())!;
  return { customer, plan, job, invoice, property: (await ctx.db.get(plan.propertyId))! };
}

export const cleaners = internalMutation({
  args: { companyId: v.id("companies"), offset: v.number(), count: v.number() },
  handler: async (ctx, args) => {
    for (let i = args.offset; i < args.offset + args.count; i += 1) await ctx.db.insert("cleaners", { companyId: args.companyId, name: `Made-up Cleaner ${i}`, engagement: "contractor", status: "ready", skills: ["standard"], serviceAreas: [`7870${i % 10}`], createdAt: Date.now() });
    return null;
  },
});

/** Clients `offset` on: each with a plan, its visits four weeks back and ahead, crews on four in five, and a bill for each done. */
export const clients = internalMutation({
  args: { companyId: v.id("companies"), offset: v.number(), count: v.number(), today: v.string() },
  handler: async (ctx, args) => {
    const from = await template(ctx, args.companyId);
    const team = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", args.companyId)).take(400);
    const noon = Date.parse(`${args.today}T12:00:00Z`);
    let visits = 0;
    for (let i = args.offset; i < args.offset + args.count; i += 1) {
      const customerId = await ctx.db.insert("customers", { ...bare(from.customer), name: `Made-up Client ${String(i).padStart(6, "0")}`, email: `client${i}@example.com` });
      const address = { ...from.property.address, line1: `${100 + (i % 9_000)} Load Test Ave` };
      const propertyId = await ctx.db.insert("properties", { ...bare(from.property), customerId, address });
      const cadence = CADENCES[i % CADENCES.length]!;
      const step = STEP[cadence];
      const first = noon + ((i % step) - 28) * DAY;
      const day = (at: number) => new Date(at).toISOString().slice(0, 10);
      const planId = await ctx.db.insert("servicePlans", { ...bare(from.plan), customerId, propertyId, cadence, startsOn: day(first), bookedThrough: day(noon + 28 * DAY), skipped: [] });
      for (let at = first; at <= noon + 28 * DAY; at += step * DAY) {
        const done = at < noon;
        const startsAt = at + 4 * 3_600_000 + (i % 7) * 1_800_000;
        const jobId = await ctx.db.insert("jobs", { ...bare(from.job), customerId, propertyId, planId, planDate: day(at), startsAt, endsAt: startsAt + 2 * 3_600_000, status: done ? "completed" : "scheduled", recurring: undefined } as Omit<Doc<"jobs">, "_id" | "_creationTime">);
        visits += 1;
        if (i % 5 && team.length) await ctx.db.insert("assignments", { companyId: args.companyId, jobId, cleanerId: team[(i + visits) % team.length]!._id, status: "accepted", scope: "Made-up visit", payCents: 6_000, offeredAt: noon, respondBy: noon, respondedAt: noon, jobStartsAt: startsAt });
        if (done) await ctx.db.insert("invoices", { ...bare(from.invoice), customerId, propertyId, jobId, servicePlan: { planId }, recurring: undefined, number: undefined, publicId: undefined, createdAt: startsAt } as Omit<Doc<"invoices">, "_id" | "_creationTime">);
      }
    }
    return { visits };
  },
});

/** The template's first visit, done, so the product can bill it once and every copy has a bill shaped like its own. */
export const finishFirst = internalMutation({
  args: { planId: v.id("servicePlans") },
  handler: async (ctx, args) => {
    const plan = (await ctx.db.get(args.planId))!;
    const job = (await ctx.db.query("jobs").withIndex("by_company_customer_start", (q) => q.eq("companyId", plan.companyId).eq("customerId", plan.customerId)).first())!;
    await ctx.db.patch(job._id, { status: "completed" });
    return job._id;
  },
});

const LISTS = ["customers", "servicePlans", "jobs", "invoices", "recurringPlanIndex", "recurringIssues", "recurringDirty", "payments", "membershipEntries", "providerReceipts"] as const;
/** Up to a page of ids, so counts are read in pieces however many there are. */
export const count = internalQuery({
  args: { table: v.union(...(LISTS.map((table) => v.literal(table)) as [ReturnType<typeof v.literal<(typeof LISTS)[number]>>, ReturnType<typeof v.literal<(typeof LISTS)[number]>>])), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query(args.table).paginate({ cursor: args.cursor, numItems: 1_000 });
    return { count: page.page.length, cursor: page.continueCursor, done: page.isDone };
  },
});
/** Days on which one plan has more than one visit still standing, for a page of plans. */
export const doubles = internalQuery({
  args: { companyId: v.id("companies"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", args.companyId)).paginate({ cursor: args.cursor, numItems: 100 });
    let found = 0;
    for (const plan of page.page) {
      const days = (await ctx.db.query("jobs").withIndex("by_company_customer_start", (q) => q.eq("companyId", args.companyId).eq("customerId", plan.customerId)).take(200)).filter((job) => job.planId === plan._id && job.status !== "cancelled").map((job) => job.planDate);
      found += days.length - new Set(days).size;
    }
    return { found, cursor: page.continueCursor, done: page.isDone };
  },
});
/** Each row of the list as it stands, without when it was worked out: what two copies are compared by. */
export const rows = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("recurringPlanIndex").paginate({ cursor: args.cursor, numItems: 200 });
    return { rows: page.page.map((row) => bare(row, "projectedAt", "checkAt")), cursor: page.continueCursor, done: page.isDone };
  },
});
/** Spoils what the list says about every plan, a page being the whole of a test company. Its counts are left as they are. */
export const blot = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const rows = await ctx.db.query("recurringPlanIndex").withIndex("by_company_name", (q) => q.eq("companyId", args.companyId)).take(1_000);
    for (const row of rows) await ctx.db.patch(row._id, { client: "blotted", address: "blotted", service: "blotted" });
    return rows.length;
  },
});
/** A membership with one visit left, and `count` visits two people will want it for, at the same moment. */
export const lastOne = internalMutation({
  args: { membershipId: v.id("memberships"), count: v.number(), day: v.string() },
  handler: async (ctx, args) => {
    const membership = (await ctx.db.get(args.membershipId))!;
    const plan = (await ctx.db.get(membership.planId))!;
    const from = (await ctx.db.query("jobs").withIndex("by_company_customer_start", (q) => q.eq("companyId", plan.companyId).eq("customerId", plan.customerId)).first())!;
    const startsAt = Date.parse(`${args.day}T16:00:00Z`);
    const jobIds: Id<"jobs">[] = [];
    for (let i = 0; i < args.count; i += 1) jobIds.push(await ctx.db.insert("jobs", { ...bare(from), planId: undefined, planDate: undefined, recurring: undefined, startsAt: startsAt + i * 60_000, endsAt: startsAt + i * 60_000 + 3_600_000, status: "scheduled" } as Omit<Doc<"jobs">, "_id" | "_creationTime">));
    return jobIds;
  },
});
