/**
 * @vitest-environment edge-runtime
 *
 * The owner's Performance dashboard, end to end through Convex: the reference fixture (November 1–30, 2026 against
 * October 2–31, the clock frozen at 8:05 AM on December 18, 2026 in New York), access, tenancy, volumes above the old
 * read limits and an open cohort. Every record is written straight into the test database: nothing is sent, charged
 * or scheduled, and no real customer is involved.
 *
 * With PERFORMANCE_SCREENS_OUT set, the reference answers are written to that file for the visual harness and the
 * component tests (tests/fixtures/performanceScreens.json), so the screens are drawn from the real queries.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start, type T } from "../tests/harness";
import { homeSpec, publish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { startOfLocalDate } from "./lib/finance/settings";

const TZ = "America/New_York";
/** Friday, December 18, 2026, 8:05 AM in New York (UTC−5). */
const NOW = Date.UTC(2026, 11, 18, 13, 5);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type As = Awaited<ReturnType<typeof company>>["as"];
type CompanyId = Id<"companies">;

const at = (day: string, minute = 10 * 60) => startOfLocalDate(day, TZ) + minute * MINUTE;
const dayOf = (month: number, n: number) => `2026-${String(month).padStart(2, "0")}-${String(n).padStart(2, "0")}`;
const reference = { asOf: NOW, preset: "custom" as const, from: "2026-11-01", to: "2026-11-30", comparison: "previous_period" as const, filters: {} };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

async function newYorkCompany(t: T, subject: string, name: string) {
  const made = await company(t, subject, name);
  await t.run(async (ctx) => ctx.db.patch(made.companyId, { timezone: TZ }));
  const ownerMemberId = await t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === made.companyId)!._id);
  return { ...made, ownerMemberId };
}

async function place(t: T, companyId: CompanyId, name: string, kind: "home" | "commercial" = "home", postalCode = "10001") {
  return t.run(async (ctx) => {
    const customerId = await ctx.db.insert("customers", { companyId, name, kind, status: "active", createdAt: 0 } as never);
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, kind, address: { line1: "1 Main St", city: "New York", region: "NY", postalCode }, status: "active", createdAt: 0 } as never);
    return { customerId: customerId as Id<"customers">, propertyId: propertyId as Id<"properties"> };
  });
}

type Where = Awaited<ReturnType<typeof place>>;

/** Completed (or other) visits on the given days, one per entry. */
async function visits(t: T, companyId: CompanyId, where: Where, rows: { day: string; cents?: number; service: string; status?: "completed" | "scheduled" | "cancelled"; recoveryCase?: Id<"retentionCases"> }[]) {
  await t.run(async (ctx) => {
    for (const row of rows) {
      const startsAt = at(row.day);
      await ctx.db.insert("jobs", {
        companyId,
        ...where,
        serviceType: row.service,
        scope: row.service,
        requiredSkills: [],
        startsAt,
        endsAt: startsAt + 2 * HOUR,
        status: row.status ?? "completed",
        createdAt: startsAt - 7 * DAY,
        ...(row.cents !== undefined ? { priceCents: row.cents } : {}),
        ...(row.recoveryCase ? { recovery: { caseId: row.recoveryCase } } : {}),
      });
    }
  });
}

/** The records a booking points at: a draft, the service's published version and a price for it. */
async function bookingParts(t: T, as: As, companyId: CompanyId) {
  const key = await publish(as, companyId, homeSpec());
  return t.run(async (ctx) => {
    const version = (await ctx.db.query("serviceVersions").collect()).find((row) => row.companyId === companyId)!;
    const draftId = await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "one_time", body: {}, revision: 0, status: "confirmed", createdAt: 0, updatedAt: 0 });
    const serviceQuoteId = await ctx.db.insert("serviceQuotes", { companyId, serviceId: version.serviceId, versionId: version._id, version: version.version, engineVersion: 1, input: "{}", inputHash: "fixture", outcome: "firm", totalCents: 21000, per: "visit", lines: [], purpose: "sales", createdBy: { kind: "system" }, createdAt: 0 } as never);
    return { key, versionId: version._id, draftId, serviceQuoteId: serviceQuoteId as Id<"serviceQuotes"> };
  });
}

type Parts = Awaited<ReturnType<typeof bookingParts>>;

type InquirySeed = {
  createdAt: number;
  source?: "form" | "sms" | "google_lead" | null;
  stage?: "new" | "qualifying" | "quoting" | "won" | "lost";
  lostReason?: "spam" | "duplicate" | "price";
  dedupeKey?: string;
  externalId?: string;
  confirmedAt?: number;
  cancelled?: boolean;
  acceptedAt?: number;
  nextActionAt?: number;
  estimateCents?: number;
};

