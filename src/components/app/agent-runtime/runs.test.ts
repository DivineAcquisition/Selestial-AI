import { describe, expect, it } from "vitest";

import { runOutcome, stepMark } from "@/components/app/agent-runtime/runs";

const tool = (decision: string | null) => ({ kind: "tool", decision, approvalId: null }) as unknown as Parameters<typeof stepMark>[0];

describe("a step on the timeline", () => {
  it("tells what was looked at, done, proposed and stopped apart", () => {
    expect(["read", "executed", "executed_reported", "repeated", "refused", "blocked", "error"].map((decision) => stepMark(tool(decision), false).words)).toEqual(["Checked", "Done", "Done, you were told", "Already done", "Refused", "Blocked", "Error"]);
    expect(stepMark(tool("read"), false).badge).toBe("outline");
    expect(stepMark(tool("blocked"), false).badge).toBe("error");
  });

  it("only calls a proposal waiting while the run waits on it, and never calls it done", () => {
    expect(stepMark(tool("proposed"), true)).toMatchObject({ words: "Waiting for approval", badge: "warning" });
    expect(stepMark(tool("proposed"), false)).toMatchObject({ words: "Proposed", badge: "outline" });
  });

  it("does not call a step with no recorded decision done", () => {
    expect(stepMark(tool(null), false).words).toBe("Recorded");
  });

  it("says a change once and nothing for an unchanged run", () => {
    expect(runOutcome("running", "failed")?.tone).toBe("failed");
    expect(runOutcome("queued", "running")).toBeNull();
  });
});
