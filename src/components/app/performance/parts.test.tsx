import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { capacityTotals } from "../../../../convex/lib/metrics/operations";
import { clientParts, inquiryParts, weekOf } from "./parts";
import { SplitBar } from "./split-bar";

const total = (parts: { value: number }[]) => parts.reduce((sum, part) => sum + part.value, 0);
const day = (n: number, available: number, committed: number, open: number) => ({ day: `2026-12-${18 + n}`, availableMinutes: available, committedMinutes: committed, openMinutes: open, openVisits: open ? 1 : 0, balanceMinutes: available - committed - open, shortMinutes: Math.max(0, committed + open - available), utilization: available ? (committed + open) / available : null });

describe("a whole and its parts", () => {
  it("places every eligible inquiry once", () => {
    const parts = inquiryParts({ eligible: 125, booked: 40, stillBooked: 37, cancelled: 3, open: 20 });
    expect(total(parts)).toBe(125);
    expect(parts.map((part) => part.value)).toEqual([37, 3, 20, 65]);
  });

  it("shows clients whose end date is missing instead of folding them into another part", () => {
    expect(total(clientParts({ cohort: 100, retained: 94, paused: 2, ended: 3 }))).toBe(100);
    expect(clientParts({ cohort: 100, retained: 94, paused: 2, ended: 3 }).at(-1)).toMatchObject({ key: "unknown", value: 1 });
    expect(clientParts({ cohort: 4, retained: 4, paused: 0, ended: 0 }).map((part) => part.key)).toEqual(["active", "paused", "ended"]);
  });

  it("draws no segments and gives no shares when the whole is zero", () => {
    const html = renderToStaticMarkup(<SplitBar whole="eligible inquiries" parts={inquiryParts({ eligible: 0, booked: 0, stillBooked: 0, cancelled: 0, open: 0 })} />);
    expect(html).not.toContain("%<");
    expect(html).not.toContain("NaN");
    expect(html).toContain("Still open");
  });
});

describe("the week's gauge", () => {
  it("agrees with the server's totals, and counts short days apart from the week", () => {
    const days = [day(0, 600, 300, 60), day(1, 120, 200, 60), day(2, 0, 0, 30)];
    const week = weekOf(days);
    const server = capacityTotals(days);
    expect(week.available).toBe(server.availableMinutes);
    expect(week.assigned).toBe(server.committedMinutes);
    expect(week.open).toBe(server.openMinutes);
    expect(week.short).toBe(server.shortMinutes);
    expect(week.words).toBe("Short 2.8 h on 2 days");
  });
  it("says hours are missing rather than zero to spare", () => {
    expect(weekOf([day(0, 0, 0, 0)]).words).toBe("No hours are on file");
    expect(weekOf([day(0, 600, 300, 60)]).words).toBe("4 h to spare");
  });
});
