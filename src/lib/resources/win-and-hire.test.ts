import { describe, expect, it } from "vitest";

import { pricing } from "../../../convex/lib/chat/pricing";
import { protectedWording } from "../../../convex/lib/recruiter/fairness";
import { SALES_DEFAULTS } from "../../../convex/lib/sales/settings";
import { BID_EXAMPLE, BID_FIELD, BID_FIELDS, bidFor, bidText, bidWorking, visitsAMonth, type BidForm } from "./bid";
import { dayAfter, FOLLOW_UPS, followUpText, NO_QUOTE_BLANKS, quoteFilled, REPLIES } from "./follow-up";
import { interviewText, LEAVE_OUT, QUESTIONS } from "./interview";

const bid = (over: Partial<BidForm> = {}) => bidFor({ ...BID_EXAMPLE, ...over }).answer!;

describe("the commercial bid calculator", () => {
  it("matches the worked example, done by hand", () => {
    // 5 a week × 52 ÷ 12 = 21.67 visits. 2 × 3 h × 21.67 = 130 paid hours × $22.00 = $2,860.
    // + $120 supplies + $150 driving + $300 bills = $3,430. ÷ 0.8 = $4,287.50, rounded up to $4,290.
    const a = bid();
    expect(a.laborHours).toBeCloseTo(130, 6);
    expect(bidWorking(a).map((line) => line.cents)).toEqual([286000, 15000, 12000, 30000]);
    expect(a.totalCostCents).toBe(343000);
    expect(a.priceCents).toBe(429000);
    expect(a.profitCents).toBe(86000);
    expect(a.marginPercent).toBe(20);
    expect(a.perVisitCents).toBe(19800);
    // $4,290 ÷ 8,000 sq ft = 53.6¢. 8,000 ÷ 6 person-hours = 1,333 sq ft each hour.
    expect(a.area).toEqual({ feet: 8000, perFootCents: 53.6, feetPerPersonHour: 1333 });
  });

  it("averages visits over the year, never four weeks a month", () => {
    expect(visitsAMonth(5) * 12).toBeCloseTo(260, 9);
    expect(visitsAMonth(1)).toBeCloseTo(4.333, 3);
  });

  it("is the product's own calculator", () => {
    const same = pricing({ laborHours: 130, laborCostPerHourCents: 2200, suppliesCents: 12000, travelCents: 0, otherDirectCents: 15000, overheadPerVisitCents: 30000, targetMarginPercent: 20, roundToCents: 500 });
    expect(bid().priceCents).toBe(same.priceAtMarginCents);
    expect(bid().totalCostCents).toBe(same.totalCostCents);
  });

  it("works without a size, and refuses what can't be", () => {
    expect(bid({ area: "" }).area).toBeNull();
    for (const [field, text] of [["people", "0"], ["people", "1.5"], ["hours", "25"], ["visits", "0"], ["margin", "100"], ["pay", "free"], ["supplies", ""]] as const) {
      const out = bidFor({ ...BID_EXAMPLE, [field]: text });
      expect(out.answer, `${field}=${text}`).toBeNull();
      expect(out.errors[field], `${field}=${text}`).toMatch(/^(Type|Fill)/);
    }
    // More than the shared calculator prices at once: said in words, never thrown.
    expect(bidFor({ ...BID_EXAMPLE, people: "60", hours: "24", visits: "21" })).toMatchObject({ answer: null, errors: { hours: expect.stringContaining("10,000") } });
  });

  it("stays a real amount at every limit", () => {
    for (const edge of ["min", "max"] as const) {
      const form = Object.fromEntries(BID_FIELDS.map((field) => [field, String(BID_FIELD[field].kind === "money" ? BID_FIELD[field][edge] / 100 : BID_FIELD[field][edge])])) as BidForm;
      const out = bidFor(edge === "max" ? { ...form, people: "10", visits: "7" } : form);
      expect(out.answer!.priceCents).toBeGreaterThanOrEqual(out.answer!.totalCostCents);
      expect(bidText(out.answer!, form.margin)).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
});

describe("the interview questions", () => {
  it("pass the product's own fair-hiring check, and so do the ones to ask instead", () => {
    for (const text of [...QUESTIONS.flatMap((question) => [question.ask, question.good, question.listen]), ...LEAVE_OUT.map((row) => row.instead)]) expect(protectedWording(text), text).toBeNull();
  });

  it("gives every question an answer to listen for, once", () => {
    expect(QUESTIONS).toHaveLength(8);
    expect(new Set(QUESTIONS.map((question) => question.id)).size).toBe(8);
    for (const question of QUESTIONS) expect(question.ask).toMatch(/[?.]$/);
    expect(interviewText()).toContain("8. A customer offers you cash");
  });
});

describe("the follow-up texts", () => {
  it("start on the days the product starts with", () => {
    // Each wait counts from the reminder before it.
    let day = 0;
    expect(FOLLOW_UPS.slice(1).map((step) => step.day)).toEqual(SALES_DEFAULTS.followUp.quoteHours.map((hours) => (day += hours / 24)));
  });

  it("each leave the customer something to answer, and fill in cleanly", () => {
    const blanks = { customer: "Alex", company: "Bright Oak", service: "deep clean", price: "$205" };
    expect(quoteFilled(FOLLOW_UPS[0].text, blanks)).toBe("Hi Alex, it’s Bright Oak. Your deep clean is $205. That includes everything we talked about. Would mornings or afternoons suit you better?");
    for (const step of [...FOLLOW_UPS, ...REPLIES]) {
      expect(quoteFilled(step.text, NO_QUOTE_BLANKS)).not.toMatch(/[{}]|undefined/);
      expect(step.text).not.toMatch(/just checking in|last chance|act now|limited time/i);
    }
    for (const step of FOLLOW_UPS.slice(0, 3)) expect(step.text, step.id).toContain("?");
  });

  it("counts days on the calendar, across months, years and clock changes", () => {
    expect(dayAfter("2026-12-28", 5)).toEqual({ weekday: "Saturday", date: "January 2", dayOfMonth: 2 });
    expect(dayAfter("2028-02-27", 2)).toEqual({ weekday: "Tuesday", date: "February 29", dayOfMonth: 29 });
    expect(dayAfter("2026-03-07", 2)?.weekday).toBe("Monday");
    for (const bad of ["", "2026-02-30", "tomorrow", "2026-1-5"]) expect(dayAfter(bad, 2), bad).toBeNull();
    expect(followUpText(NO_QUOTE_BLANKS, "2026-12-28")).toContain("Day 1 (Tuesday, December 29): Check it arrived");
    expect(followUpText(NO_QUOTE_BLANKS, "")).toContain("Day 1: Check it arrived");
  });
});
