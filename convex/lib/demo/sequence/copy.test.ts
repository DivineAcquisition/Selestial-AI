/** What the messages around a sales call say (convex/lib/demo/sequence/copy.ts), and what they never do. */
import { describe, expect, it } from "vitest";

import { countSegments } from "../../messagingBilling/segments";
import { appointmentEmail, appointmentText, checkInNote, founderEmail, noShowNote, prepNote, recapNote, researchedNote, type Appointment, type AppointmentKind, type Known } from "./copy";
import { OBSERVATIONS } from "../research/observe";
import { businessDaysLater, DAY, HOUR, nextIn, whenOf } from "./time";

const START = Date.UTC(2027, 2, 4, 19, 0);
const at: Appointment = { now: START - DAY, start: START, end: START + HOUR / 2, zone: "America/New_York", joinUrl: "https://meet.google.com/abc-defg-hij", reschedule: "https://app.cal.com/reschedule/bk_1", cancel: "https://app.cal.com/booking/bk_1?cancel=true", manage: "https://app.cal.com/booking/bk_1" };
const jordan: Known = { name: "Jordan Ellis", company: "Harbor Pine Cleaning", focus: "hiring", topic: null, tools: "Spreadsheets/texts", teamSize: "2–5" };
const frame = { postal: "1 Example Street, Columbus, OH", markUrl: null };
const KINDS: AppointmentKind[] = ["confirmation", "reminder_day", "join", "rescheduled", "canceled"];
const VIDEO = "https://video.example.invalid/recruiting";

