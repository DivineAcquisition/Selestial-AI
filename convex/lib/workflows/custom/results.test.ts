/** What each number in a workflow's results counts, and what it leaves out. */
import { describe, expect, it } from "vitest";

import { draftingOf, resultsOf, writingKey, writingRunOf, type RunFacts } from "./results";

const run = (recordId: string, status: RunFacts["status"], more: Partial<RunFacts> = {}): RunFacts => ({ recordId, revision: 1, status, words: "Finished", record: { kind: "application", id: recordId, label: recordId }, state: { messages: 0 }, ...more });

describe("A workflow's results", () => {
  it("counts a record once however many times it went through, and its outcome once", () => {
    const out = resultsOf([run("a", "completed", { goal: true }), run("a", "stopped", { goal: true }), run("b", "completed", { goal: false })]);
    expect(out).toMatchObject({ entered: 2, starts: 3, worked: { label: "Finished applying", reached: 1, of: 2 } });
  });

  it("leaves out of the outcome anyone who was there already, is still inside, or whose record couldn't be read", () => {
    const out = resultsOf([run("a", "completed", { goal: true, goalBefore: true }), run("b", "active"), run("c", "needs_person"), run("d", "completed"), run("e", "stopped", { goal: false })]);
    expect(out.worked).toEqual({ label: "Finished applying", reached: 0, of: 1 });
    expect(out).toMatchObject({ inside: 2, needsPerson: 1 });
  });

  it("keeps skipped records apart, with why", () => {
    const out = resultsOf([run("a", "skipped", { words: "“Other” has this one" }), run("b", "skipped", { words: "“Other” has this one" }), run("c", "completed")]);
    expect(out).toMatchObject({ entered: 1, starts: 1, skipped: 2, skippedWhy: [{ words: "“Other” has this one", records: 2 }] });
  });

  it("puts the same reason at different times together", () => {
    const out = resultsOf([run("a", "stopped", { words: "They submitted the application at 9:57 am" }), run("b", "stopped", { words: "They submitted the application at 4:12 pm" }), run("c", "stopped", { words: "The role closed" })]);
    expect(out.stoppedWhy).toEqual([
      { words: "They submitted the application", records: 2 },
      { words: "The role closed", records: 1 },
    ]);
  });

  it("adds up what happened, with sent and delivered apart", () => {
    const out = resultsOf([run("a", "completed", { state: { messages: 2 }, tally: { delivered: 1, uncertain: 1, waits: 2, credits: 3 } }), run("b", "completed", { state: { messages: 1 }, tally: { asked: 2, approved: 1, declined: 1, failed: 1, people: 1 } })]);
    expect(out).toMatchObject({ sent: 3, delivered: 1, uncertain: 1, waits: 2, credits: 3, asked: 2, approved: 1, declined: 1, failed: 1, people: 1 });
  });

  it("claims no outcome for work that has none", () => {
    expect(resultsOf([{ ...run("a", "completed"), record: { kind: "visit", id: "a", label: "a" } }]).worked).toBeNull();
    expect(resultsOf([])).toMatchObject({ entered: 0, worked: null });
  });

  it("times the first test that passed", () => {
    expect(draftingOf({ createdAt: 1000 }, [{ passed: false, at: 2000 }, { passed: true, at: 9000 }, { passed: true, at: 5000 }], 2)).toEqual({ tests: 3, failed: 1, publishes: 2, firstPassMs: 4000 });
    expect(draftingOf({ createdAt: 1000 }, [{ passed: false, at: 2000 }], 0).firstPassMs).toBeNull();
  });

  it("finds the run a charge for AI's words belongs to, and nothing else", () => {
    expect(writingRunOf(writingKey("run123", "step:1:2"))).toBe("run123");
    expect(writingRunOf("follow-up:run123")).toBe("");
  });
});
