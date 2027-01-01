import { describe, expect, it } from "vitest";

import { dayBook, dayBookNote, type DayBookJob } from "./dayBook";
import { summarizeRevenue } from "./revenue";

const job = (id: string, over: Partial<DayBookJob> = {}): DayBookJob => ({ id, status: "scheduled", priceCents: 10000, correction: false, held: false, submitted: false, staffed: true, ...over });

describe("day book (mobile Home)", () => {
  it("splits live visits into done, active and next that add up, and values each visit once", () => {
    const book = dayBook([
      job("a", { status: "completed" }),
      job("b", { status: "in_progress", submitted: true }),
      job("c", { status: "in_progress" }),
      job("d"),
      // The same visit read twice (a crew of two) is one visit and one price.
      job("d"),
    ]);
    expect(book.visits).toBe(4);
    expect(book.done + book.active + book.next).toBe(book.visits);
    expect(book).toMatchObject({ done: 1, active: 2, next: 1, awaitingReview: 1, bookedCents: 40000, pricedVisits: 4 });
    expect(book.ids.next).toEqual(["d"]);
  });

  it("leaves cancellations, corrections, unpriced and held imports out of the value, and says so", () => {
    const book = dayBook([
      job("live"),
      job("cancelled", { status: "cancelled", priceCents: 50000 }),
      job("correction", { correction: true, priceCents: 7000 }),
      job("unpriced", { priceCents: null }),
      job("held", { held: true, priceCents: 90000 }),
      job("free", { priceCents: 0 }),
    ]);
    expect(book.bookedCents).toBe(10000);
    expect(book.visits).toBe(4);
    expect(book).toMatchObject({ cancelledVisits: 1, correctionVisits: 1, unpricedVisits: 1, heldImports: 1, pricedVisits: 2 });
    expect(book.ids.unpriced).toEqual(["unpriced"]);
    expect(dayBookNote(book)).toBe("Not in the value: 1 visit without a price, 1 correction visit (not revenue), 1 cancelled visit, 1 imported visit still held by a migration.");
    expect(dayBookNote(dayBook([job("x")]))).toBeNull();
  });

  it("agrees with completed service revenue on the day's completed visits", () => {
    const rows = [job("a", { status: "completed" }), job("b", { status: "completed", priceCents: null }), job("c", { status: "completed", correction: true })];
    const book = dayBook(rows);
    const revenue = summarizeRevenue(rows.map((r) => ({ id: r.id, startsAt: 0, priceCents: r.priceCents, correction: r.correction, held: r.held, service: "", segment: "unclassified" as const, area: null, recurring: false })));
    expect(book.bookedCents).toBe(revenue.revenueCents);
    expect(book.done).toBe(revenue.completedVisits);
  });

  it("counts staffing apart from execution, and never a completed visit as unstaffed", () => {
    const book = dayBook([job("a", { staffed: false }), job("b", { status: "completed", staffed: false }), job("c", { status: "cancelled", staffed: false })]);
    expect(book.unstaffed).toBe(1);
    expect(book.ids.unstaffed).toEqual(["a"]);
  });
});
