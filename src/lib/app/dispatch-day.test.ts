import { describe, expect, it } from "vitest";

import { boardTitle, clashesIn, daysOf, dayWords, fillWords, flagsOf, loadOf, loadWords, planOf, problemsFor, scheduleTitle, shortestDay, spanWords, standingOf, yourMoveOrder, type Cleaner, type Visit } from "./dispatch-day";
import { zonedInstant } from "./format";

const TZ = "America/Chicago";
const at = (time: string, date = "2026-12-14") => zonedInstant(date, time, TZ)!;
const visit = (over: Record<string, unknown> = {}) => ({ jobId: "j", customer: "Lakeview", status: "scheduled", group: "fully_staffed", openPlaces: 0, requiredCrew: 1, acceptedCrew: 1, hasLead: true, hardDeadlineAt: null, crew: [], offers: [], pendingApprovalIds: [], task: null, startsAt: at("09:00"), endsAt: at("12:00"), ...over }) as unknown as Visit;
const member = (name: string, over: object = {}) => ({ cleanerId: name.toLowerCase(), name, checkedInAt: null, completion: null, late: null, ...over });
const offer = (name: string, status: string | null = "delivered", by = at("10:30")) => ({ cleanerId: name.toLowerCase(), name, respondBy: by, text: status ? { status } : null });
const says = (over: Record<string, unknown>, clash?: string) => standingOf(visit(over), clash, TZ);

