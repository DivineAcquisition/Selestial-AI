import { describe, expect, it } from "vitest";

import { withinWeeklyWindows } from "../availability";
import { assess, rankCleaners, type CleanerFacts, type JobFacts } from "../dispatch/eligibility";
import { lengthWords } from "../dispatch/sms";
import { closedOn, closureDuring, hoursWarning, outsideHours, placeStage, shiftCover, teamFor, weekOf } from "./facilities";

const TZ = "America/Chicago";
const at = (iso: string) => Date.parse(iso);
const span = (from: string, to: string) => ({ startsAt: at(from), endsAt: at(to) });

describe("overnight availability", () => {
  // Tuesday from 9 PM to midnight, and Wednesday from midnight to 6 AM.
  const night = [
    { weekday: 2, startMinute: 21 * 60, endMinute: 1440 },
    { weekday: 3, startMinute: 0, endMinute: 6 * 60 },
  ];
  it("covers a shift past midnight only when both days are given", () => {
    const shift = span("2027-03-03T04:00:00Z", "2027-03-03T12:00:00Z"); // Tue 10 PM to Wed 6 AM
    expect(withinWeeklyWindows(night, shift, TZ)).toBe(true);
    expect(withinWeeklyWindows(night.slice(0, 1), shift, TZ)).toBe(false);
    expect(withinWeeklyWindows(night.slice(1), shift, TZ)).toBe(false);
    expect(withinWeeklyWindows(night, { ...shift, endsAt: shift.endsAt + 60_000 }, TZ)).toBe(false);
  });
  it("reads the clock, not the length, on the nights the clocks change", () => {
    const saturday = [
      { weekday: 6, startMinute: 22 * 60, endMinute: 1440 },
      { weekday: 0, startMinute: 0, endMinute: 6 * 60 },
    ];
    // Spring: 10 PM to 6 AM is 7 hours. Autumn: it is 9.
    expect(withinWeeklyWindows(saturday, span("2027-03-14T04:00:00Z", "2027-03-14T11:00:00Z"), TZ)).toBe(true);
    expect(withinWeeklyWindows(saturday, span("2027-03-14T04:00:00Z", "2027-03-14T12:00:00Z"), TZ)).toBe(false);
    expect(withinWeeklyWindows(saturday, span("2027-11-07T03:00:00Z", "2027-11-07T12:00:00Z"), TZ)).toBe(true);
    expect(withinWeeklyWindows(saturday, span("2027-11-07T03:00:00Z", "2027-11-07T12:30:00Z"), TZ)).toBe(false);
  });
  it("says the day an overnight shift ends, and nothing new for a day shift", () => {
    expect(lengthWords(span("2027-03-03T04:00:00Z", "2027-03-03T12:00:00Z"), TZ)).toBe("about 8 hours, ends Wed, Mar 3 at 6:00 AM");
    expect(lengthWords(span("2027-03-03T00:00:00Z", "2027-03-03T06:00:00Z"), TZ)).toBe("about 6 hours"); // ends at midnight
    expect(lengthWords(span("2027-03-02T15:00:00Z", "2027-03-02T17:00:00Z"), TZ)).toBe("about 2 hours");
  });
});

describe("what the building allows", () => {
  const details = { serviceDays: [1, 2, 3, 4, 5], serviceWindow: { from: "18:00", to: "06:00" } };
  it("reads a window past midnight as the evening it opened", () => {
    expect(outsideHours(details, span("2027-03-03T00:00:00Z", "2027-03-03T06:00:00Z"), TZ)).toBeNull(); // Tue 6 PM to midnight
    expect(outsideHours(details, span("2027-03-06T07:00:00Z", "2027-03-06T11:00:00Z"), TZ)).toBeNull(); // Sat 1 to 5 AM: Friday's night
    expect(outsideHours(details, span("2027-03-07T07:00:00Z", "2027-03-07T11:00:00Z"), TZ)).toContain("day the client doesn't allow"); // Sunday 1 AM
    expect(outsideHours(details, span("2027-03-02T20:00:00Z", "2027-03-02T22:00:00Z"), TZ)).toContain("outside the hours"); // Tue 2 PM
    expect(outsideHours(undefined, span("2027-03-02T20:00:00Z", "2027-03-02T22:00:00Z"), TZ)).toBeNull();
  });
  it("finds a closure by date, and by any part of a shift", () => {
    const site = { closures: [{ from: "2027-07-05", to: "2027-07-05", reason: "Holiday" }] };
    expect(closedOn(site, "2027-07-05")?.reason).toBe("Holiday");
    expect(closedOn(site, "2027-07-06")).toBeNull();
    // Sunday 10 PM to Monday 6 AM runs into it. Sunday 6 PM to midnight doesn't.
    expect(closureDuring(site, span("2027-07-05T03:00:00Z", "2027-07-05T11:00:00Z"), TZ)?.reason).toBe("Holiday");
    expect(closureDuring(site, span("2027-07-04T23:00:00Z", "2027-07-05T05:00:00Z"), TZ)).toBeNull();
  });
});

