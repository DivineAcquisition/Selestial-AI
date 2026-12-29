import { describe, expect, it } from "vitest";

import { countSegments } from "../messagingBilling/segments";
import type { FinanceMessageStage } from "./schema";
import { emailFor, textFor, type TemplateInput } from "./templates";

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 2, 20);
const input = (daysLate: number, more: Partial<TemplateInput> = {}): TemplateInput => ({ company: "Alpha Cleaning", customer: "Dana Lee", invoice: { number: "INV-1", memo: undefined }, requestedCents: 18000, totalCents: 18000, restCents: 0, deposit: false, dueWords: "Friday, Mar 19", forWhat: "deep clean", now: NOW, dueAt: NOW - daysLate * DAY, ...more });

describe("payment texts", () => {
  it("say who it is from and which clean it is for, and get firmer without getting rude", () => {
    const said = (["overdue_1", "overdue_7", "overdue_14"] as FinanceMessageStage[]).map((stage, i) => textFor(stage, input([1, 7, 14][i])));
    expect(said).toEqual([
      "Hi Dana, it's Alpha Cleaning. Quick note that $180.00 for your deep clean (INV-1) was due yesterday. It's easy to miss, so here's the link. {link} Already paid, or have a question? Just reply. Reply STOP to stop texts.",
      "Hi Dana, it's Alpha Cleaning. A reminder that $180.00 for your deep clean (INV-1) is 7 days past due. Could you take care of it this week? {link} Already paid, or have a question? Just reply. Reply STOP to stop texts.",
      "Hi Dana, it's Alpha Cleaning. We still need payment: $180.00 for your deep clean (INV-1) is 14 days past due. Please pay it now, or reply so we can sort it out. {link} Already paid, or have a question? Just reply. Reply STOP to stop texts.",
    ]);
    for (const text of said) {
      expect(text).not.toMatch(/fee|penalt|collections|final|legal/i);
      expect(countSegments(text.replace("{link}", `https://link.selestial.io/pay/${"a".repeat(66)}`)).segments).toBeLessThanOrEqual(3);
    }
  });

  it("come from the assistant's name when the Owner gave it one", () => {
    expect(textFor("overdue_1", input(1, { assistant: "Jess" }))).toMatch(/^Hi Dana, it's Jess with Alpha Cleaning\. Quick note/);
    expect(emailFor("overdue_1", input(1, { assistant: "Jess" })).body).not.toContain("Jess");
  });

  it("still read right without a name, a due date or what it is for", () => {
    const bare = input(0, { customer: "+15125550188", dueAt: null, dueWords: null, forWhat: null });
    expect(textFor("invoice", bare)).toBe("Hi there, it's Alpha Cleaning. Here's your invoice, $180.00, for INV-1. View and pay: {link} Reply STOP to stop texts.");
    expect(textFor("manual", bare)).toBe("Hi there, it's Alpha Cleaning. $180.00 for INV-1 is ready to pay: {link} Already paid? Please ignore this. Reply STOP to stop texts.");
    expect(textFor("invoice", input(0, { deposit: true, requestedCents: 5000 }))).toContain("Here's the $50.00 deposit for your deep clean (INV-1), due Friday, Mar 19.");
    expect(emailFor("overdue_7", input(7)).body).toContain("A reminder that $180.00 for INV-1 for deep clean is 7 days past due. Could you take care of it this week?");
  });
});
