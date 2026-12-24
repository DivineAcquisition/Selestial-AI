/** One reading of ad spend from two tables: counted once, conflicts said, missing never zero (lib/growth/spend.ts). */
import { describe, expect, test } from "vitest";

import { ownershipMatrix } from "./ownership";
import { DEFAULT_SETTINGS } from "./policy";
import { readSpend } from "./spend";

const DEC = { from: Date.UTC(2026, 11, 1), to: Date.UTC(2027, 0, 1) };
const entry = (extra: object = {}) => ({ channel: "meta", periodStart: DEC.from, periodEnd: Date.UTC(2026, 11, 15), amountCents: 50_000, currency: "USD", source: "manual" as const, ...extra });
const monthly = (amountCents: number) => [{ month: "2026-12", amountCents, currency: "usd" }];

describe("ad spend from both tables", () => {
  test("nothing entered is null and said, never zero", () => {
    expect(readSpend([], [], DEC)).toMatchObject({ usdCents: null, source: "none", conflict: false, notes: [expect.stringContaining("No ad spend")] });
  });
  test("the older monthly figure still counts when the ledger has no Meta entry for the month", () => {
    expect(readSpend([], monthly(80_000), DEC)).toMatchObject({ usdCents: 80_000, source: "monthly_figure" });
    expect(readSpend([entry({ channel: "google", amountCents: 10_000 })], monthly(80_000), DEC)).toMatchObject({ usdCents: 90_000, source: "both" });
  });
  test("the same month in both is counted once, and a difference is a conflict", () => {
    expect(readSpend([entry()], monthly(50_000), DEC)).toMatchObject({ usdCents: 50_000, conflict: false });
    const reading = readSpend([entry()], monthly(80_000), DEC);
    expect(reading).toMatchObject({ usdCents: 50_000, conflict: true });
    expect(reading.notes.join(" ")).toContain("800.00 USD");
  });
  test("overlapping entries, and hand-entered beside Meta's own, are flagged", () => {
    expect(readSpend([entry(), entry()], [], DEC).conflict).toBe(true);
    expect(readSpend([entry(), entry({ source: "meta_api" })], [], DEC).notes.join(" ")).toContain("read from Meta");
    expect(readSpend([entry(), entry({ periodStart: Date.UTC(2026, 11, 16), periodEnd: Date.UTC(2026, 11, 31) })], [], DEC).conflict).toBe(false);
  });
  test("currencies are never added together", () => {
    expect(readSpend([entry(), entry({ channel: "google", currency: "CAD" })], [], DEC)).toMatchObject({ usdCents: 50_000, byCurrency: { USD: 50_000, CAD: 50_000 } });
  });
});

describe("one owner for each message", () => {
  const today = { ghlOn: true, demoLive: false, demoSteps: ["prep", "no_show", "recap"], growthLive: false, liveTriggers: ["no_show"] };
  const row = (facts: typeof today, moment: string) => ownershipMatrix(facts).find((r) => r.moment === moment)!;
  test("with Growth in dry run and the demo follow-up off, nothing is live twice", () => {
    expect(ownershipMatrix(today).every((r) => r.state === "one_owner")).toBe(true);
    expect(row(today, "no_show").owner).toBe("GoHighLevel");
    expect(row(today, "confirmation").owner).toBe("Cal.com");
  });
  test("a second live sender for the same moment is named", () => {
    expect(row({ ...today, growthLive: true }, "no_show")).toMatchObject({ state: "possible_duplicate", alsoLive: ["Growth journeys"] });
    expect(row({ ...today, demoLive: true }, "pre_call")).toMatchObject({ state: "possible_duplicate", alsoLive: ["Demo follow-up"] });
  });
  test("a step nobody sends is not shown as covered", () => {
    expect(row({ ...today, ghlOn: false }, "checkout")).toMatchObject({ state: "nobody" });
  });
});

describe("GoHighLevel", () => {
  test("is retired unless staff turn it back on, so what it used to send has nobody until something here is live", () => {
    expect(DEFAULT_SETTINGS.ghl).toBe("retired");
    const facts = { ghlOn: DEFAULT_SETTINGS.ghl !== "retired", demoLive: false, demoSteps: ["prep", "no_show", "recap"], growthLive: false, liveTriggers: [] };
    const state = (over: Partial<typeof facts>, moment: string) => ownershipMatrix({ ...facts, ...over }).find((r) => r.moment === moment)!;
    expect(state({}, "pre_call")).toMatchObject({ state: "nobody" });
    expect(state({}, "confirmation")).toMatchObject({ owner: "Cal.com", state: "one_owner" });
    expect(state({ demoLive: true }, "pre_call")).toMatchObject({ owner: "Demo follow-up", state: "one_owner" });
  });
});