async function inquiries(t: T, companyId: CompanyId, where: Where, parts: Parts, seeds: InquirySeed[]) {
  await t.run(async (ctx) => {
    let n = 0;
    for (const seed of seeds) {
      n += 1;
      let bookingId: Id<"bookings"> | undefined;
      if (seed.confirmedAt !== undefined) {
        bookingId = await ctx.db.insert("bookings", {
          companyId,
          draftId: parts.draftId,
          customerId: where.customerId,
          propertyId: where.propertyId,
          kind: "one_time",
          status: seed.cancelled ? "cancelled" : "confirmed",
          idempotencyKey: `fixture:${seed.createdAt}:${n}`,
          serviceKey: parts.key,
          versionId: parts.versionId,
          quoteInput: {},
          serviceQuoteId: parts.serviceQuoteId,
          priceCents: 21000,
          slot: { startsAt: seed.confirmedAt + 3 * DAY, endsAt: seed.confirmedAt + 3 * DAY + 2 * HOUR, arrivalWindowMinutes: 60, crew: 1, proposed: false },
          requirements: { payment: { policy: "after_service", dueNowCents: 0, state: "not_required" }, agreement: { state: "not_required" }, schedule: { state: "confirmed" } },
          handoff: { state: "done", attempts: 1 },
          confirmedBy: "system",
          confirmedAt: seed.confirmedAt,
          createdAt: seed.createdAt,
          updatedAt: seed.confirmedAt,
        });
      }
      const stage = seed.stage ?? (bookingId ? "won" : "new");
      await ctx.db.insert("salesOpportunities", {
        companyId,
        title: "Home cleaning inquiry",
        segment: "residential",
        customerId: where.customerId,
        stage,
        followUps: "on",
        createdAt: seed.createdAt,
        updatedAt: seed.confirmedAt ?? seed.createdAt,
        ...(seed.source === null ? {} : { intake: { kind: seed.source ?? "form", ...(seed.externalId ? { externalId: seed.externalId } : {}) }, receivedAt: seed.createdAt }),
        ...(seed.lostReason ? { lostReason: seed.lostReason } : {}),
        ...(seed.dedupeKey ? { dedupeKey: seed.dedupeKey } : {}),
        ...(bookingId ? { bookingId } : {}),
        ...(seed.acceptedAt ? { acceptedAt: seed.acceptedAt } : {}),
        ...(seed.nextActionAt ? { nextActionAt: seed.nextActionAt } : {}),
        ...(seed.estimateCents ? { estimateCents: seed.estimateCents } : {}),
      } as never);
    }
  });
}

async function recoveryCase(t: T, companyId: CompanyId, where: Where, fields: { status: "closed" | "needs_attention"; createdAt: number }) {
  return t.run(async (ctx) =>
    ctx.db.insert("retentionCases", {
      companyId,
      kind: "recovery",
      key: `fixture:${Math.random()}`,
      status: fields.status,
      customerId: where.customerId,
      segment: "residential_recurring",
      title: "Missed bathroom",
      happened: "The guest bath was missed.",
      doing: "A return visit.",
      origin: "staff",
      areas: [],
      dueAt: fields.createdAt + DAY,
      revision: 1,
      createdAt: fields.createdAt,
      updatedAt: fields.createdAt,
      ...(fields.status === "closed" ? { closedAt: fields.createdAt + DAY } : {}),
    }),
  );
}