describe("whose move a visit is", () => {
  it("is the reader's for a decision, a review, a clash and a visit a person holds", () => {
    expect(says({ group: "awaiting_approval", openPlaces: 1 })).toEqual({ move: "yours", say: "Needs your yes", press: "Decide" });
    expect(says({ group: "awaiting_completion_review", status: "in_progress" })).toMatchObject({ move: "yours", press: "Review" });
    expect(says({}, "Jo is at Lakeview until 12:00 PM")).toMatchObject({ move: "yours", bad: true, press: "Move one" });
    expect(says({ group: "needs_staffing", openPlaces: 1, task: { withPerson: true } })).toMatchObject({ move: "yours" });
  });
  it("is nobody's until someone is asked, and never counts an offer as a yes", () => {
    expect(says({ group: "partially_staffed", openPlaces: 1, crew: [member("Ana Silva")] })).toMatchObject({ move: "nobody", press: "Find someone" });
    expect(says({ group: "offers_out", openPlaces: 1, offers: [offer("Grace Kim")] })).toEqual({ move: "asking", say: "Grace, until 10:30 AM" });
    expect(says({ group: "offers_out", openPlaces: 1, offers: [offer("Grace Kim", "failed"), offer("Jo Park")] })).toMatchObject({ move: "asking", bad: true, say: "Grace may not have the text" });
    expect(says({ group: "offers_out", openPlaces: 1, offers: [offer("Grace Kim", null)] })).toMatchObject({ bad: true });
  });
  it("is covered once every place said yes, and says who is there or late", () => {
    expect(says({ crew: [member("Jo Park"), member("Ana Silva")] })).toEqual({ move: "covered", say: "Jo and Ana" });
    expect(says({ status: "in_progress", group: "in_progress", crew: [member("Jo Park", { checkedInAt: 1 }), member("Ana Silva")] })).toMatchObject({ say: "Jo is there now" });
    expect(says({ crew: [member("Jo Park", { late: { minutes: 10 } })] })).toMatchObject({ move: "covered", bad: true, say: "Jo is running late" });
    expect(says({ status: "cancelled", openPlaces: 1 })).toEqual({ move: "finished", say: "Cancelled" });
    expect(says({ status: "completed", group: "closed" })).toEqual({ move: "finished", say: "Finished" });
  });
  it("is the reader's once Dispatch has told a person someone isn't there, never covered", () => {
    for (const contactStage of ["operator_alerted", "no_show_suspected"]) expect(says({ crew: [member("Jo Park", { contactStage }), member("Ana Silva")] })).toEqual({ move: "yours", say: "Jo hasn’t checked in", bad: true, press: "See it" });
    // Asked and given time to answer, or there after all, it is still the crew's.
    expect(says({ crew: [member("Jo Park", { contactStage: "contacted" })] })).toMatchObject({ move: "covered" });
    expect(says({ status: "in_progress", group: "in_progress", crew: [member("Jo Park", { contactStage: "operator_alerted", checkedInAt: 1 })] })).toMatchObject({ move: "covered" });
  });
  it("is not covered while a visit under way has a place empty", () => {
    const under = { status: "in_progress", group: "in_progress", requiredCrew: 2, openPlaces: 1, crew: [member("Ana Silva", { checkedInAt: 1 })] };
    expect(says(under)).toEqual({ move: "nobody", say: "Under way, 1 cleaner short", bad: true, press: "Find someone" });
    expect(says({ ...under, offers: [offer("Grace Kim")] })).toMatchObject({ move: "asking" });
    expect(says({ ...under, pendingApprovalIds: ["a"] })).toMatchObject({ move: "yours", say: "Needs your yes" });
    expect(boardTitle([visit(under)], 0, "today")).toBe("1 place to fill today.");
  });
  it("names the day an answer or a finish is due when it isn't today", () => {
    const asked = visit({ group: "offers_out", openPlaces: 1, offers: [offer("Grace Kim", "delivered", at("09:00", "2026-12-15"))] });
    expect(standingOf(asked, undefined, TZ, at("08:00")).say).toBe("Grace, until tomorrow at 9:00 AM");
    expect(standingOf(asked, undefined, TZ, at("08:00", "2026-12-15")).say).toBe("Grace, until 9:00 AM");
    expect(flagsOf(visit({ hardDeadlineAt: at("11:00") }), at("08:00", "2026-12-13"), TZ)).toEqual([{ say: "Must be done by tomorrow at 11:00 AM", bad: true }]);
  });
  it("finds a cleaner in two places at once, on the later visit, even past a short one in between", () => {
    const jo = [member("Jo Park")];
    const rows = [
      visit({ jobId: "a", crew: jo }),
      visit({ jobId: "b", customer: "Priya", startsAt: at("09:30"), endsAt: at("10:00"), crew: jo }),
      visit({ jobId: "c", startsAt: at("11:00"), endsAt: at("13:00"), crew: jo }),
      visit({ jobId: "d", startsAt: at("13:00"), endsAt: at("14:00"), crew: jo }),
      visit({ jobId: "e", startsAt: at("09:00"), crew: jo, status: "cancelled" }),
      visit({ jobId: "f", startsAt: at("10:00"), offers: [offer("Jo Park")], openPlaces: 1 }),
    ];
    const found = clashesIn(rows, TZ);
    expect([...found.keys()]).toEqual(["b", "c"]);
    expect(found.get("c")).toBe("Jo is at Lakeview until 12:00 PM");
  });
  it("adds only what can't wait", () => {
    expect(flagsOf(visit(), at("08:00"), TZ)).toEqual([]);
    expect(flagsOf(visit({ hardDeadlineAt: at("11:00") }), 0, TZ)).toEqual([{ say: "Must be done by 11:00 AM", bad: true }]);
    expect(flagsOf(visit({ openPlaces: 1 }), at("08:00"), TZ)).toEqual([{ say: "Starts in 1 h", bad: false }]);
    expect(flagsOf(visit({ openPlaces: 1 }), at("09:20"), TZ)).toEqual([{ say: "Should have started", bad: true }]);
    expect(flagsOf(visit({ requiredCrew: 2, acceptedCrew: 1, hasLead: false }), 0, TZ)).toEqual([{ say: "Nobody leads it yet", bad: false }]);
  });
  it("puts a finished visit to look over after what can still go wrong", () => {
    const rows = [visit({ jobId: "done", group: "awaiting_completion_review", startsAt: 1 }), visit({ jobId: "late", startsAt: 9 }), visit({ jobId: "soon", startsAt: 5 })];
    expect(rows.sort(yourMoveOrder).map((row) => row.jobId)).toEqual(["soon", "late", "done"]);
  });
  it("always has a true headline", () => {
    expect(boardTitle([visit()], 1, "today")).toBe("1 needs you.");
    expect(boardTitle([visit({ openPlaces: 2 })], 0, "today")).toBe("2 places to fill today.");
    expect(boardTitle([visit()], 0, "tomorrow")).toBe("Everyone’s covered tomorrow.");
    expect(boardTitle([visit({ group: "closed", status: "completed" })], 0, "today")).toBe("Nothing left to do today.");
    expect(boardTitle([], 0, "this week")).toBe("Nothing booked this week.");
  });
  it("reads a time once when both halves are in the same part of the day", () => {
    expect(spanWords(at("15:00"), at("18:00"), TZ)).toBe("3:00 to 6:00 PM");
    expect(spanWords(at("11:30"), at("13:30"), TZ)).toBe("11:30 AM to 1:30 PM");
  });
});

