import { expect, it } from "vitest";

import { HOLD_STATES } from "../finance/holdRules";
import { defaultDefinition } from "./definition";
import { AFTER_VISIT, AFTER_VISIT_HELD, nextStepsFor } from "./nextSteps";

const steps = defaultDefinition("residential").content.nextSteps;
const after = (hold: Parameters<typeof nextStepsFor>[1], from = steps) => nextStepsFor(from, hold).find((s) => s.id === "after")!.body;

it("says invoiced until the box is ticked, and collected from the hold once it is", () => {
  expect(after({})).toBe(AFTER_VISIT);
  expect(after({ agreed: false })).toBe(AFTER_VISIT);
  expect(after({ agreed: true })).toBe(AFTER_VISIT_HELD);
  // The other steps are nobody's business here.
  expect(nextStepsFor(steps, { agreed: true }).filter((s) => s.id !== "after")).toEqual(steps.filter((s) => s.id !== "after"));
});

it("follows the hold itself after booking: one that was refused, ended or taken back is no way to be paid", () => {
  const collected = HOLD_STATES.filter((state) => after({ state, agreed: true }) === AFTER_VISIT_HELD);
  expect(collected).toEqual(["scheduled", "authorizing", "authorized", "expiring", "capture_pending"]);
});

it("never changes a company's own words", () => {
  const own = steps.map((s) => (s.id === "after" ? { ...s, body: "We send your invoice the same evening." } : s));
  expect(after({ agreed: true }, own)).toBe("We send your invoice the same evening.");
});
