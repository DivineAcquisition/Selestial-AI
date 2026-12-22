import { describe, expect, it } from "vitest";
import { CARE_ACTIONS } from "./care";
import { DISPATCH_ACTIONS } from "./dispatch";
import { MARKETING_ACTIONS } from "./marketing";
import { PROSPECTOR_ACTIONS } from "./prospector";
import { QUALITY_ACTIONS } from "./quality";
import { RETENTION_ACTIONS } from "./retention";
import { SALES_ACTIONS } from "./sales";

import { deadlineWords, resolveDeadline } from "./dates";
import { healthOf, mayMove, mayWork, resultAtDeadline } from "./lifecycle";
import { inScope, measure, newlyReady, RECRUITER_ACTIONS, weekdaysCovered, type CleanerFact } from "./recruiter";

const TZ = "America/New_York";
const DAY = 86_400_000;
// Saturday December 12, 2026, 7:55 pm in New York.
const NOW = Date.UTC(2026, 11, 13, 0, 55);

describe("lifecycle", () => {
  it("allows only the defined moves, and work only on the started revision", () => {
    expect(mayMove("draft", "active")).toBe(true);
    expect(mayMove("closed", "active")).toBe(false);
    expect(mayMove("paused", "active")).toBe(true);
    expect(mayWork({ state: "active", revision: 2, activated: { revision: 2 } }, 2)).toBe(true);
    expect(mayWork({ state: "active", revision: 3, activated: { revision: 3 } }, 2)).toBe(false);
    expect(mayWork({ state: "paused", revision: 2, activated: { revision: 2 } }, 2)).toBe(false);
  });

  it("says too early rather than guessing, and judges pace only when it can", () => {
    const start = 0;
    const end = 100 * DAY;
    expect(healthOf({ actual: 0, target: 3, startedAt: start, deadlineAt: end, now: 5 * DAY })).toBe("insufficient_data");
    expect(healthOf({ actual: 1, target: 3, startedAt: start, deadlineAt: end, now: 30 * DAY })).toBe("on_track");
    expect(healthOf({ actual: 1, target: 3, startedAt: start, deadlineAt: end, now: 60 * DAY })).toBe("at_risk");
    expect(healthOf({ actual: 0, target: 10, startedAt: start, deadlineAt: end, now: 60 * DAY })).toBe("behind");
    expect(healthOf({ actual: 3, target: 3, startedAt: start, deadlineAt: end, now: 60 * DAY })).toBe("achieved");
    expect(healthOf({ actual: 2, target: 3, startedAt: start, deadlineAt: end, now: 10 * DAY, blocked: true })).toBe("blocked");
  });

  it("closes a deadline as achieved, partly met, missed or unverified", () => {
    expect(resultAtDeadline({ actual: 3, target: 3, measured: true })).toBe("achieved");
    expect(resultAtDeadline({ actual: 2, target: 3, measured: true })).toBe("partially_met");
    expect(resultAtDeadline({ actual: 0, target: 3, measured: true })).toBe("missed");
    expect(resultAtDeadline({ actual: 0, target: 3, measured: false })).toBe("unverified");
  });
});

describe("dates on the company's clock", () => {
  it("resolves 'within 21 days' to the end of the 21st local day and shows it", () => {
    const at = resolveDeadline({ kind: "days", days: 21 }, NOW, TZ);
    expect(typeof at).toBe("number");
    expect(deadlineWords(at as number, TZ)).toBe("Jan 2, 2027");
  });

  it("resolves a date across a daylight-saving change and refuses bad or past dates", () => {
    const at = resolveDeadline({ kind: "date", date: "2027-03-21" }, NOW, TZ) as number;
    expect(deadlineWords(at, TZ)).toBe("Mar 21, 2027");
    // The end of March 21 in New York is 04:00 UTC on March 22 (EDT, UTC-4).
    expect(at).toBe(Date.UTC(2027, 2, 22, 4, 0));
    expect(resolveDeadline({ kind: "date", date: "2027-02-30" }, NOW, TZ)).toEqual({ error: "That date isn't valid." });
    expect(resolveDeadline({ kind: "date", date: "2026-12-01" }, NOW, TZ)).toEqual({ error: "That date has already passed." });
    expect(resolveDeadline({ kind: "days", days: 0 }, NOW, TZ)).toHaveProperty("error");
  });
});

describe("Recruiter measure", () => {
  const fact = (id: string, extra: Partial<CleanerFact> = {}): CleanerFact => ({ id, name: id, ready: true, zips: ["21201"], weekdays: [1, 2, 3], viaRecruiter: false, ...extra });
  const scope = { zips: ["21201"], minWeekdays: 3 };

  it("counts weekdays Monday to Friday only, once each", () => {
    expect(weekdaysCovered([0, 1, 1, 2, 6])).toBe(2);
  });

  it("keeps the area and availability the person chose", () => {
    expect(inScope(fact("a"), scope)).toEqual({ ok: true });
    expect(inScope(fact("b", { zips: ["90210"] }), scope)).toMatchObject({ ok: false });
    expect(inScope(fact("c", { weekdays: [1, 2] }), scope)).toMatchObject({ ok: false });
    expect(inScope(fact("d", { zips: ["21201-1234"] }), scope)).toEqual({ ok: true });
  });

  it("counts only cleaners ready now, in scope and not already ready at the start", () => {
    const m = measure([fact("base"), fact("new"), fact("far", { zips: ["90210"] }), fact("pending", { ready: false })], scope);
    expect(m.readyInScope.map((f) => f.id)).toEqual(["base", "new"]);
    expect(m.pipeline.map((f) => f.id)).toEqual(["pending"]);
    expect(newlyReady(m, ["base"]).map((f) => f.id)).toEqual(["new"]);
  });
});

describe("what work for an objective may do", () => {
  it("never includes Selestial's own actions, so it can't plan, start or change an objective, and never sets a price", () => {
    const all: readonly string[] = [...RECRUITER_ACTIONS, ...DISPATCH_ACTIONS, ...SALES_ACTIONS, ...RETENTION_ACTIONS, ...CARE_ACTIONS, ...QUALITY_ACTIONS, ...MARKETING_ACTIONS, ...PROSPECTOR_ACTIONS];
    expect(all.filter((action) => action.endsWith(".app_action"))).toEqual([]);
    // Prices and discounts stay with the company's approved pricing and with people.
    expect(all.filter((action) => /price|discount|refund|credit/.test(action))).toEqual([]);
  });
});