const everyDay = (startMinute: number, endMinute: number) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute, endMinute }));
const booked = (from: string, to: string, kind = "accepted", id = from) => ({ jobId: id, assignmentId: id, kind, role: null, startsAt: at(from), endsAt: at(to) });
const cleaner = (over: Record<string, unknown> = {}) => ({ cleanerId: "jo", name: "Jo Park", windows: everyDay(480, 960), timeOff: [], commitments: [], ...over }) as unknown as Cleaner;
const [monday] = daysOf(at("00:00"), 1, TZ);
const load = (over: Record<string, unknown>, now = 0) => loadOf(cleaner(over), monday, 30, TZ, now);

describe("how much of a cleaner's day is taken", () => {
  it("counts the hours they gave, less time off, and what is accepted apart from what is only held", () => {
    const day = load({ commitments: [booked("09:00", "12:00"), booked("13:00", "14:00", "offered")], timeOff: [{ startsAt: at("15:00"), endsAt: at("20:00") }] });
    expect(day).toMatchObject({ hours: 420, booked: 180, held: 60, asked: 1, free: 180, off: "part", gaps: [[480, 540], [720, 780], [840, 900]] });
    expect(loadWords(day)).toEqual({ say: "4 of 7 h", tone: "free" });
    expect(dayWords(day)).toEqual({ say: "1 answer to come", tone: "none" });
  });
  it("counts only what is left of today, and nothing of a day gone by", () => {
    expect(load({}, at("14:00")).free).toBe(120);
    expect(load({}, at("09:00", "2026-12-15")).free).toBe(0);
  });
  it("says free, full, off, time off, and when no hours were given", () => {
    expect(loadWords(load({})).say).toBe("Free");
    expect(dayWords(load({})).say).toBe("Free 8 to 4");
    expect(loadWords(load({ commitments: [booked("08:00", "16:00")] })).say).toBe("Full");
    expect(dayWords(load({ commitments: [booked("08:00", "16:00")] })).say).toBe("Full");
    // Late in the day with little booked: there is no time left, which isn't a full day.
    expect(dayWords(load({ commitments: [booked("09:00", "11:00")] }, at("15:30"))).say).toBe("No time left");
    expect(loadWords(load({ windows: [{ weekday: 2, startMinute: 0, endMinute: 60 }] })).say).toBe("Off");
    expect(loadWords(load({ timeOff: [{ startsAt: at("00:00"), endsAt: at("00:00", "2026-12-16") }] })).say).toBe("Time off");
    expect(loadWords(load({ windows: [] })).say).toBe("No hours");
    expect(loadWords(load({ windows: [], commitments: [booked("09:00", "12:00")] }))).toEqual({ say: "3 h", tone: "plain" });
    expect(dayWords(load({ windows: [], commitments: [booked("09:00", "12:00")] })).say).toBe("3 hours booked");
  });
  it("names what is wrong, the worst first, and is red only for what can't happen", () => {
    expect(loadWords(load({ commitments: [booked("09:00", "12:00"), booked("11:00", "13:00")] }))).toEqual({ say: "Clash", tone: "bad" });
    expect(loadWords(load({ commitments: [booked("09:00", "12:00"), booked("11:00", "13:00", "offered")] }))).toEqual({ say: "Asked twice", tone: "free" });
    expect(loadWords(load({ commitments: [booked("09:00", "12:00"), booked("12:10", "13:00")] }))).toEqual({ say: "Tight", tone: "free" });
    expect(loadWords(load({ commitments: [booked("15:00", "18:00")] }))).toEqual({ say: "Outside hours", tone: "free" });
    expect(loadWords(load({ commitments: [booked("09:00", "10:00")], timeOff: [{ startsAt: at("08:00"), endsAt: at("12:00") }] }))).toEqual({ say: "Time off", tone: "bad" });
    expect(problemsFor(cleaner({ commitments: [booked("09:00", "12:00"), booked("12:10", "13:00")] }), monday, 30, TZ).get("12:10")).toEqual([{ kind: "tight", words: "10 minutes after the one before. You keep 30." }]);
  });
  it("finds two accepted visits at once even with an unanswered offer between them", () => {
    const commitments = [booked("08:00", "15:00"), booked("09:00", "10:00", "offered"), booked("11:00", "13:00")];
    const found = problemsFor(cleaner({ commitments }), monday, 30, TZ);
    expect(["08:00", "09:00", "11:00"].map((id) => found.get(id)!.map((row) => row.kind))).toEqual([["asked", "clash"], ["asked"], ["clash"]]);
    expect(loadWords(load({ commitments }))).toEqual({ say: "Clash", tone: "bad" });
    // The one that ends last is the one they come from.
    expect(problemsFor(cleaner({ commitments: [booked("08:00", "15:00"), booked("09:00", "10:00"), booked("15:10", "15:50")] }), monday, 30, TZ).get("15:10")).toEqual([{ kind: "tight", words: "10 minutes after the one before. You keep 30." }]);
  });
  it("keeps a day right across a clock change", () => {
    const days = daysOf(at("00:00", "2026-03-07"), 3, TZ);
    expect(days.map((day) => (day.to - day.from) / 3_600_000)).toEqual([24, 23, 24]);
    expect(days.map((day) => day.weekday)).toEqual([6, 0, 1]);
    expect(loadOf(cleaner(), days[1], 30, TZ, 0).hours).toBe(480);
  });
});

