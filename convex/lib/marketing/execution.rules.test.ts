/** The pure rules behind Marketing's execution: spend authorization, the numbers, and capacity in cleaner-hours. */
import { describe, expect, it } from "vitest";

import { capacityPlan, servicesThatFit } from "./capacity";
import { diagnose, dollars, metricsOf, NOT_AVAILABLE, percent, raiseBlocked } from "./metrics";
import { emergencyStop, MAX_AUTHORIZATION_DAYS, spendVerdict, termsProblem, termsSummary, type Authorization, type SpendFacts, type SpendTerms } from "./spend";

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 2, 1, 12);
const terms = (over: Partial<SpendTerms> = {}): SpendTerms => ({ dailyCents: 5_000, minDailyCents: 2_000, monthlyCents: 100_000, totalCents: 200_000, startsAt: NOW - DAY, endsAt: NOW + 30 * DAY, operations: ["activate", "resume", "adjust_budget"], ...over });
const auth = (over: Partial<Authorization> = {}, t: Partial<SpendTerms> = {}): Authorization => ({ state: "active", versionId: "v1", terms: terms(t), ...over });
const facts = (over: Partial<SpendFacts> = {}): SpendFacts => ({ now: NOW, approvedVersionId: "v1", spentTotalCents: 10_000, spentMonthCents: 10_000, spendReadAt: NOW - 3_600_000, neverRan: false, raiseBlockedBy: null, ...over });