/** One recurring plan per client, from the Sales plan system. */
async function plans(t: T, companyId: CompanyId, seeds: { startDate: string; status: "active" | "paused" | "ended"; endDate?: string; pauseFrom?: string }[]) {
  for (const [i, seed] of seeds.entries()) {
    const where = await place(t, companyId, `Recurring client ${i + 1}`);
    await t.run(async (ctx) =>
      ctx.db.insert("recurringPlans", {
        companyId,
        ...where,
        status: seed.status,
        currentVersion: 1,
        timezone: TZ,
        horizonDays: 28,
        startDate: seed.startDate,
        ...(seed.endDate ? { endDate: seed.endDate, endedReason: "Moved away" } : {}),
        ...(seed.pauseFrom ? { pause: { from: seed.pauseFrom, reason: "Travelling" } } : {}),
        billing: "per_visit",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
  }
}

async function cash(t: T, companyId: CompanyId, where: Where, ownerMemberId: Id<"members">) {
  await t.run(async (ctx) => {
    const totals = { subtotalCents: 120000, discountCents: 0, taxCents: 0, totalCents: 120000, paidCents: 100000, refundedCents: 8000, creditedCents: 5000, balanceCents: 23000, processingCents: 20000 };
    const invoiceId = await ctx.db.insert("invoices", { companyId, customerId: where.customerId, number: "N-1", status: "open", lines: [], taxRateBps: 0, totals, revision: 0, issuedAt: at("2026-11-02"), dueAt: at("2026-11-16"), createdAt: at("2026-11-02"), updatedAt: at("2026-11-20") } as never);
    const paid = await ctx.db.insert("payments", { companyId, invoiceId, customerId: where.customerId, amountCents: 100000, method: "check", source: "manual", status: "succeeded", clientKey: "pay-1", refundedCents: 8000, manual: { receivedOn: "2026-11-10", recordedBy: ownerMemberId }, succeededAt: at("2026-11-10"), createdAt: at("2026-11-10"), updatedAt: at("2026-11-10") });
    await ctx.db.insert("refunds", { companyId, paymentId: paid, invoiceId, customerId: where.customerId, amountCents: 8000, reason: "Missed a room", status: "recorded", alsoCredit: false, tries: 0, requestedBy: ownerMemberId, clientKey: "refund-1", createdAt: at("2026-11-15"), updatedAt: at("2026-11-15"), settledAt: at("2026-11-15") });
    // A credit lowers what the customer owes; no money moved, so cash is unchanged.
    await ctx.db.insert("invoiceCredits", { companyId, invoiceId, customerId: where.customerId, amountCents: 5000, reason: "Goodwill", by: ownerMemberId, at: at("2026-11-16") });
    // Still processing: not cash until it settles.
    await ctx.db.insert("payments", { companyId, invoiceId, customerId: where.customerId, amountCents: 20000, method: "card", source: "stripe", status: "processing", clientKey: "pay-2", refundedCents: 0, createdAt: at("2026-11-28"), updatedAt: at("2026-11-28") });
  });
}

/** The reference company: every figure in the fixture table. */
async function referenceCompany(t: T, subject = "owner-a", name = "Alpha Cleaning") {
  const made = await newYorkCompany(t, subject, name);
  const { as, companyId, ownerMemberId } = made;
  const home = await place(t, companyId, "Dana Whitfield");
  const office = await place(t, companyId, "Hudson Offices", "commercial", "10002");

  // November: 184 priced visits, $38,640. Standard 108 × $210, Deep 36 × $230, Move-out 24 × $190, Office 16 × $195.
  const nov: Parameters<typeof visits>[3] = [];
  const mix: [string, number, number][] = [
    ["Standard clean", 108, 21000],
    ["Deep clean", 36, 23000],
    ["Move-out clean", 24, 19000],
  ];
  let i = 0;
  for (const [service, count, cents] of mix) for (let k = 0; k < count; k += 1, i += 1) nov.push({ day: dayOf(11, (i % 30) + 1), cents, service });
  await visits(t, companyId, home, nov);
  await visits(t, companyId, office, Array.from({ length: 16 }, (_, k) => ({ day: dayOf(11, k + 1), cents: 19500, service: "Office clean" })));
  // Left out of revenue, and said so: a visit with no price and a $100 correction visit (the crew's pay basis).
  const closed = await recoveryCase(t, companyId, home, { status: "closed", createdAt: at("2026-11-10") });
  await visits(t, companyId, home, [
    { day: "2026-11-12", service: "Standard clean" },
    { day: "2026-11-13", cents: 10000, service: "Standard clean", recoveryCase: closed },
  ]);
  // October 2–31: 150 × $230 = $34,500. October 1 sits outside the comparison window.
  await visits(t, companyId, home, Array.from({ length: 150 }, (_, k) => ({ day: dayOf(10, (k % 30) + 2), cents: 23000, service: "Deep clean" })));
  await visits(t, companyId, home, [{ day: "2026-10-01", cents: 99900, service: "Deep clean" }]);

  // Inquiries. November: 125 eligible, 40 booked (2 later cancelled), plus inflaters that must not count.
  const parts = await bookingParts(t, as, companyId);
  const novSeeds: InquirySeed[] = [];
  for (let k = 0; k < 125; k += 1) {
    const createdAt = at(dayOf(11, (k % 30) + 1), 9 * 60 + k);
    if (k < 40) novSeeds.push({ createdAt, confirmedAt: createdAt + 2 * DAY, cancelled: k < 2, dedupeKey: `form:${k}`, externalId: `ext-${k}` });
    // An accepted quote without a confirmed booking is never a conversion.
    else if (k === 40) novSeeds.push({ createdAt, stage: "won", acceptedAt: createdAt + DAY, dedupeKey: `form:${k}`, externalId: `ext-${k}` });
    else novSeeds.push({ createdAt, stage: k % 3 ? "lost" : "qualifying", ...(k % 3 ? { lostReason: "price" as const } : {}), dedupeKey: `form:${k}`, externalId: `ext-${k}` });
  }
  novSeeds.push(
    { createdAt: at("2026-11-05"), source: null, confirmedAt: at("2026-11-06") }, // entered by hand
    { createdAt: at("2026-11-06"), source: null },
    { createdAt: at("2026-11-07"), stage: "lost", lostReason: "spam" },
    { createdAt: at("2026-11-08"), stage: "lost", lostReason: "spam" },
    { createdAt: at("2026-11-09", 23 * 60), dedupeKey: "form:3", confirmedAt: at("2026-11-10") }, // a repeat of one already counted
  );
  await inquiries(t, companyId, home, parts, novSeeds);
  // October: 100 eligible, 28 booked by the matched cutoff. One more books long after it: outside the matched window.
  const octSeeds: InquirySeed[] = [];
  for (let k = 0; k < 100; k += 1) {
    const createdAt = at(dayOf(10, (k % 30) + 2), 9 * 60 + k);
    if (k < 28) octSeeds.push({ createdAt, confirmedAt: createdAt + DAY });
    else if (k === 28) octSeeds.push({ createdAt, confirmedAt: at("2026-11-25") });
    else octSeeds.push({ createdAt, stage: "lost", lostReason: "price" });
  }
  await inquiries(t, companyId, home, parts, octSeeds);

  // Retention: 100 clients active on November 1 (96 since September, 4 since mid-October); 94 still active on
  // November 30, 4 paused, 2 ended; 12 new in November. October's cohort: 100, of whom 4 ended in October.
  await plans(t, companyId, [
    ...Array.from({ length: 90 }, () => ({ startDate: "2026-09-01", status: "active" as const })),
    ...Array.from({ length: 4 }, () => ({ startDate: "2026-10-15", status: "active" as const })),
    ...Array.from({ length: 4 }, () => ({ startDate: "2026-09-01", status: "paused" as const, pauseFrom: "2026-11-10" })),
    ...Array.from({ length: 2 }, () => ({ startDate: "2026-09-01", status: "ended" as const, endDate: "2026-11-15" })),
    ...Array.from({ length: 4 }, () => ({ startDate: "2026-09-01", status: "ended" as const, endDate: "2026-10-20" })),
    ...Array.from({ length: 12 }, () => ({ startDate: "2026-11-05", status: "active" as const })),
  ]);

  // Cash: $1,000 received, $80 refunded, a $50 credit and $200 still processing.
  await cash(t, companyId, home, ownerMemberId);

  // Current exceptions: a recovery case open three days, and two quotes whose follow-up is due.
  await recoveryCase(t, companyId, home, { status: "needs_attention", createdAt: NOW - 3 * DAY });
  await inquiries(t, companyId, home, parts, [
    { createdAt: at("2026-12-10"), stage: "quoting", nextActionAt: NOW - HOUR, estimateCents: 24000, dedupeKey: "dec:1" },
    { createdAt: at("2026-12-11"), stage: "quoting", nextActionAt: NOW - 2 * HOUR, estimateCents: 18000, dedupeKey: "dec:2" },
  ]);
  return { ...made, home, office };
}

describe("Performance: the reference fixture", () => {
  it("reproduces every figure in the fixture table, with its numerator and denominator", async () => {
    const t = start();
    const { as, companyId, home } = await referenceCompany(t);
    const args = { companyId, ...reference };

    const revenue = await as.query(api.performance.revenue, args);
    expect(revenue.period).toMatchObject({ fromDay: "2026-11-01", lastDay: "2026-11-30", days: 30, label: "Nov 1 – Nov 30, 2026" });
    expect(revenue.previous).toMatchObject({ fromDay: "2026-10-02", lastDay: "2026-10-31", days: 30 });
    const r = revenue.metrics.completed_revenue;
    expect(r).toMatchObject({ state: "measured", value: 3_864_000, previous: { value: 3_450_000 }, change: { kind: "relative", absolute: 414_000, tone: "good" } });
    expect((r.change as { value: number }).value).toBeCloseTo(12, 10);
    expect(r.extras).toMatchObject({ pricedVisits: 184, completedVisits: 186, unpricedVisits: 1, correctionVisits: 1 });
    expect(r.note).toBe("1 completed visit without a price is left out; 1 correction visit ($100 pay basis) is not revenue.");
    expect(revenue.metrics.average_visit_value).toMatchObject({ value: 21_000, numerator: 3_864_000, denominator: 184 });
    // The mix, largest first, summing to the total.
    expect(revenue.breakdown!.service.map((b) => [b.label, b.cents, b.count])).toEqual([
      ["Standard clean", 2_268_000, 108],
      ["Deep clean", 828_000, 36],
      ["Move-out clean", 456_000, 24],
      ["Office clean", 312_000, 16],
    ]);
    expect(revenue.breakdown!.service.reduce((sum, b) => sum + b.cents, 0)).toBe(3_864_000);
    expect(revenue.series!.current).toHaveLength(30);
    expect(revenue.series!.current.reduce((sum, d) => sum + d.cents, 0)).toBe(3_864_000);
    // R = N × A: the change explained by volume and by average value, adding up to the change.
    const explain = revenue.explain as { available: true; volumeCents: number; valueCents: number };
    expect(explain.available).toBe(true);
    expect(explain.volumeCents + explain.valueCents).toBe(414_000);

    const sales = await as.query(api.performance.sales, args);
    const c = sales.metrics.inquiry_conversion;
    expect(c).toMatchObject({ state: "measured", unit: "rate", numerator: 40, denominator: 125, previous: { numerator: 28, denominator: 100 }, change: { kind: "pp", tone: "good" } });
    expect((c.change as { value: number }).value).toBeCloseTo(4, 10);
    expect(c.extras).toMatchObject({ eligible: 125, booked: 40, stillBooked: 38, cancelled: 2, manual: 2, spam: 2, duplicate: 1 });
    expect(c.soFar).toBeUndefined();

    const retention = await as.query(api.performance.retention, args);
    const k = retention.metrics.client_retention;
    expect(k).toMatchObject({ state: "measured", numerator: 94, denominator: 100, previous: { numerator: 96, denominator: 100 }, change: { kind: "pp", tone: "bad" } });
    expect((k.change as { value: number }).value).toBeCloseTo(-2, 10);
    expect(k.extras).toMatchObject({ cohort: 100, retained: 94, paused: 4, ended: 2, newClients: 12, activeAtEnd: 106 });
    expect(retention.metrics.cancellation_churn).toMatchObject({ numerator: 2, denominator: 100 });
    expect(retention.metrics.open_recovery_cases).toMatchObject({ value: 1, extras: { aged: 1 } });

    const money = await as.query(api.performance.cash, args);
    expect(money.metrics.net_collections).toMatchObject({ state: "measured", value: 92_000, extras: { grossCents: 100_000, refundCents: 8_000 } });
    // Nothing came in during October, so the change is absolute, never a percentage of zero.
    expect(money.metrics.net_collections.change).toMatchObject({ kind: "absolute", absolute: 92_000 });
    expect(money.metrics.net_collections.note).toBe("1 payment still processing ($200) is not counted until settled.");

    const records = await as.query(api.performance.records, { ...args, metric: "inquiry_conversion", set: "included", offset: 0, limit: 25 });
    expect(records.counts).toEqual({ booked: 40, eligible: 125, excluded: 5 });
    expect(records.total).toBe(40);
    expect(records.rows).toHaveLength(25);
    const all = await as.query(api.performance.records, { ...args, metric: "inquiry_conversion", set: "all", offset: 0, limit: 200 });
    expect(all.total).toBe(125);
    const excluded = await as.query(api.performance.records, { ...args, metric: "completed_revenue", set: "excluded", offset: 0, limit: 10 });
    expect(excluded.rows.map((row) => row.reason).sort()).toEqual(["Completed without a price", "Correction visit: its price is the crew's pay basis, not revenue"]);

    // Trace one record to the rendered value: the Office clean bucket's 16 visits are exactly its rows.
    const office = await as.query(api.performance.records, { ...args, metric: "completed_revenue", set: "included", segment: { by: "service", key: "Office clean" }, offset: 0, limit: 50 });
    expect(office.total).toBe(16);
    expect(office.rows.reduce((sum, row) => sum + (row.amountCents ?? 0), 0)).toBe(312_000);
    expect(office.rows[0].title).toMatch(/^Hudson Offices · Office clean$/);

    const attention = await as.query(api.performance.attention, { companyId, asOf: NOW });
    expect(attention.items.length).toBeLessThanOrEqual(3);
    expect(attention.items.map((item) => item.key)).toEqual(["retention_aged", "sales_follow_up"]);
    expect(attention.items[1]).toMatchObject({ count: 2, amountCents: 42_000, window: "Due by Fri, Dec 18" });

    const capacity = await as.query(api.performance.capacity, { companyId, asOf: NOW });
    expect(capacity).toMatchObject({ label: "Next 7 days", metric: { state: "not_set_up", value: null } });

    if (process.env.PERFORMANCE_SCREENS_OUT) {
      // For the screens only, after the reference assertions: three ready cleaners who work weekdays 8 AM to 5 PM and
      // the next week's visits, some assigned and some still open, so capacity is measured by the real query too.
      const crew = await t.run(async (ctx) => {
        const ids: Id<"cleaners">[] = [];
        for (const [index, name] of ["Ana Ruiz", "Ben Cole", "Cara Diaz"].entries()) {
          const id = await ctx.db.insert("cleaners", { companyId, name, engagement: "contractor", status: "ready", skills: [], serviceAreas: ["10001"], createdAt: 0, statusChangedAt: 0 } as never);
          for (const weekday of index === 2 ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5]) await ctx.db.insert("availabilityWindows", { companyId, cleanerId: id, weekday, startMinute: 480, endMinute: 1020 });
          ids.push(id as Id<"cleaners">);
        }
        return ids;
      });
      const ahead = ["2026-12-18", "2026-12-18", "2026-12-18", "2026-12-21", "2026-12-21", "2026-12-21", "2026-12-21", "2026-12-22", "2026-12-22", "2026-12-23", "2026-12-23", "2026-12-23", "2026-12-23", "2026-12-23", "2026-12-24", "2026-12-24"];
      await visits(t, companyId, home, ahead.map((day) => ({ day, cents: 21_000, service: "Standard clean", status: "scheduled" as const })));
      await t.run(async (ctx) => {
        const jobs = (await ctx.db.query("jobs").withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gte("startsAt", NOW)).collect()).sort((a, b) => a.startsAt - b.startsAt);
        // Every visit but the last of each day is assigned; the rest are still open.
        for (const [index, job] of jobs.entries()) {
          const lastOfDay = jobs[index + 1] === undefined || new Date(jobs[index + 1]!.startsAt).getUTCDate() !== new Date(job.startsAt).getUTCDate();
          if (lastOfDay) continue;
          await ctx.db.insert("assignments", { companyId, jobId: job._id, cleanerId: crew[index % crew.length]!, status: "accepted", scope: job.scope, payCents: 9_000, offeredAt: NOW - DAY, respondBy: NOW, respondedAt: NOW - DAY + HOUR, jobStartsAt: job.startsAt } as never);
        }
      });
      const measuredCapacity = await as.query(api.performance.capacity, { companyId, asOf: NOW });
      const measuredAttention = await as.query(api.performance.attention, { companyId, asOf: NOW });
      const view = await as.query(api.performance.view, { companyId });
      const goals = await as.query(api.performance.goals, { companyId });
      const definitions = await as.query(api.performance.definitions, { companyId });
      const week = await as.query(api.overview.week, { companyId, asOf: NOW });
      const [team, marketing, quality, agents] = await Promise.all([as.query(api.performance.team, args), as.query(api.performance.marketing, args), as.query(api.performance.quality, args), as.query(api.performance.agents, args)]);
      // A manager's answers for the same company: Finance figures restricted, no Owner-only goals editing.
      const manager = await addMember(t, as, companyId, "manager-a", "manager");
      const [mRevenue, mCash, mGoals, mView, mMarketing, mAgents] = await Promise.all([manager.query(api.performance.revenue, args), manager.query(api.performance.cash, args), manager.query(api.performance.goals, { companyId }), manager.query(api.performance.view, { companyId }), manager.query(api.performance.marketing, args), manager.query(api.performance.agents, args)]);
      writeFileSync(
        process.env.PERFORMANCE_SCREENS_OUT,
        JSON.stringify({ asOf: NOW, timezone: TZ, revenue, sales, retention, cash: money, capacity: measuredCapacity, capacityNotSetUp: capacity, attention: measuredAttention, view, goals, definitions, week, team, marketing, quality, agents, records: { inquiry_conversion: records, completed_revenue_excluded: excluded }, manager: { revenue: mRevenue, cash: mCash, goals: mGoals, view: mView, marketing: mMarketing, agents: mAgents } }, null, 1),
      );
    }
  }, 120_000);

  it("withholds the conversion change while the cohort is still converting", async () => {
    const t = start();
    const { as, companyId } = await newYorkCompany(t, "owner-a", "Alpha Cleaning");
    const home = await place(t, companyId, "Dana Whitfield");
    const parts = await bookingParts(t, as, companyId);
    await inquiries(t, companyId, home, parts, [
      { createdAt: at("2026-12-02"), confirmedAt: at("2026-12-03") },
      { createdAt: at("2026-12-10") },
      { createdAt: at("2026-11-03"), confirmedAt: at("2026-11-04") },
      { createdAt: at("2026-11-04") },
      { createdAt: at("2026-10-06"), confirmedAt: at("2026-10-07") },
      { createdAt: at("2026-10-08") },
      { createdAt: at("2026-10-09") },
    ]);
    const mtd = await as.query(api.performance.sales, { companyId, asOf: NOW, preset: "mtd", comparison: "previous_period", filters: {} });
    expect(mtd.period).toMatchObject({ fromDay: "2026-12-01", lastDay: "2026-12-18", partial: true });
    const c = mtd.metrics.inquiry_conversion;
    expect(c).toMatchObject({ numerator: 1, denominator: 2, soFar: true, change: { kind: "none" } });
    expect((c.change as { reason: string }).reason).toMatch(/still converting/);

    // A closed month long enough ago is compared.
    const nov = await as.query(api.performance.sales, { companyId, asOf: NOW, preset: "previous_month", comparison: "previous_period", filters: {} });
    expect(nov.metrics.inquiry_conversion.change.kind).not.toBe("none");
  }, 60_000);

  it("shows a dash, not 0%, when there is no denominator, and says what is not set up", async () => {
    const t = start();
    const { as, companyId } = await newYorkCompany(t, "owner-a", "Alpha Cleaning");
    const args = { companyId, ...reference };
    const sales = await as.query(api.performance.sales, args);
    expect(sales.metrics.inquiry_conversion).toMatchObject({ value: null, numerator: 0, denominator: 0, change: { kind: "none" } });
    const retention = await as.query(api.performance.retention, args);
    expect(retention.metrics.client_retention).toMatchObject({ value: null, denominator: 0 });
    const money = await as.query(api.performance.cash, args);
    expect(money.metrics.net_collections).toMatchObject({ state: "not_set_up", value: null, remedy: { href: "/app/finance" } });
    const revenue = await as.query(api.performance.revenue, args);
    expect(revenue.metrics.completed_revenue).toMatchObject({ state: "measured", value: 0, change: { kind: "absolute", absolute: 0 } });
    expect(revenue.metrics.average_visit_value).toMatchObject({ value: null });
  }, 60_000);
});

describe("Performance: access", () => {
  it("never gives a member without Finance access a finance figure or its records", async () => {
    const t = start();
    const { as, companyId } = await referenceCompany(t);
    const manager = await addMember(t, as, companyId, "manager-a", "manager");
    const office = await addMember(t, as, companyId, "office-a", "office");
    const args = { companyId, ...reference };
    for (const who of [manager, office]) {
      const money = await who.query(api.performance.cash, args);
      expect(money.metrics.net_collections).toMatchObject({ state: "restricted", value: null, numerator: null, previous: null });
      expect(money.metrics.outstanding_balance).toMatchObject({ state: "restricted", value: null });
      expect(money.aging).toBeNull();
      const rows = await who.query(api.performance.records, { ...args, metric: "net_collections", set: "all", offset: 0, limit: 50 });
      expect(rows).toMatchObject({ state: "restricted", rows: [], total: 0 });
      const week = await who.query(api.overview.week, { companyId, asOf: NOW });
      expect(week.measures.find((m) => m.key === "cash")).toMatchObject({ state: "restricted", value: null, previous: null });
      // A finance headline saved earlier, or asked for now, is never served.
      expect(await refusal(who.mutation(api.performance.saveView, { companyId, landing: "performance", headlines: ["net_collections"], chart: "cumulative", breakdownBy: "service", panels: { attention: true, breakdown: true, capacity: true }, saved: [] }))).toMatch(/isn't available to you/);
      expect((await who.query(api.performance.view, { companyId })).choices.map((choice) => choice.id)).not.toContain("net_collections");
      expect(await refusal(who.mutation(api.performance.setGoal, { companyId, metric: "completed_revenue", period: "month", direction: "at_least", target: 4_000_000, effectiveFrom: "2026-12-01" }))).toBe("Not allowed.");
    }
    // Operational figures stay visible to the team.
    expect((await manager.query(api.performance.revenue, args)).metrics.completed_revenue.value).toBe(3_864_000);
    // Marketing and agent outcomes are for Managers and the Owner.
    expect((await office.query(api.performance.marketing, args)).restricted).toBe(true);
    expect((await office.query(api.performance.agents, args)).restricted).toBe(true);
    expect((await manager.query(api.performance.agents, args)).restricted).toBe(false);

    // Access narrowed after a finance headline was saved: the saved choice is dropped when read.
    await as.mutation(api.performance.saveView, { companyId, landing: "performance", headlines: ["net_collections", "completed_revenue"], chart: "daily", breakdownBy: "segment", panels: { attention: true, breakdown: false, capacity: true }, saved: [{ name: "Month end", preset: "previous_month", comparison: "previous_period", filters: {}, headlines: ["net_collections"] }] });
    expect(await as.query(api.performance.view, { companyId })).toMatchObject({ landing: "performance", headlines: ["net_collections", "completed_revenue"], chart: "daily", isDefault: false });
    const ownerRow = await t.run(async (ctx) => (await ctx.db.query("performanceViews").collect())[0]!);
    // Another member's view is their own; the Owner's choice of landing does not move theirs.
    expect((await manager.query(api.performance.view, { companyId })).landing).toBe("today");
    await t.run(async (ctx) => ctx.db.insert("performanceViews", { ...ownerRow, _id: undefined, _creationTime: undefined, memberId: (await ctx.db.query("members").collect()).find((m) => m.role === "manager")!._id } as never));
    const managerView = await manager.query(api.performance.view, { companyId });
    expect(managerView.headlines).toEqual(["completed_revenue"]);
    expect(managerView.saved[0]!.headlines).toEqual([]);
  }, 120_000);

  it("keeps a member out of Reporting when their access doesn't include it", async () => {
    const t = start();
    const { as, companyId } = await newYorkCompany(t, "owner-a", "Alpha Cleaning");
    const narrowed = await addMember(t, as, companyId, "manager-b", "manager");
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.role === "manager")!;
      await ctx.db.patch(member._id, { areas: ["operations"] });
    });
    expect(await refusal(narrowed.query(api.performance.revenue, { companyId, ...reference }))).toMatch(/Reporting/);
  }, 60_000);

  it("keeps each company's figures its own, even with the same outside IDs", async () => {
    const t = start();
    const alpha = await referenceCompany(t);
    const beta = await newYorkCompany(t, "owner-b", "Beta Cleaning");
    const betaHome = await place(t, beta.companyId, "Someone Else");
    await visits(t, beta.companyId, betaHome, Array.from({ length: 20 }, (_, k) => ({ day: dayOf(11, k + 1), cents: 99_900, service: "Standard clean" })));
    const parts = await bookingParts(t, beta.as, beta.companyId);
    // The same intake keys and external IDs Alpha's inquiries carry.
    await inquiries(t, beta.companyId, betaHome, parts, Array.from({ length: 10 }, (_, k) => ({ createdAt: at(dayOf(11, k + 1)), dedupeKey: `form:${k}`, externalId: `ext-${k}`, confirmedAt: at(dayOf(11, k + 2)) })));
    const args = { companyId: alpha.companyId, ...reference };
    expect((await alpha.as.query(api.performance.revenue, args)).metrics.completed_revenue.value).toBe(3_864_000);
    expect((await alpha.as.query(api.performance.sales, args)).metrics.inquiry_conversion).toMatchObject({ numerator: 40, denominator: 125 });
    const betaSales = await beta.as.query(api.performance.sales, { ...reference, companyId: beta.companyId });
    expect(betaSales.metrics.inquiry_conversion).toMatchObject({ numerator: 10, denominator: 10 });
    for (const call of [() => beta.as.query(api.performance.revenue, args), () => beta.as.query(api.performance.records, { ...args, metric: "completed_revenue", set: "all", offset: 0, limit: 10 }), () => beta.as.query(api.performance.view, { companyId: alpha.companyId })]) {
      expect(await refusal(call())).toMatch(/not found|couldn't find|doesn't exist/i);
    }
  }, 120_000);
});

