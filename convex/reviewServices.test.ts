/** @vitest-environment edge-runtime */
/**
 * Platform review (P3-034 to P3-039): the services catalog. Archiving names what it stops and is never undone by an
 * update, plans on an archived service tell a person, an ended property price stops pricing a plan, each service
 * keeps its own checklist, and page addresses avoid reserved ones. Each test failed before its repair.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, runSteps, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { RESERVED } from "./lib/booking/settings";
import { blankSpec, defaultModifiers, type Spec } from "./lib/services/spec";
import { choosePayLater, PAY_LATER } from "../tests/payLater";

const notice = { required: false, note: "" };
const DAY = 24 * 60 * 60 * 1000;
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const address = (line1: string, postalCode = "78701") => ({ line1, city: "Austin", region: "TX", postalCode });

/** $120 for 1 bed 1 bath, +$20 a bedroom; 10% off every 7 days; the first clean is 25% more. */
function homeSpec(patch: Partial<Spec> = {}): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "A full clean.",
    included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }],
    pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
    modifiers: { ...defaultModifiers(), recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 10 } }] }, firstClean: { enabled: true, price: { kind: "percent", value: 25 }, timePercent: 50 } },
    ...patch,
  };
}

async function setup() {
  const t = start();
  const owner = await company(t, "owner-a", "Alpha Cleaning");
  return { t, ...owner };
}
type As = Awaited<ReturnType<typeof setup>>["as"];

async function publishNew(as: As, companyId: Id<"companies">, spec: Spec) {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch it.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  return serviceId;
}

/** Opens a draft of the live version with `spec` in it and submits it. Answers with the change. */
async function submitUpdate(as: As, companyId: Id<"companies">, serviceId: Id<"services">, spec: Spec, effectiveAt?: number) {
  const { revision } = await as.mutation(api.services.editLive, { companyId, serviceId });
  const saved = await as.mutation(api.services.saveDraft, { companyId, serviceId, expectedRevision: revision, spec, step: "review" });
  if (!saved.ok) throw new Error("conflict");
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: saved.revision, reason: "New prices.", customerNotice: notice, contractReview: notice, ...(effectiveAt !== undefined ? { effectiveAt } : {}) });
  return changeId;
}

async function approve(as: As, companyId: Id<"companies">, changeId: Id<"serviceChanges">) {
  const change = await as.query(api.services.change, { companyId, changeId });
  return as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
}

async function archive(as: As, companyId: Id<"companies">, serviceId: Id<"services">) {
  const { changeId } = await as.mutation(api.services.requestArchive, { companyId, serviceId, reason: "No longer offered." });
  await approve(as, companyId, changeId);
  return changeId;
}

async function client(as: As, companyId: Id<"companies">) {
  const result = await as.mutation(api.clients.create, { companyId, type: "person", name: "Dana Whitfield", kind: "home", contact: { name: "Dana Whitfield", phone: "512-555-0100" }, property: { address: address("12 Elm St"), kind: "home" }, addAnyway: true });
  if (!result.created) throw new Error("not created");
  const profile = await as.query(api.clients.profile, { companyId, customerId: result.customerId });
  return { customerId: result.customerId, propertyId: profile.properties[0].id as Id<"properties"> };
}

async function weeklyPlan(as: As, companyId: Id<"companies">, serviceId: Id<"services">, where: { customerId: Id<"customers">; propertyId: Id<"properties"> }) {
  return as.mutation(api.servicePlans.create, { companyId, ...where, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1 }, start: true });
}

const planJobs = async (t: T, planId: Id<"servicePlans">) => (await t.run(async (ctx) => ctx.db.query("jobs").collect())).filter((j) => j.planId === planId).sort((a, b) => a.startsAt - b.startsAt);