describe("cover and hours", () => {
  it("never counts an offer as cover", () => {
    const row = (status: "offered" | "accepted" | "declined") => ({ status });
    expect(shiftCover({ requiredCrew: 2 }, [row("offered"), row("offered")])).toMatchObject({ cover: "uncovered", open: 2, offersOut: 2 });
    expect(shiftCover({ requiredCrew: 2 }, [row("accepted"), row("offered")])).toMatchObject({ cover: "short", open: 1 });
    expect(shiftCover({ requiredCrew: 2 }, [row("accepted"), row("accepted")])).toMatchObject({ cover: "covered", open: 0 });
  });
  it("keeps offered, accepted, clocked in and completed apart", () => {
    const checkIn = { at: 1 } as never;
    expect([placeStage({ status: "offered" }), placeStage({ status: "accepted" }), placeStage({ status: "accepted", checkIn }), placeStage({ status: "accepted", checkIn, completion: { submittedAt: 2, incomplete: false } }), placeStage({ status: "cancelled", checkIn })]).toEqual(["offered", "accepted", "clocked_in", "completed", null]);
  });
  it("warns past the mark, not at it, and claims nothing about overtime", () => {
    expect(hoursWarning(40 * 60, 40)).toBeNull();
    expect(hoursWarning(43.5 * 60, 40)).toBe("43.5 hours booked or worked that week, over your 40-hour mark");
    expect(hoursWarning(43.5 * 60, 40)).not.toMatch(/overtime/i);
    expect(hoursWarning(90 * 60, 0)).toBeNull();
  });
  it("runs a week from Sunday to Saturday on the clock, across a change of the clocks", () => {
    const week = weekOf(at("2027-03-16T15:00:00Z"), TZ); // The clocks changed on Sunday, March 14.
    expect([new Date(week.from).toISOString(), new Date(week.to).toISOString()]).toEqual(["2027-03-14T06:00:00.000Z", "2027-03-21T05:00:00.000Z"]);
  });
  it("uses a schedule's own team, or the building's", () => {
    const site = { regularIds: ["a"], backupIds: [] } as never;
    const evening = { planId: "p", regularIds: ["b"], backupIds: [] } as never;
    expect(teamFor({ teams: [site, evening] }, "p" as never)).toBe(evening);
    expect(teamFor({ teams: [site, evening] }, "q" as never)).toBe(site);
    expect(teamFor({ teams: [evening] }, null)).toBeNull();
  });
});

describe("the building's team in Dispatch", () => {
  const job: JobFacts = { span: span("2027-03-02T16:00:00Z", "2027-03-02T18:00:00Z"), requiredSkills: [], postalCode: "78701", timezone: TZ, travelBufferMinutes: 30, siteTeam: { regular: ["reg"], backup: ["back", "away"] } };
  const facts = (id: string, over: Partial<CleanerFacts> = {}): CleanerFacts => ({ id, name: id, status: "ready", skills: [], serviceAreas: ["78701"], windows: [{ weekday: 2, startMinute: 0, endMinute: 1440 }], timeOff: [], held: [], endedForJob: null, priorVisitsForCustomer: 0, pay: { ok: true, payCents: 100, basis: "" }, ...over });
  it("asks regulars, then backups, then everyone else, and lets no one past a check", () => {
    const { candidates, excluded } = rankCleaners([facts("often", { priorVisitsForCustomer: 9 }), facts("back"), facts("reg"), facts("away", { timeOff: [job.span] })], job);
    expect(candidates.map((row) => row.cleanerId)).toEqual(["reg", "back", "often"]);
    expect(candidates[0]!.reasons[0]).toBe("is on this building's regular crew");
    expect(excluded).toMatchObject([{ cleanerId: "away", code: "time_off" }]);
  });
  it("needs no travel time between two shifts in one building, and never allows them to overlap", () => {
    const next = { startsAt: job.span.endsAt, endsAt: job.span.endsAt + 3_600_000 };
    expect(assess(facts("a", { held: [next] }), job)?.code).toBe("too_close");
    expect(assess(facts("a", { held: [{ ...next, samePlace: true }] }), { ...job, splitShifts: true })).toBeNull();
    expect(assess(facts("a", { held: [{ ...next, samePlace: true }] }), job)?.code).toBe("too_close"); // A home keeps the gap.
    expect(assess(facts("a", { held: [{ ...job.span, samePlace: true }] }), { ...job, splitShifts: true })?.code).toBe("already_booked");
  });
});
