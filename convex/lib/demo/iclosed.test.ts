/** Reading iClosed deliveries and the pre-call page's iClosed context (convex/lib/demo/iclosed.ts). */
import { describe, expect, it } from "vitest";

import { iclosedContext, iclosedSecretOk, iclosedUid, parseIclosedEvent } from "./iclosed";

const SECRET = "a".repeat(32);

describe("the shared secret", () => {
  it("accepts only the configured secret", () => {
    expect(iclosedSecretOk(SECRET, SECRET)).toBe(true);
    expect(iclosedSecretOk(SECRET, `${SECRET}x`)).toBe(false);
    expect(iclosedSecretOk(SECRET, null)).toBe(false);
    expect(iclosedSecretOk(undefined, SECRET)).toBe(false);
    expect(iclosedSecretOk("short", "short")).toBe(false);
  });
});

describe("a delivery", () => {
  const booked = {
    hookType: "CALL_BOOKED",
    eventData: {
      uuid: "c4f1a2b3-0000-4000-8000-123456789abc",
      invitee_start_time: "2026-12-10T15:00:00.000Z",
      invitee: { fullName: "Pat Owner", email: "Pat@example.com" },
      "1_question": "What takes the most time away from running and growing your cleaning business?",
      "1_response": "Scheduling cleaners and finding coverage",
      "2_question": "How many cleaners are currently working with you?",
      "2_response": "1–5 cleaners",
      "3_question": "How are you managing your cleaning business today?",
      "3_response": "BookingKoala",
    },
  };

  it("reads the call id, time, attendee and a complete fit score", () => {
    const event = parseIclosedEvent(JSON.stringify(booked))!;
    expect(event.uid).toBe("icl_c4f1a2b3-0000-4000-8000-123456789abc");
    expect(event.status).toBe("accepted");
    expect(event.startTime).toBe(Date.parse("2026-12-10T15:00:00.000Z"));
    expect(event.attendeeEmail).toBe("Pat@example.com");
    expect(event.fit).toMatchObject({ complete: true, score: 75, tier: "potential" });
  });

  it("marks a cancellation and an unanswered booking incomplete", () => {
    const event = parseIclosedEvent(JSON.stringify({ hookType: "CALL_CANCELLED", previewId: "abc123def" }))!;
    expect(event.status).toBe("cancelled");
    expect(event.fit.complete).toBe(false);
  });

  it("ignores bodies without a call id", () => {
    expect(parseIclosedEvent("not json")).toBeNull();
    expect(parseIclosedEvent(JSON.stringify({ hookType: "CALL_BOOKED" }))).toBeNull();
  });
});

describe("the pre-call page's iClosed context", () => {
  it("keeps opaque ids and times and drops personal details", () => {
    const kept = iclosedContext({ previewId: "c4f1a2b3", invitee_uuid: "u-1", invitee_full_name: "Pat Owner", Invitee_email: "pat@example.com", text_reminder_number: "+15551234567", answer_1: "x", event_start_time: "2026-12-10T15:00:00Z" })!;
    expect(Object.fromEntries(kept)).toEqual({ previewId: "c4f1a2b3", invitee_uuid: "u-1", event_start_time: "2026-12-10T15:00:00Z" });
  });

  it("is null without a usable call id", () => {
    expect(iclosedContext({ invitee_uuid: "u-1" })).toBeNull();
    expect(iclosedContext({ previewId: "x" })).toBeNull();
    expect(iclosedUid("bad id!")).toBeNull();
  });
});