describe("Performance: goals and views", () => {
  it("versions the Owner's goals and never invents one", async () => {
    const t = start();
    const { as, companyId } = await newYorkCompany(t, "owner-a", "Alpha Cleaning");
    const empty = await as.query(api.performance.goals, { companyId });
    expect(empty.goals.every((goal) => goal.current === null)).toBe(true);
    await as.mutation(api.performance.setGoal, { companyId, metric: "completed_revenue", period: "month", direction: "at_least", target: 4_000_000, effectiveFrom: "2026-11-01" });
    await as.mutation(api.performance.setGoal, { companyId, metric: "completed_revenue", period: "month", direction: "at_least", target: 4_200_000, effectiveFrom: "2026-12-01" });
    await as.mutation(api.performance.setGoal, { companyId, metric: "capacity_committed", period: "week", direction: "band", target: 7000, targetHigh: 8500, effectiveFrom: "2026-12-01" });
    expect(await refusal(as.mutation(api.performance.setGoal, { companyId, metric: "inquiry_conversion", period: "month", direction: "band", target: 2000, targetHigh: 3000, effectiveFrom: "2026-12-01" }))).toMatch(/capacity only/);
    const goals = await as.query(api.performance.goals, { companyId });
    expect(goals.goals.find((goal) => goal.metric === "completed_revenue")).toMatchObject({ current: { target: 4_200_000, version: 2, effectiveFrom: "2026-12-01" }, versions: 2 });
    expect(goals.goals.find((goal) => goal.metric === "capacity_committed")).toMatchObject({ current: { direction: "band", target: 7000, targetHigh: 8500 } });
    await as.mutation(api.performance.resetView, { companyId });
    expect((await as.query(api.performance.view, { companyId })).isDefault).toBe(true);
  }, 60_000);
});