async function bookAllPlans(t: T) {
  await t.mutation(internal.servicePlans.bookAll, {});
  await runSteps(t, { "servicePlans:bookAll": internal.servicePlans.bookAll, "servicePlans:bookCompany": internal.servicePlans.bookCompany });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("archiving a service", () => {
  it("does not bring an archived service back to life when an update scheduled before the archive reaches its start date", async () => {
    const { t, as, companyId } = await setup();
    const serviceId = await publishNew(as, companyId, homeSpec());
    // The Owner schedules a price change for later in the month...
    const changeId = await submitUpdate(as, companyId, serviceId, homeSpec({ summary: "A full clean, new prices." }), NOW + 10 * DAY);
    expect(await approve(as, companyId, changeId)).toEqual({ state: "scheduled" });
    // ...then stops offering the service altogether.
    await archive(as, companyId, serviceId);
    expect((await as.query(api.services.service, { companyId, serviceId })).service.status).toBe("archived");
    // At the start date the scheduler publishes the old update on its own, with nobody restoring the service.
    vi.setSystemTime(NOW + 11 * DAY);
    await settle(t);
    expect((await as.query(api.services.service, { companyId, serviceId })).service.status).toBe("archived");
  });

  it("does not restore an archived service through an ordinary price update, bypassing the restore review", async () => {
    const { as, companyId } = await setup();
    const serviceId = await publishNew(as, companyId, homeSpec());
    // A Manager's price update waits in review while the Owner archives the service.
    const changeId = await submitUpdate(as, companyId, serviceId, homeSpec({ summary: "A full clean, new prices." }));
    await archive(as, companyId, serviceId);
    const pending = await as.query(api.services.change, { companyId, changeId });
    // Either the update was closed by the archive, or approving it must not quietly un-archive the service.
    if (pending.state === "in_review") await approve(as, companyId, changeId);
    expect((await as.query(api.services.service, { companyId, serviceId })).service.status).toBe("archived");
  });

  it("warns, in the archive review, about running recurring plans that use the service", async () => {
    const { as, companyId } = await setup();
    const serviceId = await publishNew(as, companyId, homeSpec());
    const where = await client(as, companyId);
    await weeklyPlan(as, companyId, serviceId, where);
    const { changeId } = await as.mutation(api.services.requestArchive, { companyId, serviceId, reason: "No longer offered." });
    const review = await as.query(api.services.change, { companyId, changeId });
    expect(review.impact.join(" ")).toMatch(/plan/i);
  });

  it("warns, in the archive review, about the live booking form that offers the service", async () => {
    const { t, as, companyId } = await setup();
    await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    const serviceId = await publishNew(as, companyId, homeSpec());
    const rules = await as.query(api.bookingExperiences.rules, { companyId });
    await as.mutation(api.bookingExperiences.saveRules, { companyId, expectedRevision: rules.revision, handle: "alpha-clean", profile: { displayName: "Alpha Cleaning", brandColor: "#1f6feb", accentColor: "#8e5bff" }, scheduling: { mode: "capacity", noticeHours: 12, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [PAY_LATER], agreements: [] });
    const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Spring special" });
    await choosePayLater(t, experienceId);
    const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
    await as.mutation(api.bookingExperiences.publish, { companyId, experienceId, expectedRevision: got.experience.draftRevision });
    // Publishing a change to the service names the live form; archiving it (which empties that form) should too.
    const { changeId } = await as.mutation(api.services.requestArchive, { companyId, serviceId, reason: "No longer offered." });
    const review = await as.query(api.services.change, { companyId, changeId });
    expect(review.impact.join(" ")).toContain("Spring special");
  });

  it("tells a person when a running plan stops booking visits because its service was archived", async () => {
    const { t, as, companyId } = await setup();
    const serviceId = await publishNew(as, companyId, homeSpec());
    const where = await client(as, companyId);
    const { planId } = await weeklyPlan(as, companyId, serviceId, where);
    const bookedBefore = (await planJobs(t, planId)).length;
    expect(bookedBefore).toBe(4);
    await archive(as, companyId, serviceId);
    // Three weeks on, the daily booking run reaches past what was booked.
    vi.setSystemTime(NOW + 21 * DAY);
    await bookAllPlans(t);
    // No new visit is booked for the customer's recurring service...
    expect((await planJobs(t, planId)).length).toBe(bookedBefore);
    // ...so someone must be told. Today the plan just goes quiet.
    const tasks = await as.query(api.tasks.list, { companyId, status: "open" });
    expect(tasks.filter((task) => task.about?.table === "customers" && task.about.id === where.customerId).length).toBeGreaterThan(0);
  });
});

describe("a property's own price and recurring plans", () => {
  it("stops pricing a plan's new visits with a property price the Owner ended early", async () => {
    const { t, as, companyId } = await setup();
    const serviceId = await publishNew(as, companyId, homeSpec());
    const where = await client(as, companyId);
    const { changeId } = await as.mutation(api.propertyPrices.propose, { companyId, serviceId, propertyId: where.propertyId, baseCents: 18500, laborMinutes: null, until: null, reason: "Walkthrough: large open-plan home." });
    await approve(as, companyId, changeId);
    const { planId } = await weeklyPlan(as, companyId, serviceId, where);
    const withOwnPrice = (await planJobs(t, planId)).at(-1)!.priceCents;
    // The Owner ends the property's own price now: "its next visits pay the service's price".
    const [price] = (await as.query(api.propertyPrices.forService, { companyId, serviceId })).active;
    await as.mutation(api.propertyPrices.end, { companyId, priceId: price.id, reason: "The walkthrough terms no longer apply." });
    const catalog = await as.query(api.servicePlans.preview, { companyId, propertyId: where.propertyId, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: "2027-03-30", quoteInput: { bedrooms: 2, bathrooms: 1 } });
    expect(catalog.propertyPrice).toBeNull();
    expect(catalog.perVisitCents).not.toBe(withOwnPrice);
    // Two weeks later the plan books its next visits, after the end.
    vi.setSystemTime(NOW + 14 * DAY);
    await bookAllPlans(t);
    const later = (await planJobs(t, planId)).filter((job) => (job.planDate ?? "") >= "2027-03-30");
    expect(later.length).toBeGreaterThan(0);
    expect(later.map((job) => job.priceCents)).toEqual(later.map(() => catalog.perVisitCents));
  });
});

describe("publishing one service leaves the others alone", () => {
  it("does not replace another live service's checklist when a second service with the same name is published", async () => {
    const { t, as, companyId } = await setup();
    const home = await publishNew(as, companyId, homeSpec({ name: "Deep clean", included: [{ id: "oven", label: "Clean inside the oven", section: "Kitchen", requiresPhoto: true }] }));
    // A different service, for rentals, that happens to share the name.
    await publishNew(as, companyId, { ...homeSpec({ name: "Deep clean", category: "short_term_rental", included: [{ id: "beds", label: "Strip and make the beds", section: "Bedrooms", requiresPhoto: false }] }), modifiers: defaultModifiers() });
    const key = (await as.query(api.services.service, { companyId, serviceId: home })).service.key;
    const where = await client(as, companyId);
    const jobId = await as.mutation(api.jobs.create, { companyId, ...where, serviceId: key, quoteInput: { bedrooms: 2, bathrooms: 1 }, startsAt: NOW + 2 * DAY, endsAt: NOW + 2 * DAY + 3 * 60 * 60 * 1000 });
    const items = (await t.run(async (ctx) => ctx.db.query("checklistItems").collect())).filter((row) => row.jobId === jobId).map((row) => row.label);
    // The home deep clean's crew gets the home deep clean's checklist.
    expect(items).toEqual(["Clean inside the oven"]);
  });
});

describe("booking page addresses", () => {
  it("never gives a new page an address the public site reserves for other pages", async () => {
    const { t, as, companyId } = await setup();
    await t.run(async (ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    for (const name of ["Texts", "Legal"]) {
      const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name });
      await choosePayLater(t, experienceId);
      const { experience } = await as.query(api.bookingExperiences.get, { companyId, experienceId });
      expect(RESERVED.has(experience.slug) ? experience.slug : null).toBeNull();
    }
  });
});
