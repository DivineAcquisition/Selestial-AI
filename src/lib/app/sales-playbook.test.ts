import { describe, expect, it } from "vitest";

import { SALES_DEFAULTS } from "../../../convex/lib/sales/settings";
import { playbookChanges } from "./sales-playbook";

const base = structuredClone(SALES_DEFAULTS);
const text = { reviewAbove: "", depositAmount: "" };

describe("Sales Playbook change review", () => {
  it("lists nothing when nothing changed", () => {
    expect(playbookChanges(base, structuredClone(base), text)).toEqual([]);
  });

  it("names follow-up timing in days, before and after", () => {
    const after = structuredClone(base);
    after.followUp.quoteHours = [24, 72, 168];
    expect(playbookChanges(base, after, text)).toEqual([{ label: "Quote reminders", before: "2 days, then 5 days", after: "1 day, then 3 days, then 7 days" }]);
  });

  it("always names money changes", () => {
    const after = structuredClone(base);
    after.discounts.maxPercent = 10;
    after.booking.deposit = { kind: "fixed", cents: 5000 };
    const lines = playbookChanges(base, after, { reviewAbove: "500", depositAmount: "75.00" });
    expect(lines).toContainEqual({ label: "Discount your team may give without asking", before: "0%", after: "10%" });
    expect(lines).toContainEqual({ label: "Deposit", before: "No deposit", after: "$75.00" });
    expect(lines).toContainEqual({ label: "Review quotes above", before: "No amount", after: "$500" });
  });
});