describe("Performance: volumes above the old read limits", () => {
  it("counts more than 1,000 visits, 2,000 updated deals and 500 open cases exactly, and labels a cut-short read", async () => {
    const t = start();
    const { as, companyId } = await newYorkCompany(t, "owner-a", "Alpha Cleaning");
    const home = await place(t, companyId, "Dana Whitfield");
    await visits(t, companyId, home, Array.from({ length: 1_250 }, (_, k) => ({ day: dayOf(11, (k % 30) + 1), cents: 10_000, service: "Standard clean" })));
    // October holds more than the read limit: the comparison is withheld, November's own figure still stands.
    await visits(t, companyId, home, Array.from({ length: 3_001 }, (_, k) => ({ day: dayOf(10, (k % 30) + 2), cents: 10_000, service: "Standard clean" })));
    const parts = await bookingParts(t, as, companyId);
    // 2,100 deals from September, all updated in November: none is a November inquiry.
    await inquiries(t, companyId, home, parts, Array.from({ length: 2_100 }, (_, k) => ({ createdAt: at("2026-09-10") + k * MINUTE, stage: "lost" as const, lostReason: "price" as const })));
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("salesOpportunities").collect()) await ctx.db.patch(row._id, { updatedAt: at("2026-11-20") });
    });
    await inquiries(t, companyId, home, parts, Array.from({ length: 10 }, (_, k) => ({ createdAt: at(dayOf(11, k + 1)), ...(k < 3 ? { confirmedAt: at(dayOf(11, k + 2)) } : {}) })));
    for (let k = 0; k < 600; k += 1) await recoveryCase(t, companyId, home, { status: "needs_attention", createdAt: NOW - DAY });

    const args = { companyId, ...reference };
    const revenue = await as.query(api.performance.revenue, args);
    expect(revenue.metrics.completed_visits).toMatchObject({ state: "measured", value: 1_250, change: { kind: "none" } });
    expect((revenue.metrics.completed_revenue.change as { reason: string }).reason).toMatch(/comparison period has more than 3,000/);
    expect(revenue.metrics.completed_revenue.value).toBe(12_500_000);
    expect(revenue.explain).toMatchObject({ available: false });
    expect((await as.query(api.performance.sales, args)).metrics.inquiry_conversion).toMatchObject({ numerator: 3, denominator: 10 });
    expect((await as.query(api.performance.retention, args)).metrics.open_recovery_cases).toMatchObject({ value: 600 });

    // October alone, over the limit: the figure says it is incomplete rather than presenting a total.
    const oct = await as.query(api.performance.revenue, { companyId, asOf: NOW, preset: "custom", from: "2026-10-02", to: "2026-10-31", comparison: "none", filters: {} });
    expect(oct.metrics.completed_revenue).toMatchObject({ state: "incomplete", change: { kind: "none" } });
    expect(oct.metrics.completed_revenue.note).toMatch(/not a total/);
  }, 300_000);

  it("follows one period's quotes to a yes and to paid, each request once, and only for who may see cash", async () => {
    const t = start();
    const { as, companyId, ownerMemberId } = await newYorkCompany(t, "owner-q", "Quote Flow Co");
    const where = await place(t, companyId, "Erin Hale");
    const parts = await bookingParts(t, as, companyId);
    expect(await as.query(api.performance.quoteFlow, { companyId, ...reference })).toMatchObject({ quoted: { cents: 0, count: 0 }, booked: { count: 0 }, paid: { count: 0 }, waiting: { count: 0 }, complete: true });
    await t.run(async (ctx) => {
      const priced = (cents: number) => ({ serviceKey: parts.key, versionId: parts.versionId, serviceQuoteId: parts.serviceQuoteId, totalCents: cents, outcome: "firm" });
      const drafts: Record<string, Id<"salesDrafts">> = {};
      for (const request of ["a", "b", "c", "d", "e", "f"]) drafts[request] = await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "one_time", body: {}, revision: 0, status: "confirmed", createdAt: 0, updatedAt: 0 });
      const quote = async (request: string, cents: number, status: string, over: Record<string, unknown> = {}) =>
        ctx.db.insert("salesQuotes", { companyId, draftId: drafts[request], customerId: where.customerId, kind: "one_time", visit: priced(cents), snapshot: {}, status, expiresAt: NOW + DAY, sentAt: at("2026-11-10"), createdAt: at("2026-11-10"), ...over } as never);
      // Revised once: only the newer price counts. Then said yes and paid.
      await quote("a", 90_00, "superseded");
      const paid = await quote("a", 100_00, "accepted", { createdAt: at("2026-11-11") });
      // A deep first visit before a recurring plan: the first visit is what was agreed to be paid.
      const agreed = await quote("b", 80_00, "accepted", { first: priced(200_00) });
      await quote("c", 300_00, "sent");
      await quote("d", 50_00, "sent", { expiresAt: NOW - DAY });
      await quote("e", 70_00, "saved", { sentAt: undefined });
      await quote("f", 999_00, "sent", { createdAt: at("2026-10-15"), sentAt: at("2026-10-15") });
      const invoiceId = await ctx.db.insert("invoices", { companyId, customerId: where.customerId, status: "paid", lines: [], taxRateBps: 0, totals: { subtotalCents: 100_00, discountCents: 0, taxCents: 0, totalCents: 100_00, paidCents: 100_00, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 }, revision: 1, createdAt: 0, updatedAt: 0 } as never);
      for (const [quoteId, invoice] of [[paid, invoiceId], [agreed, undefined]] as const) await ctx.db.insert("bookings", { companyId, draftId: drafts.a, serviceKey: parts.key, versionId: parts.versionId, quoteInput: {}, serviceQuoteId: parts.serviceQuoteId, priceCents: 100_00, slot: { startsAt: NOW, endsAt: NOW + HOUR, arrivalWindowMinutes: 0, crew: 1, proposed: false }, requirements: { payment: { policy: "none", dueNowCents: 0, state: "not_required" }, agreement: { state: "not_required" }, schedule: { state: "confirmed" } }, handoff: { state: "done", attempts: 0 }, quoteId, customerId: where.customerId, propertyId: where.propertyId, kind: "one_time", status: "confirmed", idempotencyKey: String(quoteId), ...(invoice ? { invoiceId: invoice } : {}), createdAt: 0, updatedAt: 0 } as never);
    });
    const flow = (await as.query(api.performance.quoteFlow, { companyId, ...reference }))!;
    expect(flow).toMatchObject({ quoted: { cents: 650_00, count: 4 }, booked: { cents: 300_00, count: 2 }, paid: { cents: 100_00, count: 1 }, waiting: { cents: 300_00, count: 1 }, complete: true });
    expect(ownerMemberId).toBeDefined();
    // Money is Finance's: a member who can't see cash gets nothing, not a zero.
    const office = await addMember(t, as, companyId, "office-q", "office");
    expect(await office.query(api.performance.quoteFlow, { companyId, ...reference })).toBeNull();
  });
});
