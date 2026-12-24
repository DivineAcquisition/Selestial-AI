import { describe, expect, it } from "vitest";

import { EFFECTS, evidenceOf, healthOf, INTEGRATION_HEALTH, noticeOf } from "./integrationHealth";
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
    // Connected with no success on record is connected, and nothing more.
    expect(healthOf({ state: "connected", detail: "x" })).toBe("connected");
  });

  it("calls a connection late or not working from its own failed reads, and late from an overdue success", () => {
    const card = { state: "connected" as const, detail: null };
    expect(healthOf(card, { failures: 1 })).toBe("delayed");
    expect(healthOf(card, { failures: 3 })).toBe("degraded");
    expect(healthOf(card, { lastSuccessAt: 0, lateAfterMs: 1000, now: 5000 })).toBe("delayed");
    expect(healthOf(card, { lastSuccessAt: 4500, lateAfterMs: 1000, now: 5000 })).toBe("healthy");
    expect(INTEGRATION_HEALTH).toHaveLength(10);
  });

  it("never calls a connection healthy on no evidence, or on an ancient success", () => {
    const card = { state: "connected" as const, detail: null };
    const now = Date.UTC(2026, 11, 22);
    const DAY = 86_400_000;
    expect(healthOf(card)).toBe("connected");
    expect(evidenceOf(card)).toMatchObject({ evidence: "untested", lastSuccessAt: null });
    expect(healthOf(card, { lastSuccessAt: now - 200 * DAY, now })).toBe("connected");
    expect(evidenceOf(card, { lastSuccessAt: now - 200 * DAY, now })).toMatchObject({ evidence: "stale" });
    expect(evidenceOf(card, { lastSuccessAt: now - DAY, now })).toMatchObject({ evidence: "verified" });
  });

  it("tells a missed scheduled read from a quiet spell in something used only on demand", () => {
    const card = { state: "connected" as const, detail: null };
    const now = Date.UTC(2026, 11, 22);
    const HOUR = 3_600_000;
    expect(evidenceOf(card, { lastSuccessAt: now - 5 * HOUR, expectedEveryMs: HOUR, now })).toMatchObject({ evidence: "stale", words: expect.stringContaining("overdue") });
    expect(healthOf(card, { lastSuccessAt: now - 5 * HOUR, expectedEveryMs: HOUR, now })).toBe("delayed");
    expect(evidenceOf(card, { lastSuccessAt: now - 5 * HOUR, now })).toMatchObject({ evidence: "verified" });
  });

  it("keeps a provider's deliveries apart from its own reads", () => {
    const card = { state: "connected" as const, detail: null };
    expect(evidenceOf(card, { lastSuccessAt: Date.now(), webhookExpected: true })).toMatchObject({ evidence: "verified", deliveries: "not_seen", words: expect.stringContaining("hasn't delivered") });
    expect(evidenceOf(card, { lastSuccessAt: Date.now(), lastEventAt: 1 }).deliveries).toBe("seen");
    expect(evidenceOf(card, { lastSuccessAt: Date.now() }).deliveries).toBeNull();
  });

  it("takes the reason it is given over the words on the card", () => {
    expect(healthOf({ state: "in_progress", detail: "reconnect@alpha.test · choose what Selestial may use", reason: "choose_resources" })).toBe("permission_required");
    expect(evidenceOf({ state: "in_progress", detail: null, reason: "permission_removed" }).evidence).toBe("permission_missing");
    expect(evidenceOf({ state: "in_progress", detail: null, reason: "reconnect" }).evidence).toBe("expired");
    expect(evidenceOf({ state: "not_set_up", detail: null, reason: "provider_unavailable" }).evidence).toBe("provider_unavailable");
    expect(evidenceOf({ state: "not_set_up", detail: null, reason: "not_offered" }).evidence).toBe("disabled");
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