describe("appointment emails from Selestial", () => {
  it("confirms with the date, time, zone, host, one join button, and a way to move or cancel", () => {
    const mail = appointmentEmail("confirmation", jordan, at, frame)!;
    expect(mail.subject).toBe("Your call with Malik is confirmed for Thursday, March 4");
    for (const part of ["Hi Jordan,", "Thursday, March 4, 2027", "2:00–2:30 PM EST", "Google Meet", "https://app.cal.com/reschedule/bk_1", "https://app.cal.com/booking/bk_1?cancel=true", "how Harbor Pine Cleaning could handle cleaner applications"]) {
      expect(mail.text).toContain(part);
      expect(mail.html.replace(/&amp;/g, "&")).toContain(part);
    }
    // Outlook's own copy of the button sits in a comment every other mail program skips.
    expect(mail.html.replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, "").match(/href="https:\/\/meet\.google\.com[^"]*"/g)).toHaveLength(1);
  });

  it("looks like Selestial and works without images, scripts or tracking", () => {
    for (const kind of KINDS) {
      const { html, text } = appointmentEmail(kind, jordan, at, frame)!;
      expect(html).toMatch(/lang="en"/);
      expect(html).toContain('name="viewport"');
      expect(html).not.toMatch(/<script|<form|<iframe|javascript:|utm_|width="1" height="1"/i);
      expect(text.length).toBeGreaterThan(60);
    }
    expect(appointmentEmail("confirmation", jordan, at, frame)!.html.toLowerCase()).toContain("#6838ef");
  });

  it("says nothing it doesn't know", () => {
    const unknown: Known = { name: null, company: null, focus: null, topic: null, tools: null, teamSize: null };
    const mail = appointmentEmail("confirmation", unknown, at, frame)!;
    expect(mail.text).toContain("Hi there,");
    expect(mail.text).toContain("We’ll start with whichever part of your week you’d like to see first.");
    for (const kind of KINDS) expect(appointmentEmail(kind, unknown, at, frame)!.text).not.toMatch(/null|undefined|\{\{/);
    // Without a link there's no join reminder to send, and no other email pretends there is one.
    expect(appointmentEmail("join", jordan, { ...at, joinUrl: null }, frame)).toBeNull();
    expect(appointmentEmail("confirmation", jordan, { ...at, joinUrl: "javascript:alert(1)" }, frame)!.html).not.toContain("javascript:");
    expect(appointmentEmail("confirmation", jordan, { ...at, joinUrl: "http://user:pass@evil.example.invalid" }, frame)!.html).not.toContain("evil.example");
  });

  it("escapes whatever a form put in, and keeps headers to one line", () => {
    const nasty: Known = { ...jordan, name: "Jor\r\nBcc: all@example.invalid", company: '<img src=x onerror="alert(1)">' };
    for (const kind of KINDS) {
      const mail = appointmentEmail(kind, nasty, at, frame)!;
      expect(mail.html).not.toMatch(/<img src=x|onerror/);
      expect(mail.subject).not.toMatch(/[\r\n]/);
    }
    const note = prepNote(nasty, { video: null, hiringVersion: "preferred" });
    expect(note.subject).toBe("How do you decide who to interview?");
    expect(founderEmail({ subject: "a\r\nBcc: x@example.invalid", body: "<script>alert(1)</script> hello" }, frame.postal)).toMatchObject({ subject: expect.not.stringMatching(/[\r\n]/), html: expect.not.stringContaining("<script>") });
  });
});

describe("Malik's note before the call", () => {
  it("asks a hiring prospect one question, and brings the video once when there is one", () => {
    const note = prepNote(jordan, { video: VIDEO, hiringVersion: "preferred" });
    expect(note).toEqual({
      subject: "How do you decide who to interview at Harbor Pine Cleaning?",
      body: `Hey Jordan,\n\nYou mentioned hiring cleaners is what you’d like to cover. For Harbor Pine Cleaning, I’d like to walk through one application with you, from the first response to deciding who’s worth a call.\n\nWhen someone applies, what’s the first thing you usually ask them before you set up an interview?\n\nHere’s a video on recruiting cleaners if you want a look before we meet: ${VIDEO}\nNo need to watch it beforehand.\n\nMalik\nFounder, Selestial`,
    });
    expect(prepNote(jordan, { video: null, hiringVersion: "preferred" }).body).not.toMatch(/video/i);
  });

  const others: [string, Partial<Known>][] = [
    ["leads", { focus: "leads" }],
    ["team", { focus: "team" }],
    ["retention", { focus: "retention" }],
    ["platform", { focus: "platform" }],
    ["unknown", { focus: null }],
    ["commercial", { focus: "leads", topic: "commercial" }],
    ["quality", { focus: "team", topic: "quality" }],
  ];
  it.each(others)("%s: its own question, and never the recruiting video", (_name, change) => {
    const note = prepNote({ ...jordan, ...change }, { video: VIDEO, hiringVersion: "preferred" });
    expect(note.body).not.toContain(VIDEO);
    expect(note.body).not.toMatch(/hiring|applica|interview/i);
  });

  it("asks exactly one question, whichever version, and sounds like a person", () => {
    const every = [...(["preferred", "tools", "role"] as const).map((hiringVersion) => prepNote(jordan, { video: VIDEO, hiringVersion })), ...others.map(([, change]) => prepNote({ ...jordan, ...change }, { video: null, hiringVersion: "preferred" })), ...OBSERVATIONS.map((o) => researchedNote({ ...jordan, focus: "team" }, o, { video: null }))];
    for (const note of every) {
      // One question, though "offices, medical, apartments, something else?" lists its choices after it.
      const questions = note.body.split("\n\n").slice(1).join(" ").match(/\?/g) ?? [];
      expect(questions, note.body).toHaveLength(1);
      expect(note.subject).not.toMatch(/^(re|fwd?):/i);
      expect(note.body).not.toMatch(/I (looked|researched|noticed|was browsing|came across)|synerg|leverage|just checking in|2–5|Spreadsheets\/texts/i);
    }
  });

  it("only brings up spreadsheets as what runs the business, never as how they hire", () => {
    expect(prepNote(jordan, { video: null, hiringVersion: "tools" }).body).toContain("You mentioned using spreadsheets and texts to run Harbor Pine Cleaning. Do you keep track of applicants there too");
    // Someone on other software gets the standard version.
    expect(prepNote({ ...jordan, tools: "Jobber" }, { video: null, hiringVersion: "tools" }).body).not.toMatch(/Jobber|spreadsheets/i);
  });

  it("writes the researched note as approved, word for word", () => {
    const [evening] = OBSERVATIONS;
    expect(researchedNote(jordan, evening, { video: VIDEO })).toEqual({
      subject: "Evening shifts at Harbor Pine Cleaning",
      body: `Hey Jordan,\n\nYour hiring page lists evening office shifts. Do you check which nights someone can work on the application or during the first call?\n\nFor our demo, I can use one of those shifts and show you how the answers would look before you pick who to interview.\n\nHere’s a video on recruiting cleaners if you’d like a preview: ${VIDEO}\n\nMalik\nFounder, Selestial`,
    });
  });

  it("is an ordinary email: no banner, no button, plain links, and a way to stop", () => {
    const mail = founderEmail(prepNote(jordan, { video: VIDEO, hiringVersion: "preferred" }), frame.postal);
    expect(mail.html).not.toMatch(/<img|<table|background-color:#6838ef/i);
    expect(mail.html).toContain(`<a href="${VIDEO}"`);
    expect(mail.text).toContain("Reply “unsubscribe”");
  });
});

describe("Malik's notes after the call", () => {
  it("doesn't blame anyone for a missed call", () => {
    const note = noShowNote(jordan, "https://selestial.example.invalid/book-a-call");
    expect(note.subject).toBe("Would another time work?");
    expect(note.body).toContain("Looks like we missed each other. If you’d still like to walk through how Harbor Pine Cleaning could handle cleaner applications");
    expect(noShowNote({ ...jordan, focus: null }, "https://x.example.invalid").body).toContain("could use Selestial");
  });

  it("recaps only what was written down, and never checks in without something to offer", () => {
    const notes = { topic: "hiring.", process: "how you take applications", obstacle: "calls come in on a job", recommendation: "Start with one form" };
    const note = recapNote(jordan, notes);
    expect(note.subject).toBe("Harbor Pine Cleaning’s next step for hiring");
    expect(note.body).toBe("Hey Jordan,\n\nThanks for walking me through how you take applications. You mentioned that calls come in on a job.\n\nStart with one form.\n\nMalik");
    expect(note.body).not.toMatch(/Spreadsheets|2–5/);
    expect(checkInNote(jordan, notes)).toBeNull();
    expect(checkInNote(jordan, { ...notes, sharedItem: "the sample application", detail: "the questions" })).toEqual({ subject: "Sample application for Harbor Pine Cleaning", body: "Hey Jordan, did you get a chance to look at the sample application? I’m happy to adjust the questions if that would make it more useful for your team.\n\nMalik" });
  });
});

describe("appointment texts", () => {
  it("name Selestial, the date, time and zone, say how to stop, and carry no answer from the form", () => {
    for (const kind of ["text_confirmation", "join", "text_rescheduled"] as const) {
      const text = appointmentText(kind, at, { linksAllowed: true, inviteVerified: true })!;
      expect(text).toMatch(/^Selestial: /);
      expect(text).toContain("2:00 PM EST");
      expect(text).toContain("Reply STOP to opt out.");
      expect(text).not.toMatch(/Harbor|Jordan|hiring/i);
      expect(countSegments(text)).toMatchObject({ encoding: "gsm7" });
    }
    expect(appointmentText("join", at, { linksAllowed: false, inviteVerified: false })).toBeNull();
    expect(appointmentText("join", { ...at, joinUrl: null }, { linksAllowed: true, inviteVerified: true })).toBeNull();
  });
});

describe("dates and windows where the person is", () => {
  it("names the zone and its daylight time", () => {
    expect(whenOf(Date.UTC(2027, 2, 15, 18, 0), Date.UTC(2027, 2, 15, 18, 30), "America/New_York")).toMatchObject({ range: "2:00–2:30 PM", zone: "EDT", minutes: 30 });
    expect(whenOf(Date.UTC(2027, 2, 4, 16, 45), Date.UTC(2027, 2, 4, 17, 15), "America/New_York").range).toBe("11:45 AM–12:15 PM");
    expect(whenOf(Date.UTC(2027, 2, 4, 23, 30), Date.UTC(2027, 2, 5, 0, 0), "Pacific/Auckland")).toMatchObject({ weekday: "Friday", monthDay: "March 5" });
  });

  it("finds the next open hour across the spring and autumn clock changes", () => {
    const window = { startHour: 8, endHour: 18 };
    // Saturday 7 PM before the clocks go forward: 8 AM Sunday is 12:00 UTC, not 13:00.
    expect(nextIn(Date.UTC(2027, 2, 14, 0, 0), "America/New_York", window)).toBe(Date.UTC(2027, 2, 14, 12, 0));
    expect(nextIn(Date.UTC(2027, 10, 6, 23, 0), "America/New_York", window)).toBe(Date.UTC(2027, 10, 7, 13, 0));
    // A half-hour zone.
    expect(nextIn(Date.UTC(2027, 2, 2, 20, 0), "Asia/Kolkata", window)).toBe(Date.UTC(2027, 2, 3, 2, 30));
    expect(nextIn(Date.UTC(2027, 2, 2, 15, 7), "America/New_York", window)).toBe(Date.UTC(2027, 2, 2, 15, 7));
  });

  it("counts business days, not calendar days", () => {
    const friday = Date.UTC(2027, 2, 5, 16, 0);
    expect(new Date(businessDaysLater(friday, "America/New_York", 2)).getUTCDay()).toBe(2);
  });
});
