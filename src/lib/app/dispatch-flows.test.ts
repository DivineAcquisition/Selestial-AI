import { describe, expect, it } from "vitest";

import { coverFlow, type CoverInputs } from "./dispatch-flows";
import { flowOrder, flowProblems, nextSteps } from "./workflow-graph";

const base: CoverInputs = { backupOfferWindowMinutes: 20, broadcastEnabled: false, broadcastSize: 3, levels: { cover: "execute", broadcast: "propose", urgentHire: "propose" } };
const titles = (input: CoverInputs) => flowOrder(coverFlow(input)).map((step) => step.title);
const step = (input: CoverInputs, id: string) => coverFlow(input).steps.find((entry) => entry.id === id);

describe("Dispatch's cover sequence", () => {
  it("is a sound workflow at every permission level", () => {
    for (const cover of [undefined, "off", "propose", "execute", "execute_and_report"]) {
      for (const urgentHire of ["off", "propose", "execute"]) {
        expect(flowProblems(coverFlow({ ...base, levels: { ...base.levels, cover, urgentHire } })), `${cover} / ${urgentHire}`).toEqual([]);
      }
    }
  });

  it("offers by itself when allowed, one cleaner at a time, with the company's answer window", () => {
    expect(titles(base)).toEqual(["A confirmed cleaner drops out", "Find who can take it", "Offer the place", "Comes to you", "Wait for an answer", "Waits for you", "Covered", "Stops"]);
    expect(step(base, "offer")?.summary).toBe("Texts one cleaner with a link to accept or decline. 20 minutes to answer.");
    expect(step(base, "offer")?.fixed).toBe("An offer never runs past the visit’s start time.");
  });

  it("goes back to find the next cleaner on a decline or no answer, and stops when someone fills it by hand", () => {
    expect(nextSteps(coverFlow(base), "wait").map((entry) => [entry.outcome, entry.step.title])).toEqual([
      ["Accepted", "Covered"],
      ["Declined or no answer", "Find who can take it"],
      ["Filled by hand or cancelled", "Stops"],
    ]);
    expect(step(base, "find")?.fixed).toContain("Anyone who declined or didn’t answer is not asked again.");
  });

  it("puts an approval before each offer when the permission is Propose", () => {
    const propose = { ...base, levels: { ...base.levels, cover: "propose" } };
    expect(titles(propose)).toContain("You approve the offer");
    expect(nextSteps(coverFlow(propose), "approve").map((entry) => entry.outcome)).toEqual(["You approve", "You skip them", "No decision in time"]);
    expect(nextSteps(coverFlow(propose), "approve").find((entry) => entry.outcome === "No decision in time")?.step.title).toBe("Held for you");
  });

  it("asks several cleaners at once only when switched on and both permissions let Dispatch act", () => {
    const on = { ...base, broadcastEnabled: true, levels: { ...base.levels, broadcast: "execute" } };
    expect(step(on, "offer")?.summary).toBe("Texts up to 3 cleaners at once with a link; the first to accept gets it. 20 minutes to answer.");
    // Switched on but the broadcast permission only proposes: one at a time.
    expect(step({ ...on, levels: { ...on.levels, broadcast: "propose" } }, "offer")?.summary).toMatch(/^Texts one cleaner/);
    // Switched on but cover itself is proposed: one at a time, as coverJob does.
    expect(step({ ...on, levels: { ...on.levels, cover: "propose" } }, "offer")?.summary).toMatch(/^Texts one cleaner/);
    // Allowed but switched off.
    expect(step({ ...on, broadcastEnabled: false }, "offer")?.summary).toMatch(/^Texts one cleaner/);
  });

  it("brings in Recruiter only when the urgent-hire permission lets Dispatch act", () => {
    expect(titles(base)).not.toContain("Recruiter looks for an urgent hire");
    const hire = { ...base, levels: { ...base.levels, urgentHire: "execute_and_report" } };
    expect(nextSteps(coverFlow(hire), "you").map((entry) => entry.step.title)).toEqual(["Recruiter looks for an urgent hire"]);
  });

  it("hands every drop-out to a person when Dispatch may not find cover", () => {
    expect(titles({ ...base, levels: { ...base.levels, cover: "off" } })).toEqual(["A confirmed cleaner drops out", "You find cover yourself", "Ends when you act"]);
  });

  describe("under the owner's callout rule", () => {
    const oak: CoverInputs = { ...base, backupOfferWindowMinutes: 5, rule: { withinHours: 24, maxAttempts: 3, careUpdate: true } };

    it("is a sound workflow at every permission level, with every combination of the rule", () => {
      for (const cover of ["off", "propose", "execute"]) {
        for (const rule of [null, { withinHours: 24, maxAttempts: 3, careUpdate: true }, { withinHours: null, maxAttempts: null, careUpdate: false }, { withinHours: 12, maxAttempts: null, careUpdate: true }]) {
          expect(flowProblems(coverFlow({ ...oak, rule, levels: { ...base.levels, cover } })), `${cover} / ${JSON.stringify(rule)}`).toEqual([]);
        }
      }
    });

    it("branches an earlier drop-out off to the regular offer", () => {
      expect(nextSteps(coverFlow(oak), "lost").map((entry) => [entry.outcome, entry.step.title])).toEqual([
        ["Within 24 hours of the visit", "Find who can take it"],
        ["Earlier than that", "Offered like any open visit"],
      ]);
    });

    it("alerts the owner after the asks, and has Care draft the update before the visit counts as covered", () => {
      expect(nextSteps(coverFlow(oak), "find").find((entry) => entry.step.id === "you")?.outcome).toBe("Nobody left to ask, or 3 cleaners asked");
      expect(step(oak, "you")?.title).toBe("Alerts you");
      expect(nextSteps(coverFlow(oak), "wait")[0]).toMatchObject({ outcome: "Accepted", step: { id: "care" } });
      expect(nextSteps(coverFlow(oak), "care").map((entry) => entry.step.id)).toEqual(["covered"]);
      expect(step(oak, "care")?.fixed).toContain("Never sent without a person.");
      expect(step(oak, "offer")?.summary).toBe("Texts one cleaner with a link to accept or decline. 5 minutes to answer.");
    });

    it("asks someone who has cleaned this home first, as coverJob does under the rule", () => {
      expect(step(oak, "find")?.summary).toBe("The customer’s usual cleaner first, then who has cleaned this home, then who has cleaned for this customer, then the lighter day.");
      expect(step(base, "find")?.summary).toBe("The customer’s usual cleaner first, then who has cleaned for them before, then the lighter day.");
    });

    it("looks exactly as before with no rule", () => {
      expect(coverFlow({ ...base, rule: null })).toEqual(coverFlow(base));
    });
  });
});
