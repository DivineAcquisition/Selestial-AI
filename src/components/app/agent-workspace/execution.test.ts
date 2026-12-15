import { describe, expect, it } from "vitest";

import { executionSteps, phaseOf, preparesWork, progressWords, requestWords, type RunLike } from "./execution";

const tool = (id: string, title: string, decision: string, approval: { status: string } | null = null) => ({
  id,
  kind: "tool",
  decision,
  words: { title, detail: null },
  tool: "t_" + id,
  approval,
});
const model = (id: string, asked: string[]) => ({ id, kind: "model", decision: null, words: null, asked, approval: null });

describe("execution plan", () => {
  it("lists returned actions, then the one running and the ones still asked for", () => {
    const run: RunLike = {
      id: "r",
      status: "running",
      steps: [
        model("m1", ["Looking up roles"]),
        tool("a", "Looked up roles", "read"),
        model("m2", ["Saving the draft", "Adding a question", "Publishing the form"]),
        tool("b", "Saved the draft", "executed"),
      ],
    };
    expect(executionSteps(run).map((s) => [s.label, s.state])).toEqual([
      ["Looked up roles", "done"],
      ["Saved the draft", "done"],
      ["Adding a question", "working"],
      ["Publishing the form", "pending"],
    ]);
    expect(progressWords(executionSteps(run))).toBe("2 of 4 done");
  });

  it("shows an approval as waiting until it is decided, and a skipped one as not counted", () => {
    const waiting: RunLike = { id: "r", status: "waiting_approval", steps: [model("m", ["Publishing"]), tool("p", "Publish the form", "proposed", { status: "pending" })] };
    expect(executionSteps(waiting).map((s) => s.state)).toEqual(["approval"]);
    expect(phaseOf(waiting, false)).toBe("awaiting_approval");
    const skipped: RunLike = { ...waiting, status: "done", steps: [tool("p", "Publish the form", "proposed", { status: "skipped" }), tool("q", "Saved", "executed")] };
    expect(executionSteps(skipped).map((s) => s.state)).toEqual(["skipped", "done"]);
    expect(progressWords(executionSteps(skipped))).toBe("1 step done");
  });

  it("never shows asked actions once the run is over, and leaves out repeats", () => {
    const run: RunLike = { id: "r", status: "failed", steps: [model("m", ["Saving", "Sending"]), tool("a", "Saved", "repeated"), tool("b", "Send", "error")] };
    expect(executionSteps(run).map((s) => [s.label, s.state])).toEqual([["Send", "blocked"]]);
    expect(phaseOf(run, true)).toBe("failed");
  });

  it("opens the preview only for work that changed or prepared something", () => {
    expect(preparesWork({ id: "r", status: "running", steps: [tool("a", "Looked up", "read")] })).toBe(false);
    expect(preparesWork({ id: "r", status: "running", steps: [tool("a", "Saved", "executed")] })).toBe(true);
    expect(preparesWork(null)).toBe(false);
  });

  it("names the phase from the run and the output on screen", () => {
    const base = { id: "r", steps: [] };
    expect(phaseOf(null, false)).toBe("resting");
    expect(phaseOf(null, true)).toBe("reviewing");
    expect(phaseOf({ ...base, status: "queued" }, false)).toBe("generating");
    expect(phaseOf({ ...base, status: "running" }, true)).toBe("updating");
    expect(phaseOf({ ...base, status: "done" }, false)).toBe("completed");
    expect(phaseOf({ ...base, status: "done" }, true)).toBe("reviewing");
    expect(phaseOf({ ...base, status: "stopped" }, true)).toBe("stopped");
  });

  it("shortens the request to its first line", () => {
    expect(requestWords("Create an application\nfor weekends")).toBe("Create an application");
    expect(requestWords("x".repeat(100), 10)).toBe("xxxxxxxxx…");
    expect(requestWords("  ")).toBeNull();
  });
});
