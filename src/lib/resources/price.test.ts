import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { priceCheck, pricing } from "../../../convex/lib/chat/pricing";

import { centsFrom, readSpec } from "./numbers";
import { EXAMPLE, FIELD, PRICE_FIELDS, priceFor, priceText, workingFor, type PriceForm } from "./price";

const answer = (over: Partial<PriceForm> = {}) => priceFor({ ...EXAMPLE, ...over }).answer!;

describe("the public price calculator", () => {
  it("matches the worked example, done by hand", () => {
    // Pay $20 + 10% = $22.00. Cleaning: 2 × 2.5 = 5 paid hours × $22 = $110.00. Drive: 2 × 20 min = 40 min × $22/h = $14.67, + $6 = $20.67.
    // Direct: 110 + 6 + 20.67 = $136.67. + $25 bills = $161.67. ÷ 0.8 = $202.09, rounded up to $205.
    const a = answer();
    expect(a.loadedHourCents).toBe(2200);
    expect(workingFor(a).map((line) => line.cents)).toEqual([11000, 2067, 600, 2500]);
    expect(a.result.totalCostCents).toBe(16167);
    expect(a.priceCents).toBe(20500);
    expect(a.profitCents).toBe(4333);
    expect(a.marginPercent).toBe(21.1);
    expect(a.perPersonHourCents).toBe(4100);
    expect(a.perClockHourCents).toBe(8200);
    // At $180 today: $18.33 left, 10.2%.
    expect(a.current).toEqual({ priceCents: 18000, profitCents: 1833, marginPercent: 10.2, markupPercent: 11.3 });
  });

  it("prices one person on their own, with nothing else to pay for", () => {
    const a = answer({ people: "1", hours: "3", pay: "25", payroll: "0", driveMinutes: "0", driveCost: "0", supplies: "0", overhead: "0", margin: "0", current: "" });
    expect(a.priceCents).toBe(7500);
    expect(a.profitCents).toBe(0);
    expect(a.current).toBeNull();
  });

  it("says so when today's price loses money", () => {
    const a = answer({ current: "150" });
    expect(a.current?.profitCents).toBe(-1167);
    expect(priceText(a, "20")).toContain("a loss of $11.67");
  });

  it("is the product's own calculator, not a second one", () => {
    const a = answer();
    const same = pricing({ crewSize: 2, elapsedHours: 2.5, laborCostPerHourCents: 2200, suppliesCents: 600, travelCents: 2067, overheadPerVisitCents: 2500, targetMarginPercent: 20, roundToCents: 500 });
    expect(a.result).toEqual(same);
    expect(same.checks[0]).toMatchObject(priceCheck(same.totalCostCents, same.checks[0].priceCents));
    // Safe to run in a browser: the shared file imports nothing.
    expect(readFileSync(join(process.cwd(), "convex/lib/chat/pricing.ts"), "utf8")).not.toMatch(/^\s*import\b|process\.env/m);
  });

  it("reads money to the cent and refuses what isn't money", () => {
    for (const [text, cents] of [["25", 2500], ["$1,250.50", 125050], ["0.1", 10], [".5", 50], ["19.99", 1999]] as const) expect(centsFrom(text), text).toBe(cents);
    for (const text of ["", "-5", "1e3", "12.345", "1,2", "abc", "$", ".", "NaN", "Infinity"]) expect(centsFrom(text), text).toBeNull();
  });

  it("never shows a price for an impossible answer, and says what to type", () => {
    for (const [field, text] of [["people", "0"], ["people", "1.5"], ["people", "21"], ["hours", "0"], ["hours", "-2"], ["pay", "0"], ["margin", "100"], ["margin", "95"], ["payroll", "101"], ["driveMinutes", "x"], ["supplies", ""]] as const) {
      const out = priceFor({ ...EXAMPLE, [field]: text });
      expect(out.answer, `${field}=${text}`).toBeNull();
      expect(out.errors[field], `${field}=${text}`).toMatch(/^(Type|Fill)/);
    }
    // Today's price is optional: a bad one is named and the price still stands.
    const odd = priceFor({ ...EXAMPLE, current: "lots" });
    expect(odd.answer?.priceCents).toBe(20500);
    expect(odd.errors.current).toBeTruthy();
  });

  it("stays a real amount at every limit", () => {
    for (const edge of ["min", "max"] as const) {
      const form = Object.fromEntries(PRICE_FIELDS.map((field) => [field, String(FIELD[field].kind === "money" ? FIELD[field][edge] / 100 : FIELD[field][edge])])) as PriceForm;
      for (const field of PRICE_FIELDS) expect(readSpec(FIELD[field], form[field]).error, `${field} ${edge}`).toBeNull();
      const a = priceFor(form).answer!;
      expect(Number.isFinite(a.priceCents) && a.priceCents >= a.result.totalCostCents).toBe(true);
      expect(priceText(a, form.margin)).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
});
