import { describe, expect, it } from "vitest";

import { applyEdits, canMove, EMPTY, startFrom, type Edit } from "./edit";
import { nextCrossing } from "./engine";
import { COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER } from "./fixtures";
import { definitionKey, stepById, type Definition } from "./types";

const draft = (definition: Definition) => ({ name: "Test", definition });
const run = (definition: Definition, edits: Edit[], locked: string[] = []) => applyEdits(draft(definition), edits, locked);
const ok = (definition: Definition, edits: Edit[], locked: string[] = []) => {
  const out = run(definition, edits, locked);
  if (!out.ok) throw new Error(out.problem);
  return out.draft.definition;
};
const refused = (definition: Definition, edits: Edit[], locked: string[] = []) => {
  const out = run(definition, edits, locked);
  if (out.ok) throw new Error("It was allowed.");
  return out;
};

describe("changing a draft", () => {
  it("adds a step on a connection and leads on from it", () => {
    const next = ok(RECRUITER_REMINDER, [{ op: "add_step", step: { id: "tell", kind: "action", action: "team.open_task", inputs: { title: "Look", note: "Look", due_hours: 24 }, control: "automatic", next: null, onFailure: "person" }, after: "remind" }]);
    expect(stepById(next, "remind")).toMatchObject({ next: "tell" });
    expect(stepById(next, "tell")).toMatchObject({ next: "done" });
  });

  it("removes a step and joins what was around it", () => {
    const next = ok(COMMERCIAL_FOLLOW_UP, [{ op: "remove_step", stepId: "wait2" }]);
    expect(stepById(next, "first")).toMatchObject({ next: "second" });
  });

  it("removes the first step and starts at the next", () => {
    expect(ok(COMMERCIAL_FOLLOW_UP, [{ op: "remove_step", stepId: "wait1" }]).start).toBe("first");
  });

  it("applies all of the changes or none", () => {
    const out = refused(RECRUITER_REMINDER, [{ op: "rename", name: "Renamed" }, { op: "remove_step", stepId: "nope" }]);
    expect(out.at).toBe(1);
    expect(out.problem).toContain("nope");
  });

  it("refuses an action Selestial doesn't have, one a person decides, and one for another record", () => {
    const step = (action: string): Edit => ({ op: "add_step", step: { id: "x", kind: "action", action, control: "automatic", next: null, onFailure: "person" } });
    expect(refused(RECRUITER_REMINDER, [step("sales.send_wire_transfer")]).problem).toContain("doesn't have an action");
    expect(refused(RECRUITER_REMINDER, [step("recruiter.decide")]).problem).toContain("Only a person makes hiring decisions");
    expect(refused(COMMERCIAL_FOLLOW_UP, [step("sales.change_price")]).problem).toContain("never change a price");
    expect(refused(RECRUITER_REMINDER, [step("dispatch.find_cover")]).problem).toContain("call-outs");
  });

  it("refuses a setting the action doesn't have, and a fact Selestial doesn't know", () => {
    expect(refused(COMMERCIAL_FOLLOW_UP, [{ op: "edit_step", stepId: "call", inputs: { shell: "rm -rf" } }]).problem).toContain("isn't a setting");
    expect(refused(RECRUITER_REMINDER, [{ op: "edit_step", stepId: "ready", when: { match: "all", conditions: [{ fact: "credit_score", op: "at_least", value: 700 }] } }]).problem).toContain("isn't something Selestial knows");
  });

  it("keeps a locked step as it was, whoever's edit it hides in", () => {
    expect(refused(COMMERCIAL_FOLLOW_UP, [{ op: "edit_step", stepId: "first", approvalOverCents: 9_000_00 }], ["first"]).problem).toContain("locked");
    expect(refused(COMMERCIAL_FOLLOW_UP, [{ op: "remove_step", stepId: "first" }], ["first"]).problem).toContain("locked");
    const swapped: Definition = { ...COMMERCIAL_FOLLOW_UP, steps: COMMERCIAL_FOLLOW_UP.steps.map((step) => (step.id === "first" && step.kind === "action" ? { ...step, approvalOver: undefined } : step)) };
    expect(refused(COMMERCIAL_FOLLOW_UP, [{ op: "replace", definition: swapped }], ["first"]).problem).toContain("locked");
    // What leads to a locked step may change.
    expect(run(COMMERCIAL_FOLLOW_UP, [{ op: "edit_step", stepId: "wait1", wait: { amount: 2, unit: "days" } }], ["first"]).ok).toBe(true);
  });

  it("moves a step up and down a straight run, and says when it can't", () => {
    const next = ok(COMMERCIAL_FOLLOW_UP, [{ op: "move_step", stepId: "wait2", direction: "up" }]);
    expect(stepById(next, "wait1")).toMatchObject({ next: "wait2" });
    expect(stepById(next, "wait2")).toMatchObject({ next: "first" });
    expect(stepById(next, "first")).toMatchObject({ next: "second" });
    expect(canMove(COMMERCIAL_FOLLOW_UP, "call", "up")).toBe(false);
    expect(definitionKey(ok(next, [{ op: "move_step", stepId: "wait2", direction: "down" }]))).toBe(definitionKey(COMMERCIAL_FOLLOW_UP));
  });

  it("keeps an option's connection when its words change", () => {
    const start = ok(startFrom("quote_sent"), [
      { op: "add_step", step: { id: "end", kind: "end", outcome: "done" } },
      { op: "add_step", step: { id: "pick", kind: "choose", options: [{ id: "big", label: "Big", when: { match: "all", conditions: [{ fact: "amount", op: "at_least", value: 100_00 }] }, next: "end" }], otherwise: "end" } },
    ]);
    const next = ok(start, [{ op: "edit_step", stepId: "pick", options: [{ id: "big", label: "Large jobs", when: { match: "all", conditions: [{ fact: "amount", op: "at_least", value: 500_00 }] } }, { id: "small", label: "Small", when: { match: "all", conditions: [{ fact: "amount", op: "less_than", value: 100_00 }] } }] }]);
    expect(stepById(next, "pick")).toMatchObject({ options: [{ id: "big", label: "Large jobs", next: "end" }, { id: "small", next: null }] });
  });

  it("won't change what starts it while a step only makes sense for the old record", () => {
    expect(refused(RECRUITER_REMINDER, [{ op: "set_trigger", key: "quote_sent" }]).problem).toContain("Change or remove that step first");
    expect(ok(EMPTY, [{ op: "set_trigger", key: "quote_sent" }]).settings.stopWhen).toContain("replied");
  });
});

describe("facts that count hours and days", () => {
  it("wakes a wait when the count crosses the value, not at its latest", () => {
    const now = Date.UTC(2027, 0, 4, 15);
    const group = { match: "all" as const, conditions: [{ fact: "hours_until", op: "at_most" as const, value: 24 }] };
    expect(nextCrossing(group, "visit", { hours_until: 72 }, now)).toBe(now + 48 * 3_600_000);
    expect(nextCrossing(group, "visit", { hours_until: 10 }, now)).toBe(Infinity);
    expect(nextCrossing(group, "visit", { hours_until: null }, now)).toBe(Infinity);
    expect(nextCrossing({ match: "any", conditions: [{ fact: "days_since_visit", op: "at_least", value: 30 }] }, "client", { days_since_visit: 28 }, now)).toBe(now + 2 * 86_400_000);
  });
});