describe("which day to see to first", () => {
  const plan = (jobs: Visit[], cleaners: Cleaner[] = [cleaner()], length = 7) => planOf({ jobs, cleaners, travelBufferMinutes: 30 } as never, daysOf(at("00:00"), length, TZ), TZ, 0).days;
  const open = (date: string, hours: number, places = 1) => visit({ jobId: `${date}${hours}`, openPlaces: places, group: "needs_staffing", startsAt: at("08:00", date), endsAt: at("08:00", date) + hours * 3_600_000 });
  it("is the one whose work is furthest past the time left for it", () => {
    const days = plan([open("2026-12-14", 2), open("2026-12-14", 1), open("2026-12-14", 1), open("2026-12-17", 5, 2)]);
    expect(scheduleTitle(days, 4, "this week", TZ)).toBe("Thursday is thin.");
    expect(fillWords(shortestDay(days)!.day, TZ)).toEqual({ title: "1 visit is short a cleaner on Thursday.", detail: "8 hours free across the team, and 10 to fill." });
  });
  it("never makes a day short by asking a cleaner who is free for the work", () => {
    const work = open("2026-12-14", 5);
    const before = plan([work]);
    const after = plan([{ ...work, group: "offers_out" } as Visit], [cleaner({ commitments: [booked("08:00", "13:00", "offered")] })]);
    for (const days of [before, after]) {
      expect(scheduleTitle(days, 1, "this week", TZ)).toBe("1 visit to fill this week.");
      expect(fillWords(shortestDay(days)!.day, TZ).detail).toBe("8 hours free across the team, and 5 to fill.");
    }
    // Two visits held for the one cleaner at the same time are still one cleaner's time.
    const twice = plan([open("2026-12-14", 5), open("2026-12-14", 5)], [cleaner({ commitments: [booked("08:00", "13:00", "offered", "a"), booked("08:00", "13:00", "offered", "b")] })]);
    expect(scheduleTitle(twice, 2, "this week", TZ)).toBe("Monday is thin.");
  });
  it("is the one with the most to fill when there is time enough, or when nobody gave their hours", () => {
    expect(scheduleTitle(plan([open("2026-12-14", 1), open("2026-12-15", 1)]), 2, "this week", TZ)).toBe("2 visits to fill this week.");
    const days = plan([open("2026-12-14", 1)], [cleaner({ windows: [] })]);
    expect(shortestDay(days)?.thin).toBe(false);
    expect(fillWords(days[0], TZ).detail).toBe("1 hour to fill. Nobody has given their working hours yet.");
  });
  it("says a clash, a covered week and an empty one", () => {
    const clash = [cleaner({ commitments: [booked("09:00", "12:00"), booked("11:00", "13:00")] })];
    expect(scheduleTitle(plan([], clash, 1), 2, "today", TZ)).toBe("One clash today.");
    expect(scheduleTitle(plan([visit()]), 1, "this week", TZ)).toBe("Everyone’s covered this week.");
    expect(scheduleTitle(plan([]), 0, "this week", TZ)).toBe("Nothing booked this week.");
    expect(shortestDay(plan([]))).toBeNull();
  });
});
