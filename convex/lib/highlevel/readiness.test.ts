import { describe, expect, it } from "vitest";

import type { Doc } from "../../_generated/dataModel";
import { BEHIND_MS, historyGap, readinessOf } from "./readiness";
import { UNKNOWN_CAPABILITIES } from "./schema";

const NOW = Date.UTC(2027, 0, 2, 15);
const DAY = 86_400_000;
const row = (fields: Partial<Doc<"highlevelConnections">> = {}) =>
  ({ status: "connected", capabilities: { ...UNKNOWN_CAPABILITIES, messages: "available", contacts: "available" }, setup: { opportunities: false, appointments: false, history: "30_days", agents: ["sales"], activatedAt: NOW - DAY }, connectedAt: NOW - DAY, readFrom: NOW - 31 * DAY, lastSuccessAt: NOW, failures: 0, history: { state: "done", read: 40 }, ...fields }) as Doc<"highlevelConnections">;
const none = { review: 0, waiting: 0 };
const off = row({ history: undefined, setup: { opportunities: false, appointments: false, history: "30_days", agents: [] } });

describe("whether HighLevel is ready for the agents", () => {
  it.each([
    ["signed in and nothing else", off, none, "connected", "ok", "off", "off"],
    ["reading its history", row({ history: { state: "running", read: 40 } as never }), none, "reading_history", "ok", "reading", "partly"],
    ["reading clients' notes", row(), { review: 0, waiting: 3 }, "matching_records", "ok", "matching", "partly"],
    ["everything read", row(), none, "ready", "ok", "current", "ready"],
    ["one thing refused", row({ capabilities: { ...UNKNOWN_CAPABILITIES, calls: "unavailable" } }), none, "partial_access", "limited", "current", "partly"],
    ["contacts nobody matched", row(), { review: 2, waiting: 0 }, "needs_review", "ok", "current", "partly"],
    ["access taken away", row({ status: "reconnect_required" }), none, "interrupted", "ended", "interrupted", "waiting"],
    ["nothing read for over an hour", row({ lastSuccessAt: NOW - BEHIND_MS - 1 }), none, "interrupted", "ok", "interrupted", "waiting"],
    ["a history that failed", row({ history: { state: "failed", read: 4 } as never }), none, "interrupted", "ok", "interrupted", "waiting"],
  ] as const)("%s", (_, connection, counts, status, authorization, synchronization, agents) => {
    const view = readinessOf(connection, counts, NOW);
    expect([view.status, view.authorization.state, view.synchronization.state, view.agents.state]).toEqual([status, authorization, synchronization, agents]);
  });

  it("is called ready only once everything chosen was read", () => {
    const states = [off, row({ status: "checking" }), row({ status: "needs_attention" }), row({ history: { state: "running", read: 0 } as never })];
    for (const connection of states) expect(readinessOf(connection, none, NOW).status).not.toBe("ready");
  });

  it("tells agents what they can't know, and nothing when there is no more to know", () => {
    expect(historyGap(row({ history: { state: "running", read: 4 } as never }), "America/Chicago", NOW)).toMatchObject({ unfinished: true });
    expect(historyGap(row({ status: "reconnect_required" }), "America/Chicago", NOW)).toMatchObject({ unfinished: true });
    expect(historyGap(row(), "America/Chicago", NOW)).toMatchObject({ unfinished: false, words: expect.stringContaining("before December 2, 2026 isn't included") });
  });
});
