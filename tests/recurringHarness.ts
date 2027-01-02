/**
 * A company with both kinds of recurring plan, for Recurring's tests: a Clients plan set up by a manager, and a Sales plan. The
 * records are made by the product's own functions, never written by hand, so a test sees what a real company would have.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Cadence } from "../convex/lib/sales/cadence";
import { createPlan } from "../convex/lib/sales/plans";
import type { Schedule, Spec } from "../convex/lib/services/spec";
import { company, NOW, start, TEST_LINK_SECRET, type T } from "./harness";
import { homeSpec, publish } from "./salesHarness";

export type As = Awaited<ReturnType<typeof company>>["as"];
export type Shop = { t: T; as: As; companyId: Id<"companies">; serviceKey: string; serviceId: Id<"services"> };

/** Recurring switched on for this deployment, at a fixed moment. Returns what puts it back. */
export function recurringEnv(at = NOW) {
  vi.useFakeTimers();
  vi.setSystemTime(at);
  process.env.RECURRING_WORKSPACE = "on";
  process.env.ACTION_LINK_SECRET = TEST_LINK_SECRET;
  return () => {
    vi.useRealTimers();
    delete process.env.RECURRING_WORKSPACE;
    delete process.env.ACTION_LINK_SECRET;
  };
}

export async function shop(t: T = start(), owner = "owner-a", name = "Alpha Cleaning", spec: Spec = homeSpec()): Promise<Shop> {
  const { as, companyId } = await company(t, owner, name);
  const serviceKey = await publish(as, companyId, spec);
  const serviceId = (await as.query(api.services.catalog, { companyId })).services.find((row) => row.key === serviceKey)!.id;
  return { t, as, companyId, serviceKey, serviceId };
}

export async function client(s: Pick<Shop, "as" | "companyId">, name = "Dana Whitfield", line1 = "12 Elm St") {
  const made = await s.as.mutation(api.clients.create, { companyId: s.companyId, type: "person", name, kind: "home", contact: { name, phone: "512-555-0100", email: `${name.split(" ")[0]!.toLowerCase()}@example.com` }, property: { address: { line1, city: "Austin", region: "TX", postalCode: "78701" }, kind: "home" }, addAnyway: true });
  if (!made.created) throw new Error("not created");
  const profile = await s.as.query(api.clients.profile, { companyId: s.companyId, customerId: made.customerId });
  return { customerId: made.customerId, propertyId: profile.properties[0]!.id as Id<"properties"> };
}

/** A plan a manager sets up in Clients: no agreement about billing, so it is invoiced by hand. */
export async function clientsPlan(s: Shop, where: Awaited<ReturnType<typeof client>>, options: { cadence?: Schedule; startsOn?: string; start?: boolean; startTime?: string } = {}) {
  const made = await s.as.mutation(api.servicePlans.create, { companyId: s.companyId, ...where, serviceId: s.serviceId, kind: "recurring", cadence: options.cadence ?? "every_7_days", startsOn: options.startsOn ?? "2027-03-02", startTime: options.startTime ?? "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1 }, scopeNote: "", start: options.start ?? true });
  return made.planId;
}

/** A plan sold in Sales, made the way a confirmed booking makes one. */
export async function salesPlan(s: Shop, where: Awaited<ReturnType<typeof client>>, options: { cadence?: Cadence; startDate?: string; endDate?: string; billing?: "per_visit" | "monthly_consolidated" | "fixed_monthly"; cents?: number } = {}) {
  return s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    const service = (await ctx.db.get(s.serviceId))!;
    return createPlan(ctx, company, {
      ...where,
      startDate: options.startDate ?? "2027-03-02",
      ...(options.endDate ? { endDate: options.endDate } : {}),
      arrivalMinute: 9 * 60,
      arrivalWindowMinutes: 60,
      durationMinutes: 120,
      crew: 1,
      cadence: options.cadence ?? { kind: "weekly", weekdays: [2] },
      serviceKey: s.serviceKey,
      versionId: service.publishedVersionId!,
      quoteInput: { bedrooms: 2, bathrooms: 1 },
      visitPriceCents: options.cents ?? 18_000,
      billing: options.billing ?? "per_visit",
    });
  });
}

/** Runs what was scheduled for now, and what that schedules for now, without letting days pass. */
export async function settle(t: T) {
  for (let i = 0; i < 30; i += 1) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    const left = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.state.kind === "pending" && row.scheduledTime <= Date.now() + 1).length);
    if (!left) return;
  }
}

/** Turns Recurring on the way an Owner's first visit does, and waits for the list. */
export async function prepared(s: Shop) {
  await s.as.mutation(api.recurring.prepare, { companyId: s.companyId });
  await settle(s.t);
}

export const row = (s: Shop, ref: string) =>
  s.t.run((ctx) =>
    ctx.db
      .query("recurringPlanIndex")
      .withIndex("by_ref", (q) => q.eq("ref", ref))
      .unique(),
  );
export const listed = async (s: Shop, filters: Record<string, unknown> = {}, as: As = s.as) => (await as.query(api.recurring.plans, { companyId: s.companyId, paginationOpts: { numItems: 50, cursor: null }, ...filters })).page;
export const jobsOf = (s: Shop, ref: string) => s.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((job) => job.recurring?.ref === ref).sort((a, b) => a.startsAt - b.startsAt));
/** Everything in the tables an effect would show up in, to prove a read or a rebuild had none. */
export const effects = (s: Pick<Shop, "t">) =>
  s.t.run(async (ctx) => ({
    jobs: (await ctx.db.query("jobs").collect()).map((row) => [row._id, row.status, row.startsAt, row.priceCents ?? null]),
    invoices: (await ctx.db.query("invoices").collect()).map((row) => [row._id, row.status, row.totals.totalCents, row.totals.balanceCents]),
    payments: (await ctx.db.query("payments").collect()).map((row) => [row._id, row.status, row.amountCents]),
    messages: (await ctx.db.query("messages").collect()).length,
    notices: (await ctx.db.query("noticeObligations").collect()).length,
    service: (await ctx.db.query("servicePlans").collect()).map((row) => [row._id, row.revision, row.state, row.priceCents]),
    sales: (await ctx.db.query("recurringPlans").collect()).map((row) => [row._id, row.currentVersion, row.status]),
  }));
export { internal };
