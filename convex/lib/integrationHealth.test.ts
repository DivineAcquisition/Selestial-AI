import { describe, expect, it } from "vitest";

import { EFFECTS, healthOf, INTEGRATION_HEALTH, noticeOf } from "./integrationHealth";
import { BUILT } from "./integrations";

describe("integration health", () => {
  it("maps every card state the Integrations page uses to one health state", () => {
    expect(healthOf({ state: "not_set_up", detail: null })).toBe("disabled");
    expect(healthOf({ state: "not_set_up", detail: "Unavailable" })).toBe("temporarily_unavailable");
    expect(healthOf({ state: "ready", detail: null })).toBe("disconnected");
    expect(healthOf({ state: "ready", detail: "Disconnected" })).toBe("disconnected");
    for (const detail of ["Reconnect needed", "Needs reconnection"]) expect(healthOf({ state: "in_progress", detail })).toBe("reconnection_required");
    expect(healthOf({ state: "in_progress", detail: "Access removed" })).toBe("permission_required");
    expect(healthOf({ state: "in_progress", detail: "owner@alpha.test · choose what Selestial may use" })).toBe("permission_required");
    expect(healthOf({ state: "in_progress", detail: "Needs attention" })).toBe("degraded");
    for (const detail of [null, "Setup incomplete"]) expect(healthOf({ state: "in_progress", detail })).toBe("connecting");
    expect(healthOf({ state: "connected", detail: "x" })).toBe("healthy");
  });

  it("calls a connection late or not working from its own failed reads, and late from an overdue success", () => {
    const card = { state: "connected" as const, detail: null };
    expect(healthOf(card, { failures: 1 })).toBe("delayed");
    expect(healthOf(card, { failures: 3 })).toBe("degraded");
    expect(healthOf(card, { lastSuccessAt: 0, lateAfterMs: 1000, now: 5000 })).toBe("delayed");
    expect(healthOf(card, { lastSuccessAt: 4500, lateAfterMs: 1000, now: 5000 })).toBe("healthy");
    expect(INTEGRATION_HEALTH).toHaveLength(10);
  });

  it("gives a notice only where the Owner has to act, saying what keeps working", () => {
    for (const health of ["healthy", "connecting", "delayed", "disconnected", "disabled"] as const) expect(noticeOf("gmail", health)).toBeNull();
    expect(noticeOf("texting-number", "reconnection_required")?.title).toBe("Your texting number needs to be reconnected");
    expect(noticeOf("google-sheets", "permission_required")?.title).toBe("Google Sheets needs permission again");
  });

  it("says what waits and what keeps working for every built integration", () => {
    for (const id of BUILT) {
      expect(EFFECTS[id], id).toBeDefined();
      expect(EFFECTS[id]!.stillWorks).toMatch(/\.$/);
    }
  });
});
