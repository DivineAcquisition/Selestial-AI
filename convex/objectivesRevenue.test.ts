/**
 * @vitest-environment edge-runtime
 *
 * Objectives phase 3: revenue. Sales measures scheduled recurring service value a month from the company's own
 * recurring plans (net change or total, in whole cents); Retention counts confirmed bookings that follow return
 * outreach by customers inactive at the start, net of discounts, with cancellations and over-ceiling discounts kept
 * out and said why. Money is the Owner's to see: a Manager sees the share of the way, never an amount. Nothing here
 * calls a model or sends anything.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, dispatchCleaner, NOW, refusal, type T } from "../tests/harness";
import { setup } from "../tests/objectivesHarness";
import { homeSpec, publish } from "../tests/salesHarness";
import { objectivePricingProblem } from "./agents/tools/retention";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { discountPercent, judge, type Candidate } from "./lib/objectives/retention";
import { dollars, monthlyCents, movements, visitsPerYear, type PlanValue } from "./lib/objectives/sales";
import { maskMoney, shareOf } from "./lib/objectives/visibility";

const DAY = 24 * 60 * 60 * 1000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

describe("Revenue objectives: the rules", () => {
  it("turns each cadence into a monthly amount with one rounding, in whole cents", () => {
    expect(visitsPerYear({ kind: "weekly", weekdays: [1, 4] })).toBe(104);
    expect(visitsPerYear({ kind: "every_2_weeks", weekday: 2 })).toBe(26);
    expect(visitsPerYear({ kind: "every_4_weeks", weekday: 2 })).toBe(13);
    expect(visitsPerYear({ kind: "monthly", dayOfMonth: 1 })).toBe(12);
    expect(visitsPerYear({ kind: "twice_monthly", days: [1, 15] })).toBe(24);
    // $150 every two weeks is $325 a month: 15000 × 26 / 12.
    expect(monthlyCents(15000, { kind: "every_2_weeks", weekday: 2 })).toBe(32500);
    expect(monthlyCents(0, { kind: "monthly", dayOfMonth: 1 })).toBe(0);
  });

  it("nets gains against losses: adding $5,000 and losing $1,000 is $4,000", () => {
    const plan = (id: string, cents: number, why: PlanValue["why"] = "active"): PlanValue => ({ planId: id as Id<"recurringPlans">, customerId: "c" as Id<"customers">, cents, why });
    const baseline = new Map([
      ["old-1", 100_000],
      ["old-2", 50_000],
    ]);
    const now = [plan("old-1", 0, "ended"), plan("old-2", 50_000), plan("new-1", 300_000), plan("new-2", 200_000)];
    const { net, total, moves } = movements(now, baseline, dollars);
    expect(net).toBe(400_000);
    expect(total).toBe(550_000);
    expect(moves.find((m) => m.planId === "old-1")).toMatchObject({ delta: -100_000, words: "Ended: $1,000 a month lost." });
    // A paused plan subtracts while paused, and says so.
    expect(movements([plan("old-1", 0, "paused")], new Map([["old-1", 20_000]]), dollars).moves[0].words).toMatch(/Paused/);
  });

  it("counts a booking only after return outreach, confirmed, and within the discount ceiling", () => {
    const base: Candidate = { bookingId: "b" as Id<"bookings">, customerId: "c" as Id<"customers">, cents: 20000, at: NOW, status: "confirmed", discount: null, caseAt: NOW - DAY };
    const [counted, noOutreach, cancelled, pending, overCeiling, within] = judge(
      [base, { ...base, caseAt: null }, { ...base, status: "cancelled" }, { ...base, status: "requested" }, { ...base, discount: 25 }, { ...base, discount: 10, cents: 18000 }],
      15,
      dollars,
    );
    expect(counted).toMatchObject({ role: "counted", words: "Returned and booked: $200." });
    expect(noOutreach.role).toBe("excluded");
    expect(cancelled).toMatchObject({ role: "excluded", words: "Cancelled: $200 no longer counts." });
    expect(pending.role).toBe("excluded");
    expect(overCeiling.words).toMatch(/past the 15% ceiling/);
    expect(within).toMatchObject({ role: "counted", words: "Returned and booked: $180 after a 10% discount." });
    expect(discountPercent({ override: { referenceCents: 20000, proposedCents: 17000, reason: "x", state: "approved" } })).toBe(15);
    expect(discountPercent({})).toBeNull();
  });

  it("hides amounts from anyone but the Owner", () => {
    expect(maskMoney("Add $5,000 a month in recurring service")).toBe("Add $— in recurring service");
    expect(maskMoney("Shrank from $300 to $250.50 a month. Lost −$1,000")).toBe("Shrank from $— to $—. Lost $—");
    expect(shareOf(250_000, 500_000)).toBe(50);
    expect(shareOf(-10, 500)).toBe(0);
    expect(shareOf(900, 500)).toBe(100);
  });
});

describe("Revenue objectives: end to end", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  type S = Awaited<ReturnType<typeof setup>>;

  /** A customer booked on recurring service the way a real booking makes it: a recurring plan with a price in force. */
  async function recurringCustomer(s: S, key: string, name: string, cadence: Record<string, unknown> = { kind: "every_2_weeks", weekday: 2 }) {
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name, kind: "home", email: `${name.split(" ")[0].toLowerCase()}@example.com` });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "booking", customerId, propertyId, bookingKind: "recurring" });
    const { revision } = await s.as.mutation(api.sales.saveDraft, {
      companyId: s.companyId,
      draftId,
      revision: 0,
      body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-02", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" }, recurring: { cadence, billing: "per_visit" } },
    });
    const { bookingId } = await s.as.mutation(api.bookings.request, { companyId: s.companyId, draftId, revision, sendLinks: false });
    await s.as.mutation(api.bookings.confirmNow, { companyId: s.companyId, bookingId });
    await settle(s.t);
    const booking = (await s.as.query(api.bookings.get, { companyId: s.companyId, bookingId })).booking;
    return { customerId, propertyId, planId: booking.planId!, bookingId };
  }

  async function operate() {
    const s = await setup({ plan: "operate" });
    const key = await publish(s.as, s.companyId, homeSpec());
    await dispatchCleaner(s.as, s.companyId, "Ana", { shareBps: null });
    await dispatchCleaner(s.as, s.companyId, "Bo", { shareBps: null });
    return { s, key };
  }

  it("Sales: counts the net change in recurring monthly value from the start, and a Manager sees only the share", async () => {
    const { s, key } = await operate();
    const first = await recurringCustomer(s, key, "Dana Whitfield");
    const startValue = (await s.t.run((ctx) => ctx.db.query("recurringPlanVersions").collect())).find((row) => row.planId === first.planId)!;
    const perMonth = monthlyCents(startValue.visitPriceCents, startValue.cadence);
    expect(perMonth).toBeGreaterThan(0);

    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "sales.net_recurring", mode: "add", amountCents: 500_000, deadline: { kind: "days", days: 60 } } });
    expect(preview).toMatchObject({ ok: true, card: { title: "Add $5,000 a month in recurring service", canStart: true, lead: "sales" } });
    if (!preview.ok) throw new Error("no plan");
    expect(preview.card.steps[0].allowedActions).not.toContain("sales.discount_in_band");
    expect(preview.card.summary).toMatch(/not cash collected/);

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "sales.net_recurring", mode: "add", amountCents: 500_000, deadline: { kind: "days", days: 60 } }, requestKey: "sales-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view).toMatchObject({ state: "active", actual: 0, unit: "cents", baseline: { value: perMonth } });

    // A new recurring customer adds their monthly value; the event wakes the check or the next one reads it.
    const second = await recurringCustomer(s, key, "Eli Moreno");
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(perMonth);
    expect(view.evidence.filter((row) => row.active && row.role === "counted")).toHaveLength(1);
    expect(view.evidence[0]).toMatchObject({ source: { table: "recurringPlans", id: second.planId } });

    // The first customer ends: their value comes off. Net is back to zero, and the history says why.
    await s.as.mutation(api.plans.end, { companyId: s.companyId, planId: first.planId, lastDate: "2027-03-01", reason: "Moving away" });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(0);
    expect(view.evidence.some((row) => row.words.startsWith("Ended:"))).toBe(true);
    // Sales was woken once, for the Owner who started it, with only the agreed actions.
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    expect(runs.filter((run) => run.agent === "sales" && run.objective?.objectiveId === objectiveId)).toHaveLength(1);

    // A Manager sees that it exists and how far along it is, never an amount, and can't change it.
    const manager = await addMember(s.t, s.as, s.companyId, "manager-rev", "manager");
    const rows = await manager.query(api.objectives.list, { companyId: s.companyId });
    const row = rows.find((item) => item.id === objectiveId)!;
    expect(row).toMatchObject({ unit: "share", target: 100, amountsHidden: true, title: "Add $— in recurring service" });
    const managerView = await manager.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(managerView.baseline).toBeNull();
    expect(JSON.stringify(managerView)).not.toMatch(/\$\d/);
    expect(await refusal(manager.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { target: 100_000 }, reason: "smaller" }))).toMatch(/Only the Owner/);
    const managerPlan = await manager.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "sales.net_recurring", mode: "add", amountCents: 100_000, deadline: { kind: "days", days: 30 } } });
    expect(managerPlan.ok && managerPlan.card.canStart).toBe(false);
    // A Manager may still pause it: stopping work is never the Owner's alone.
    await manager.mutation(api.objectives.pause, { companyId: s.companyId, objectiveId });
    expect((await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId })).state).toBe("paused");

    // "Keep the goal but drop discounts" is a revision the Owner previews first.
    const dry = await s.as.mutation(api.objectives.revise, { companyId: s.companyId, objectiveId, revision: 1, change: { allowDiscounts: true }, reason: "Allow small discounts" });
    expect(dry).toMatchObject({ confirmed: false, changes: ["Discounts inside your rules allowed"] });
  });

  it("Retention: counts bookings that follow return outreach, and drops a cancelled one", async () => {
    const { s, key } = await operate();
    // Dana was last cleaned 90 days ago and has nothing scheduled: inactive at the start.
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    await s.t.run(async (ctx) => {
      await ctx.db.insert("jobs", { companyId: s.companyId, customerId, propertyId, serviceType: "standard", scope: "Standard clean", requiredSkills: [], startsAt: NOW - 90 * DAY, endsAt: NOW - 90 * DAY + 3 * 60 * 60 * 1000, status: "completed", createdAt: NOW - 100 * DAY } as never);
    });
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "retention.recovered_bookings", amountCents: 30_000, deadline: { kind: "days", days: 30 }, inactiveDays: 60, discountCeiling: 10 } });
    expect(preview).toMatchObject({ ok: true, card: { canStart: true, facts: [{ value: 1 }, { value: 0 }] } });

    const { objectiveId } = await s.as.mutation(api.objectives.saveDraft, { companyId: s.companyId, request: { kind: "retention.recovered_bookings", amountCents: 30_000, deadline: { kind: "days", days: 30 }, inactiveDays: 60, discountCeiling: 10 }, requestKey: "ret-1" });
    await s.as.mutation(api.objectives.start, { companyId: s.companyId, objectiveId, revision: 1 });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });

    // Retention opens a return case for her after the start; then she books.
    vi.setSystemTime(NOW + DAY);
    await s.t.run((ctx) =>
      ctx.db.insert("retentionCases", { companyId: s.companyId, kind: "reactivation", key: `return:${customerId}`, status: "action_underway", customerId, segment: "residential_one_time", title: "Return offer", happened: "Inactive 90 days.", doing: "Return offer sent.", origin: "signal", areas: [], dueAt: NOW + 7 * DAY, revision: 1, createdAt: NOW + DAY, updatedAt: NOW + DAY }),
    );
    vi.setSystemTime(NOW + 2 * DAY);
    const draftId = await s.as.mutation(api.sales.startDraft, { companyId: s.companyId, mode: "booking", customerId, propertyId, bookingKind: "one_time" });
    const { revision } = await s.as.mutation(api.sales.saveDraft, { companyId: s.companyId, draftId, revision: 0, body: { service: { key, input: { bedrooms: 3, bathrooms: 2 } }, schedule: { date: "2027-03-09", arrivalMinute: 9 * 60, windowMinutes: 60 }, payment: { policy: "after_service" } } });
    const { bookingId } = await s.as.mutation(api.bookings.request, { companyId: s.companyId, draftId, revision, sendLinks: false });
    await s.as.mutation(api.bookings.confirmNow, { companyId: s.companyId, bookingId });
    await settle(s.t);
    const price = (await s.t.run((ctx) => ctx.db.get(bookingId)))!.priceCents;

    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    let view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(price);
    expect(view.evidence.find((row) => row.source.id === bookingId)).toMatchObject({ role: "counted", via: "Return outreach" });

    // She cancels the visit: the booking stops counting and says why. Nothing else is cancelled by the objective.
    const jobId = (await s.t.run((ctx) => ctx.db.get(bookingId)))!.jobId!;
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "Changed plans" });
    await s.t.mutation(internal.objectives.evaluateNow, { objectiveId, reason: "test" });
    view = await s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });
    expect(view.actual).toBe(0);
    expect(view.evidence.find((row) => row.source.id === bookingId)).toMatchObject({ role: "excluded", words: expect.stringMatching(/^Cancelled/) });
    const runs = await s.t.run((ctx) => ctx.db.query("agentRuns").collect());
    const run = runs.find((row) => row.agent === "retention" && row.objective?.objectiveId === objectiveId)!;
    expect(run.goal).toMatch(/name no price, no discount and nothing free/);
    expect(run.goal).toMatch(/discount of 10% or less/);
    // The hard cap: a message written for this objective that names a discount, a price or something free is
    // refused, whatever the ceiling; the same words from work that isn't for an objective are left to the usual rules.
    const pricing = (body: string, working = run) => s.t.run((ctx) => objectivePricingProblem({ db: ctx.db, run: working }, body));
    expect(await pricing("Come back this month for 20% off your next clean")).toMatch(/discount up to 10% is given by Sales or a person/);
    expect(await pricing("We'd love to have you back: book a free consultation")).toMatch(/names a price, a discount or something free/);
    expect(await pricing("It has been a while since your last clean. Would you like us to come back?")).toBeNull();
    expect(await pricing("Come back for 20% off", { ...run, objective: undefined })).toBeNull();
    expect(run.goal).toMatch(/open complaint or a serious concern/);
  });

  it("leaves customers with an open serious concern out of the win-back group", async () => {
    const { s } = await operate();
    const customerId = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Fay Lin", kind: "home", email: "fay@example.com" });
    const propertyId = await s.as.mutation(api.properties.create, { companyId: s.companyId, customerId, kind: "home", address: { line1: "9 Oak St", city: "Austin", region: "TX", postalCode: "78701" } });
    await s.t.run(async (ctx) => {
      await ctx.db.insert("jobs", { companyId: s.companyId, customerId, propertyId, serviceType: "standard", scope: "Standard clean", requiredSkills: [], startsAt: NOW - 120 * DAY, endsAt: NOW - 120 * DAY + 3 * 60 * 60 * 1000, status: "completed", createdAt: NOW - 130 * DAY } as never);
      await ctx.db.insert("retentionCases", { companyId: s.companyId, kind: "recovery", key: `recovery:${customerId}`, status: "needs_attention", customerId, segment: "residential_one_time", title: "Damage report", happened: "A vase was broken.", doing: "Organising evidence.", origin: "feedback", areas: [], serious: { reason: "Damage", at: NOW - 100 * DAY }, dueAt: NOW, revision: 1, createdAt: NOW - 100 * DAY, updatedAt: NOW - 100 * DAY });
    });
    const preview = await s.as.query(api.objectives.preview, { companyId: s.companyId, request: { kind: "retention.recovered_bookings", amountCents: 30_000, deadline: { kind: "days", days: 30 } } });
    expect(preview).toMatchObject({ ok: true, card: { facts: [{ value: 0 }, { value: 1 }], canStart: false } });
  });
});