describe("the worked example: $1,019 spent, 65 leads, 2 bookings", () => {
  const funnel = { spendCents: 101_900, leads: 65, bookings: 2 };
  it("is $15.68 a lead, $509.50 a booking and 3.08% booking", () => {
    const m = metricsOf(funnel);
    expect(dollars(m.costPerLeadCents)).toBe("$15.68");
    expect(dollars(m.costPerBookingCents)).toBe("$509.50");
    expect(percent(m.leadToBooking)).toBe("3.08%");
  });
  it("hands the problem to Sales and never spends more", () => {
    const findings = diagnose({ funnel, capacityServices: 10 });
    expect(findings[0]).toMatchObject({ key: "poor_conversion", handTo: "sales", moreSpendHelps: false });
    expect(raiseBlocked(findings)).toMatch(/aren't booking/);
  });
});

describe("numbers that can't be worked out", () => {
  it("are not available, never zero", () => {
    const m = metricsOf({ spendCents: 50_000, leads: 10, bookings: 0, revenueCents: null });
    expect(m.costPerBookingCents).toBeNull();
    expect(m.roas).toBeNull();
    expect(dollars(m.costPerBookingCents)).toBe(NOT_AVAILABLE);
    expect(metricsOf({ spendCents: null, leads: 5, bookings: 1 }).costPerLeadCents).toBeNull();
  });
  it("with no spend or lead figures, nothing is judged and no raise is allowed", () => {
    expect(raiseBlocked(diagnose({ funnel: { spendCents: null, leads: null, bookings: null }, capacityServices: null }))).toMatch(/aren't known/);
  });
});

describe("capacity is counted in cleaner-hours", () => {
  it("40 free hours at two cleaners for two hours is 10 visits, not 20", () => {
    expect(servicesThatFit({ freeCleanerHours: 40, crewSize: 2, hoursPerService: 2 })).toBe(10);
    expect(servicesThatFit({ freeCleanerHours: 40, crewSize: 1, hoursPerService: 2 })).toBe(20);
  });
  it("says how many leads and how much spend filling it takes, when the rates are known", () => {
    const plan = capacityPlan({ freeCleanerHours: 40, offeredCleanerHours: 200, crewSize: 2, hoursPerService: 2, leadToBooking: 0.25, costPerLeadCents: 2_000 });
    expect(plan).toMatchObject({ services: 10, leadsToFill: 40, spendToFillCents: 80_000, tight: false });
    expect(capacityPlan({ freeCleanerHours: 10, offeredCleanerHours: 200, crewSize: 1, hoursPerService: 2, leadToBooking: null, costPerLeadCents: null })).toMatchObject({ leadsToFill: null, spendToFillCents: null, tight: true });
  });
  it("no room in the crews rules out more spend and goes to Recruiter", () => {
    const findings = diagnose({ funnel: { spendCents: 10_000, leads: 5, bookings: 2 }, capacityServices: 0 });
    expect(findings.find((f) => f.key === "capacity_full")).toMatchObject({ handTo: "recruiter", moreSpendHelps: false });
  });
});

describe("an ad-spend authorization", () => {
  it("can't be open-ended, unbounded or past the platform ceiling", () => {
    expect(termsProblem(terms({ endsAt: NOW + (MAX_AUTHORIZATION_DAYS + 1) * DAY, startsAt: NOW }), NOW)).toMatch(/at most/);
    expect(termsProblem(terms({ dailyCents: 60_000 }), NOW)).toMatch(/can't be more than/);
    expect(termsProblem(terms({ monthlyCents: 1_000 }), NOW)).toMatch(/monthly/);
    expect(termsProblem(terms({ endsAt: NOW - 1 }), NOW)).toMatch(/future/);
    expect(termsProblem(terms({ operations: [] }), NOW)).toMatch(/Choose/);
    expect(termsProblem(terms({ stopAtCostPerLeadCents: 5_000 }), NOW)).toMatch(/emergency stop needs both/);
    expect(termsProblem(terms(), NOW)).toBeNull();
  });
  it("reads back as one sentence the Owner signs", () => {
    expect(termsSummary(terms({ stopAtCostPerLeadCents: 6_000, stopAfterSpendCents: 20_000 }), "America/Chicago")).toMatch(/^\$20 to \$50 a day, at most \$1,000 in a calendar month and \$2,000 in all, from .* Paused at once if, after \$200 spent, leads cost more than \$60 each\.$/);
  });
});

describe("whether a spending step may go ahead", () => {
  const activate = { operation: "activate" as const, dailyCents: 5_000 };
  it("never without an authorization, whatever Agent Controls say", () => {
    expect(spendVerdict(null, activate, facts())).toMatchObject({ ok: false, ownerMust: true });
  });
  it("never on one that was revoked, stopped, superseded or ended", () => {
    for (const state of ["revoked", "stopped", "superseded", "expired"] as const) expect(spendVerdict(auth({ state }), activate, facts()).ok).toBe(false);
    expect(spendVerdict(auth({}, { endsAt: NOW - 1, startsAt: NOW - 10 * DAY }), activate, facts()).ok).toBe(false);
  });
  it("never for a campaign that changed since it was authorized", () => {
    expect(spendVerdict(auth(), activate, facts({ approvedVersionId: "v2" }))).toMatchObject({ ok: false, why: expect.stringMatching(/changed/) });
  });
  it("never past the daily ceiling, and only the Owner can raise it", () => {
    expect(spendVerdict(auth(), { operation: "adjust_budget", dailyCents: 5_100, currentDailyCents: 5_000 }, facts())).toMatchObject({ ok: false, ownerMust: true });
  });
  it("never for an operation it doesn't cover", () => {
    expect(spendVerdict(auth({}, { operations: ["activate"] }), { operation: "resume", dailyCents: 5_000 }, facts()).ok).toBe(false);
  });
  it("never past the monthly or total limit", () => {
    expect(spendVerdict(auth(), activate, facts({ spentMonthCents: 97_000 })).ok).toBe(false);
    expect(spendVerdict(auth(), activate, facts({ spentTotalCents: 196_000 })).ok).toBe(false);
  });
  it("never spends more on a stale or missing spend reading, unless it has never run", () => {
    expect(spendVerdict(auth(), { operation: "resume", dailyCents: 5_000 }, facts({ spendReadAt: NOW - 3 * DAY })).ok).toBe(false);
    expect(spendVerdict(auth(), { operation: "resume", dailyCents: 5_000 }, facts({ spentTotalCents: null })).ok).toBe(false);
    expect(spendVerdict(auth(), activate, facts({ spentTotalCents: null, spentMonthCents: null, spendReadAt: null, neverRan: true })).ok).toBe(true);
  });
  it("never raises a budget the numbers rule out, but always lets it come down", () => {
    expect(spendVerdict(auth(), { operation: "adjust_budget", dailyCents: 4_000, currentDailyCents: 3_000 }, facts({ raiseBlockedBy: "Leads aren't booking." }))).toMatchObject({ ok: false, why: expect.stringMatching(/Not raised/) });
    expect(spendVerdict(auth(), { operation: "adjust_budget", dailyCents: 2_500, currentDailyCents: 3_000 }, facts({ raiseBlockedBy: "Leads aren't booking.", spendReadAt: null }))).toEqual({ ok: true });
  });
  it("goes ahead inside every limit", () => {
    expect(spendVerdict(auth(), activate, facts())).toEqual({ ok: true });
  });
});

describe("the emergency stop", () => {
  const t = terms({ stopAtCostPerLeadCents: 5_000, stopAfterSpendCents: 20_000 });
  it("trips once enough is spent and leads cost too much, or none came", () => {
    expect(emergencyStop(t, { spendCents: 25_000, leads: 2 })).toMatch(/more than the \$50/);
    expect(emergencyStop(t, { spendCents: 25_000, leads: 0 })).toMatch(/no leads/);
  });
  it("waits for enough spend, and holds when leads cost less", () => {
    expect(emergencyStop(t, { spendCents: 10_000, leads: 0 })).toBeNull();
    expect(emergencyStop(t, { spendCents: 25_000, leads: 10 })).toBeNull();
    expect(emergencyStop(terms(), { spendCents: 99_999, leads: 0 })).toBeNull();
  });
});
