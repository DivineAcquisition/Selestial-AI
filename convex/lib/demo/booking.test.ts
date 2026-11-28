/**
 * The demo booking rules (convex/lib/demo/booking.ts): reading Cal.com's webhook, its signature, the
 * call-preparation answer on a booking form, and what the confirmation page may show in each state.
 */
import { describe, expect, it } from "vitest";

import { focusFromResponses, locationWords, manageLinks, parseCalEvent, phaseOf, signCalForTests, UNCONFIRMED_AFTER_MS, verifyCalSignature } from "./booking";

const body = (triggerEvent: string, payload: Record<string, unknown>) => JSON.stringify({ triggerEvent, createdAt: "2026-11-28T15:00:00.000Z", payload });

describe("Cal.com's webhook", () => {
  it("reads a new booking: times, the attendee's time zone, the host, the meeting link and an answer from the form", () => {
    const event = parseCalEvent(
      body("BOOKING_CREATED", {
        uid: "bk_abc123",
        title: "Selestial demo between Malik and Lena",
        startTime: "2026-12-03T16:00:00Z",
        endTime: "2026-12-03T16:30:00Z",
        organizer: { name: "Malik", timeZone: "America/Chicago" },
        attendees: [{ name: "Lena Ortiz", email: "Lena@example.com", timeZone: "America/New_York" }],
        location: "integrations:google:meet",
        metadata: { videoCallUrl: "https://meet.google.com/abc-defg-hij" },
        responses: { name: { value: "Lena Ortiz" }, help: { label: "What should we focus on?", value: "Hiring reliable cleaners." } },
      }),
    );
    expect(event).toMatchObject({ trigger: "created", uid: "bk_abc123", startTime: Date.UTC(2026, 11, 3, 16), endTime: Date.UTC(2026, 11, 3, 16, 30), timeZone: "America/New_York", hostName: "Malik", location: "Google Meet", meetingUrl: "https://meet.google.com/abc-defg-hij", attendeeEmail: "Lena@example.com", focus: "hiring" });
    expect(event!.key).toBe("BOOKING_CREATED:bk_abc123:2026-11-28T15:00:00.000Z");
  });

  it("reads a reschedule as the new booking pointing at the one it replaced, and ignores anything else", () => {
    expect(parseCalEvent(body("BOOKING_RESCHEDULED", { uid: "bk_new", rescheduleUid: "bk_old", startTime: "2026-12-04T16:00:00Z" }))).toMatchObject({ trigger: "rescheduled", uid: "bk_new", rescheduleUid: "bk_old" });
    expect(parseCalEvent(body("BOOKING_CANCELLED", { uid: "bk_new" }))).toMatchObject({ trigger: "cancelled" });
    expect(parseCalEvent(body("MEETING_ENDED", { uid: "bk_new" }))).toBeNull();
    expect(parseCalEvent(body("BOOKING_CREATED", {}))).toBeNull();
    expect(parseCalEvent("not json")).toBeNull();
  });

  it("never treats a non-web address as a join link", () => {
    const event = parseCalEvent(body("BOOKING_CREATED", { uid: "bk_x", location: "javascript:alert(1)", metadata: { videoCallUrl: "ftp://x" } }));
    expect(event?.meetingUrl).toBeNull();
    expect(locationWords("integrations:daily")).toBe("Cal Video");
    expect(locationWords("+1 555 010 1010")).toBe("+1 555 010 1010");
    expect(locationWords("https://zoom.us/j/1")).toBe("Video call");
  });

  it("accepts only a signature made with the webhook's secret over the exact body, with or without a prefix", async () => {
    const raw = body("BOOKING_CREATED", { uid: "bk_sig" });
    const signature = await signCalForTests("cal-secret", raw);
    expect(await verifyCalSignature({ secret: "cal-secret", header: signature, body: raw })).toBe(true);
    expect(await verifyCalSignature({ secret: "cal-secret", header: `sha256=${signature}`, body: raw })).toBe(true);
    expect(await verifyCalSignature({ secret: "cal-secret", header: signature, body: `${raw} ` })).toBe(false);
    expect(await verifyCalSignature({ secret: "other", header: signature, body: raw })).toBe(false);
    expect(await verifyCalSignature({ secret: "cal-secret", header: null, body: raw })).toBe(false);
    expect(await verifyCalSignature({ secret: "", header: signature, body: raw })).toBe(false);
  });
});

describe("the confirmation page", () => {
  it("reuses an answer only when it is exactly one of the options", () => {
    expect(focusFromResponses({ a: "Keeping customers coming back" })).toBe("retention");
    expect(focusFromResponses({ a: { value: "following up with leads." } })).toBe("leads");
    expect(focusFromResponses({ a: "I want everything" })).toBeNull();
    expect(focusFromResponses(null)).toBeNull();
  });

  it("shows nothing before Cal.com confirms, and says so plainly when it never does", () => {
    const now = Date.UTC(2026, 10, 28, 15);
    expect(phaseOf({ status: "pending", firstSeenAt: now - 60_000 }, now)).toBe("confirming");
    expect(phaseOf({ status: "pending", firstSeenAt: now - UNCONFIRMED_AFTER_MS - 1 }, now)).toBe("unconfirmed");
    expect(phaseOf({ status: "accepted", firstSeenAt: now, endTime: now + 3_600_000 }, now)).toBe("confirmed");
    expect(phaseOf({ status: "accepted", firstSeenAt: now, endTime: now - 1 }, now)).toBe("past");
    expect(phaseOf({ status: "cancelled", firstSeenAt: now }, now)).toBe("cancelled");
    expect(phaseOf({ status: "requested", firstSeenAt: now }, now)).toBe("requested");
  });

  it("uses Cal.com's own management links for the booking", () => {
    expect(manageLinks("bk/../x")).toEqual({ reschedule: "https://app.cal.com/reschedule/bk%2F..%2Fx", cancel: "https://app.cal.com/booking/bk%2F..%2Fx?cancel=true", manage: "https://app.cal.com/booking/bk%2F..%2Fx" });
  });
});
