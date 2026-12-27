import { describe, expect, it } from "vitest";

import { calendarProblem, dueAt, standing, targetProblem, type Calendar } from "./commitments";
import { rollUp, exposed, type SiteFigures } from "./portfolio";
import { stockCosts, wanted } from "./supplies";

const TZ = "America/Chicago";
const OFFICE: Calendar = { kind: "hours", days: [1, 2, 3, 4, 5], startMinute: 8 * 60, endMinute: 17 * 60 };
const at = (iso: string) => Date.parse(iso);
const words = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

describe("a deadline", () => {
  it("counts only the agreed hours, over a weekend and a change of the clocks", () => {
    // Friday 4 pm in Chicago, 4 hours to answer: one hour on Friday and three on Monday, after the clocks went forward.
    expect(words(dueAt(at("2027-03-12T22:00:00Z"), 240, OFFICE, TZ, []))).toBe("2027-03-15T16:00:00.000Z");
    // Written on Sunday: the time starts on Monday morning.
    expect(words(dueAt(at("2027-03-21T15:00:00Z"), 60, OFFICE, TZ, []))).toBe("2027-03-22T14:00:00.000Z");
    expect(words(dueAt(at("2027-03-21T15:00:00Z"), 60, { kind: "always" }, TZ, []))).toBe("2027-03-21T16:00:00.000Z");
  });
  it("moves by the time that doesn't count, and is unknown while the clock is stopped", () => {
    const from = at("2027-03-16T14:00:00Z");
    expect(words(dueAt(from, 120, OFFICE, TZ, [{ from: at("2027-03-16T15:00:00Z"), to: at("2027-03-16T18:00:00Z"), why: "client" }]))).toBe("2027-03-16T19:00:00.000Z");
    expect(dueAt(from, 120, OFFICE, TZ, [{ from: at("2027-03-16T15:00:00Z"), why: "client" }])).toBeNull();
    // It was already used up before the pause began.
    expect(words(dueAt(from, 60, OFFICE, TZ, [{ from: at("2027-03-16T15:00:00Z"), why: "client" }]))).toBe("2027-03-16T15:00:00.000Z");
  });
  it("is never made up for a time the contract doesn't promise", () => {
    const clock = { openedAt: at("2027-01-04T15:00:00Z"), urgent: false, pauses: [], closed: false };
    const terms = { targets: { normal: { respondMinutes: 60 }, urgent: {} }, calendar: OFFICE, timezone: TZ };
    const now = at("2027-06-01T15:00:00Z");
    expect(standing(clock, terms, now)).toEqual({ respond: { due: at("2027-01-04T16:00:00Z"), state: "missed" }, resolve: { due: null, state: "none" } });
    expect(standing({ ...clock, urgent: true }, terms, now)).toEqual({ respond: { due: null, state: "none" }, resolve: { due: null, state: "none" } });
  });
  it("stays late once it was late", () => {
    const clock = { openedAt: at("2027-01-04T15:00:00Z"), urgent: false, pauses: [], closed: true, respondedAt: at("2027-01-04T15:30:00Z"), resolvedAt: at("2027-01-04T15:40:00Z"), resolveLate: true };
    expect(standing(clock, { targets: { normal: { respondMinutes: 60, resolveMinutes: 480 }, urgent: {} }, calendar: OFFICE, timezone: TZ }, at("2027-02-01T00:00:00Z"))).toMatchObject({ respond: { state: "met" }, resolve: { state: "late" } });
  });
  it("needs a time that makes sense", () => {
    expect(targetProblem({ normal: {}, urgent: {} })).toMatch(/at least one/);
    expect(targetProblem({ normal: { respondMinutes: 240, resolveMinutes: 60 }, urgent: {} })).toMatch(/shorter/);
    expect(targetProblem({ normal: { resolveMinutes: 480 }, urgent: {} })).toBeNull();
    expect(calendarProblem({ ...OFFICE, days: [] })).toMatch(/days/);
    expect(calendarProblem({ ...OFFICE, endMinute: 100 })).toMatch(/end after/);
  });
});

