/**
 * Reading Selestial's GoHighLevel calendar deliveries (convex/lib/demo/ghl.ts): the shared secret, the body
 * written in the workflow's Custom Webhook action, GHL's standard webhook body, and GHL's time formats.
 */
import { describe, expect, it } from "vitest";

import { ghlSecretHash, ghlSecretHint, ghlTime, ghlUid, newGhlSecret, parseGhlEvent, zonedInstant } from "./ghl";

describe("the shared secret", () => {
  it("is 48 random hex characters, stored only as a hash, with a four-character hint", () => {
    const secret = newGhlSecret();
    expect(secret).toMatch(/^[0-9a-f]{48}$/);
    expect(newGhlSecret()).not.toBe(secret);
    const hash = ghlSecretHash(secret)!;
    expect(hash).not.toContain(secret);
    expect(ghlSecretHash(` ${secret} `)).toBe(hash);
    expect(ghlSecretHash(`${secret}x`)).not.toBe(hash);
    expect(ghlSecretHint(secret)).toBe(secret.slice(-4));
  });

  it("never hashes a missing, short or oversized header", () => {
    expect(ghlSecretHash(null)).toBeNull();
    expect(ghlSecretHash("")).toBeNull();
    expect(ghlSecretHash("short")).toBeNull();
    expect(ghlSecretHash("x".repeat(201))).toBeNull();
  });
});

describe("GHL times", () => {
  it("reads ISO with an offset, ISO wall time in the appointment's zone, and merge-field wording", () => {
    expect(ghlTime("2026-12-03T10:00:00-05:00", null)).toBe(Date.UTC(2026, 11, 3, 15));
    expect(ghlTime("2026-12-03T15:00:00Z", null)).toBe(Date.UTC(2026, 11, 3, 15));
    expect(ghlTime("2026-12-03T10:00:00", "America/New_York")).toBe(Date.UTC(2026, 11, 3, 15));
    expect(ghlTime("2026-07-03 10:00", "America/New_York")).toBe(Date.UTC(2026, 6, 3, 14));
    expect(ghlTime("Thursday, December 3, 2026 10:00 AM", "America/Chicago")).toBe(Date.UTC(2026, 11, 3, 16));
    expect(ghlTime("December 3, 2026 12:30 PM", "America/Chicago")).toBe(Date.UTC(2026, 11, 3, 18, 30));
    expect(ghlTime("December 3, 2026 12:30 AM", "UTC")).toBe(Date.UTC(2026, 11, 3, 0, 30));
  });

  it("gives no time rather than a wrong one", () => {
    expect(ghlTime("2026-12-03T10:00:00", null)).toBeNull();
    expect(ghlTime("next Tuesday", "America/Chicago")).toBeNull();
    expect(ghlTime("Smarch 3, 2026 10:00 AM", "America/Chicago")).toBeNull();
    expect(ghlTime(null, "America/Chicago")).toBeNull();
  });

  it("lands on the right side of a daylight-saving change", () => {
    // 2026-03-08 03:30 in New York is after clocks went forward (UTC-4).
    expect(zonedInstant({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 }, "America/New_York")).toBe(Date.UTC(2026, 2, 8, 7, 30));
    expect(zonedInstant({ year: 2026, month: 3, day: 7, hour: 23, minute: 0 }, "America/New_York")).toBe(Date.UTC(2026, 2, 8, 4));
  });
});

describe("a GHL delivery", () => {
  it("reads the body written in the Custom Webhook action", () => {
    const event = parseGhlEvent(
      JSON.stringify({
        event: "booked",
        contactId: "aBc123XyZ789qwe",
        appointmentId: "apt_9001",
        title: "Selestial demo",
        startTime: "Thursday, December 3, 2026 10:00 AM",
        endTime: "Thursday, December 3, 2026 10:30 AM",
        timeZone: "America/New_York",
        location: "https://meet.google.com/abc-defg-hij",
        name: "Lena Ortiz",
        email: "Lena@example.com",
        focus: "Hiring reliable cleaners.",
      }),
    );
    expect(event).toMatchObject({ uid: "ghl_aBc123XyZ789qwe", status: "accepted", appointmentId: "apt_9001", title: "Selestial demo", startTime: Date.UTC(2026, 11, 3, 15), endTime: Date.UTC(2026, 11, 3, 15, 30), timeZone: "America/New_York", location: "Video call", meetingUrl: "https://meet.google.com/abc-defg-hij", attendeeName: "Lena Ortiz", attendeeEmail: "Lena@example.com", focus: "hiring" });
    expect(event!.key).toBe("ghl:accepted:apt_9001:Thursday, December 3, 2026 10:00 AM");
  });

  it("reads GHL's standard webhook body, and a cancellation", () => {
    const standard = {
      contact_id: "Qw3rTy12345678",
      first_name: "Lena",
      last_name: "Ortiz",
      email: "lena@example.com",
      calendar: { calendarName: "Selestial demo", startTime: "2026-12-03T10:00:00", endTime: "2026-12-03T10:30:00", selectedTimezone: "America/New_York", appointmentId: "apt_1", appoinmentStatus: "confirmed", address: "Zoom" },
    };
    expect(parseGhlEvent(JSON.stringify(standard))).toMatchObject({ uid: "ghl_Qw3rTy12345678", status: "accepted", appointmentId: "apt_1", title: "Selestial demo", startTime: Date.UTC(2026, 11, 3, 15), location: "Zoom", meetingUrl: null, attendeeName: "Lena Ortiz" });
    expect(parseGhlEvent(JSON.stringify({ ...standard, calendar: { ...standard.calendar, appoinmentStatus: "cancelled" } }))).toMatchObject({ status: "cancelled" });
    expect(parseGhlEvent(JSON.stringify({ contactId: "Qw3rTy12345678", status: "invalid" }))).toMatchObject({ status: "cancelled" });
  });

  it("ignores a delivery naming no real contact, merge fields GHL left unfilled, and non-web join links", () => {
    expect(parseGhlEvent(JSON.stringify({ contactId: "{{contact.id}}" }))).toBeNull();
    expect(parseGhlEvent(JSON.stringify({ contactId: "../../etc" }))).toBeNull();
    expect(parseGhlEvent(JSON.stringify({ event: "booked" }))).toBeNull();
    expect(parseGhlEvent("not json")).toBeNull();
    const event = parseGhlEvent(JSON.stringify({ contactId: "aBc123XyZ789qwe", title: "{{appointment.title}}", location: "javascript:alert(1)", timeZone: "Not/AZone", startTime: "2026-12-03T10:00:00" }));
    expect(event).toMatchObject({ title: null, meetingUrl: null, timeZone: null, startTime: null });
  });

  it("makes booking ids only from real contact ids", () => {
    expect(ghlUid("aBc123XyZ789qwe")).toBe("ghl_aBc123XyZ789qwe");
    expect(ghlUid("short")).toBeNull();
    expect(ghlUid("has spaces in it")).toBeNull();
    expect(ghlUid(null)).toBeNull();
  });
});
