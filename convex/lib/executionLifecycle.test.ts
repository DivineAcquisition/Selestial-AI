import { describe, expect, test } from "vitest";

import { agentRunLifecycle, chatRunLifecycle, LIFECYCLE, LIFECYCLE_LABELS, retrySafety, STALE_MS } from "./executionLifecycle";

const now = 1_800_000_000_000;
const none = { executed: 0, now };
const some = { executed: 2, now };

describe("one lifecycle for agent runs", () => {
  test("names every runtime status, including the early endings by their recorded reason", () => {
    expect(agentRunLifecycle({ status: "queued" }, none)).toBe("queued");
    // Queued again after it started: resuming once its approvals were decided.
    expect(agentRunLifecycle({ status: "queued", startedAt: now - 60_000 }, none)).toBe("recovering");
    expect(agentRunLifecycle({ status: "running", heartbeatAt: now - 1000 }, none)).toBe("running");
    expect(agentRunLifecycle({ status: "running", heartbeatAt: now - STALE_MS - 1 }, none)).toBe("interrupted");
    expect(agentRunLifecycle({ status: "waiting_approval" }, none)).toBe("awaiting_approval");
    expect(agentRunLifecycle({ status: "done" }, some)).toBe("completed");
    expect(agentRunLifecycle({ status: "stopped", endReason: "cancelled" }, some)).toBe("cancelled");
    expect(agentRunLifecycle({ status: "stopped", endReason: "limit" }, none)).toBe("needs_attention");
    expect(agentRunLifecycle({ status: "stopped", endReason: "limit" }, some)).toBe("partially_completed");
    expect(agentRunLifecycle({ status: "failed", endReason: "interrupted" }, none)).toBe("interrupted");
    expect(agentRunLifecycle({ status: "failed", endReason: "provider" }, none)).toBe("failed");
    expect(agentRunLifecycle({ status: "failed", endReason: "provider" }, some)).toBe("partially_completed");
  });
});

describe("the same lifecycle for Selestial AI's chat runs", () => {
  test("names every chat status", () => {
    const fresh = { heartbeatAt: now - 1000 };
    expect(chatRunLifecycle({ status: "queued", ...fresh }, none)).toBe("queued");
    expect(chatRunLifecycle({ status: "running", ...fresh }, none)).toBe("running");
    expect(chatRunLifecycle({ status: "running", ...fresh, retryOf: "r1" as never }, none)).toBe("recovering");
    expect(chatRunLifecycle({ status: "running", heartbeatAt: now - STALE_MS - 1 }, none)).toBe("interrupted");
    expect(chatRunLifecycle({ status: "needs_input", ...fresh }, none)).toBe("waiting");
    expect(chatRunLifecycle({ status: "awaiting_approval", ...fresh }, none)).toBe("awaiting_approval");
    expect(chatRunLifecycle({ status: "completed", ...fresh }, some)).toBe("completed");
    expect(chatRunLifecycle({ status: "stopped", ...fresh, stopRequestedAt: now }, some)).toBe("cancelled");
    expect(chatRunLifecycle({ status: "stopped", ...fresh }, none)).toBe("needs_attention");
    expect(chatRunLifecycle({ status: "failed", ...fresh }, some)).toBe("partially_completed");
    expect(chatRunLifecycle({ status: "failed", ...fresh }, none)).toBe("failed");
  });

  test("every state has a label", () => {
    for (const state of LIFECYCLE) expect(LIFECYCLE_LABELS[state]).toMatch(/^[A-Z]/);
  });
});

describe("whether a retry is safe", () => {
  test("never for running, finished or deliberately stopped work, nor when an action's answer was lost", () => {
    expect(retrySafety("running", { unsettledAction: false }).safe).toBe(false);
    expect(retrySafety("completed", { unsettledAction: false }).safe).toBe(false);
    expect(retrySafety("cancelled", { unsettledAction: false }).safe).toBe(false);
    expect(retrySafety("interrupted", { unsettledAction: true })).toMatchObject({ safe: false, why: expect.stringContaining("never repeated blindly") });
    expect(retrySafety("interrupted", { unsettledAction: false }).safe).toBe(true);
    expect(retrySafety("partially_completed", { unsettledAction: false }).why).toContain("skips every action already carried out");
  });
});