describe("what supplies cost a site", () => {
  it("counts what the storeroom sent, less what went on, and never a use, a count or a delivery", () => {
    expect(
      stockCosts([
        { kind: "receive", quantity: 10, unitCostCents: 1_200, expenseId: undefined },
        { kind: "move_in", quantity: 4, unitCostCents: 1_200, expenseId: undefined },
        { kind: "use", quantity: -3, unitCostCents: 1_200, expenseId: undefined },
        { kind: "count", quantity: -1, unitCostCents: 1_200, expenseId: undefined },
        { kind: "move_out", quantity: -1, unitCostCents: 1_200, expenseId: undefined },
      ]),
    ).toEqual({ cents: 3_600, unpriced: 0, unmatched: 1, moved: true });
    expect(stockCosts([{ kind: "move_in", quantity: 4, unitCostCents: undefined, expenseId: undefined }])).toMatchObject({ cents: 0, unpriced: 1 });
    expect(stockCosts([{ kind: "receive", quantity: 4, unitCostCents: 0, expenseId: undefined }]).unmatched).toBe(0);
  });
  it("asks for enough to be above the mark", () => {
    expect(wanted({ onHand: 1, reorderAt: 2, reorderTo: 8 })).toBe(7);
    expect(wanted({ onHand: 2, reorderAt: 2 })).toBe(1);
  });
});

describe("a portfolio's totals", () => {
  const figures = (over: Partial<SiteFigures> = {}): SiteFigures => ({ visits: { scheduled: 12, done: 10 }, hours: { actual: 44, bid: 40 }, laborRateCents: 2_500, inspected: 2, openIssues: 1, valueCents: 200_000, earnedCents: 200_000, costCents: 120_000, waiting: [], ...over });
  const row = (siteKey: string, contractId: string, extra: object = {}) => ({ contractId, siteKey, label: siteKey, client: "Northwind", customerId: "c1", region: "Austin, TX", figures: figures(), ...extra });
  it("adds what is known, and says how many sites that is", () => {
    const rows = [row("hq", "k1"), row("annex", "k1", { figures: figures({ hours: { actual: null, bid: 40 }, earnedCents: null, costCents: null }) }), row("depot", "k2", { figures: null })];
    const [client] = rollUp(rows, [], "client");
    expect(client).toMatchObject({ loaded: 2, hoursOver: { value: 4, known: 1, of: 2 }, laborOverCents: { value: 10_000, known: 1, of: 2 }, value: { value: 400_000, known: 2 }, margin: { percent: 40, known: 1, of: 3 }, openIssues: 2 });
    expect(rollUp(rows, [], "site")).toHaveLength(3);
  });
  it("counts one price over several sites once for its client, and for nobody else", () => {
    const undivided = figures({ valueCents: null, earnedCents: null, costCents: null });
    const rows = [row("hq", "k1", { figures: undivided }), row("annex", "k1", { figures: undivided, region: "Dallas, TX" })];
    const contracts = [{ contractId: "k1", customerId: "c1", client: "Northwind", undividedCents: 360_000, renewal: { daysLeft: 45, decided: false } }];
    expect(rollUp(rows, contracts, "client")).toMatchObject([{ undividedCents: 360_000, value: { value: 0, known: 0, of: 2 }, margin: { percent: null } }]);
    expect(rollUp(rows, contracts, "region").map((group) => group.undividedCents)).toEqual([0, 0]);
    expect(exposed(contracts)).toHaveLength(1);
    expect(exposed([{ ...contracts[0]!, renewal: { daysLeft: 45, decided: true } }, { ...contracts[0]!, renewal: { daysLeft: 200, decided: false } }])).toEqual([]);
  });
});
