/**
 * What the open visit says at a glance, from facts in the shape the server returns them (tests/fixtures/fieldScreens.json).
 * The rules that matter: nothing is claimed that no record says, the worst thing comes first, one role is never offered
 * another's action, and what has happened is never mixed with what is expected.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { exceptionOf, expected, nextOf, onSite, presence, primaryOf, recorded, stateOf, type Member, type Row, type VisitData } from "./glance";

const TZ = "America/Chicago";
const MINUTE = 60_000;
const sample = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../../../tests/fixtures/fieldScreens.json"), "utf8")) as { visit: VisitData };
const base = sample.visit.row;
/** 10:00 AM to 12:00 PM, with half an hour to arrive in. */
const TEN = base.startsAt;
const at = (minutes: number) => TEN + minutes * MINUTE;

const member = (name: string, over: Partial<Member> = {}): Member => ({ ...base.crew[0]!, assignmentId: `as-${name}` as never, cleanerId: `cl-${name}` as never, name, role: null, arrival: "not_due", checkedInAt: null, completion: null, late: null, contactStage: null, affectedLaterJobs: [], messages: [], phone: "+15550100", hasPhone: true, acceptedAt: at(-1500), reconfirmed: null, departed: null, departureFlaggedAt: null, next: null, steps: null, noShowNotYet: null, ...over });
type Over = Partial<Omit<Row, "field">> & { execution?: Row["field"]["dims"]["execution"]; quality?: Row["field"]["dims"]["quality"]["state"]; attention?: string[]; next?: Row["field"]["next"]; time?: Partial<Row["field"]["time"]> };
function visit({ execution = "scheduled", quality = "not_submitted", attention = [], next = { words: "Crew arrives in the window.", owner: "cleaner" }, time, ...over }: Over = {}): Row {
  const crew = over.crew ?? [member("Alex Reed"), member("Sam Ito")];
  return { ...base, startsAt: TEN, endsAt: at(120), arrivalEndsAt: at(30), requiredCrew: 2, acceptedCrew: crew.length, openPlaces: Math.max(0, 2 - crew.length), offers: [], openReports: [], pendingApprovalIds: [], noShows: [], drops: [], ...over, crew, field: { ...base.field, next, attention: attention.map((code) => ({ code, words: code })), time: { checkoutMissing: false, correctionsPending: 0, sessionsOpen: 0, ...time }, dims: { ...base.field.dims, execution, quality: { ...base.field.dims.quality, state: quality } } } };
}
const here = (minutes: number): Partial<Member> => ({ arrival: "checked_in", checkedInAt: at(minutes) });
const late = (eta: number, reason?: string): Partial<Member> => ({ arrival: "late_with_eta", late: { reportedAt: at(-11), etaAt: at(eta), ...(reason ? { reason } : {}) } });

describe("where each cleaner stands", () => {
  const says = (over: Partial<Member>, now: number) => presence(member("Sam Ito", over), visit(), now, TZ);

  it("keeps accepted, still coming, on the way, late and arrived apart, and never makes the booked time an ETA", () => {
    expect(says({}, at(-60))).toEqual({ kind: "later", words: "Due 10:00 AM", note: "Accepted" });
    expect(says({ reconfirmed: { at: at(-1400), via: "link" } }, at(-60)).note).toBe("Said they’re still coming");
    expect(says({ departed: { at: at(-24), via: "link" } }, at(-20))).toEqual({ kind: "coming", words: "On the way", note: "Said so at 9:36 AM" });
    expect(says({ departed: { at: at(-24), via: "link", etaAt: at(5) } }, at(-20)).note).toBe("They said about 10:05 AM");
    expect(says(late(25, "Flat tire"), at(12))).toEqual({ kind: "coming", words: "Expected 10:25 AM", note: "Running late: “Flat tire”" });
    expect(says(here(-2), at(12))).toEqual({ kind: "here", words: "On site", note: "Checked in 9:58 AM" });
    for (const [over, now] of [[{}, at(-60)], [{ departed: { at: at(-24), via: "link" } }, at(-20)], [{ arrival: "due" }, at(5)]] as [Partial<Member>, number][]) expect(JSON.stringify(says(over, now)), "no arrival is claimed").not.toMatch(/On site|Expected|Checked in/);
  });

  it("says a check-in is missing without calling it a no-show, until a person can decide one", () => {
    expect(says({ arrival: "due" }, at(5))).toMatchObject({ words: "Due by 10:30 AM", note: "No check-in yet" });
    expect(says({ arrival: "not_checked_in" }, at(35))).toEqual({ kind: "missing", words: "No check-in", note: "The window ended at 10:30 AM" });
    expect(says({ arrival: "due", late: { reportedAt: at(-11), etaAt: at(10) } }, at(15))).toEqual({ kind: "missing", words: "No check-in", note: "Their ETA was 10:10 AM" });
    expect(says({ arrival: "no_show_suspected" }, at(70))).toMatchObject({ words: "Possible no-show", note: "A person decides" });
  });

  it("counts someone who has submitted as finished, never as on site", () => {
    const done = { completion: { submittedAt: at(118), incomplete: false } };
    expect(onSite(visit({ crew: [member("Alex", here(-2)), member("Sam")] }))).toBe("1 of 2 on site");
    expect(onSite(visit({ crew: [member("Alex", { ...here(-2), ...done }), member("Sam", here(-1))] }))).toBe("1 of 2 on site");
    expect(onSite(visit({ crew: [member("Alex", { ...here(-2), ...done }), member("Sam", { ...here(-1), ...done })] }))).toBe("2 of 2 submitted");
    // Two were needed and one came: finishing alone is not the crew having finished.
    expect(onSite(visit({ crew: [member("Alex", { ...here(-2), ...done })] }))).toBe("0 of 2 on site");
  });
});

describe("the visit in a few words", () => {
  const report = { ...base.openReports[0]!, status: "awaiting_decision" as const };
  it("puts what needs a person first, and says completed only for a visit a person closed", () => {
    const cases: [string, string, Over][] = [
      ["Crew confirmed", "plain", {}],
      ["Crew arriving", "wait", { execution: "in_progress", crew: [member("Alex", here(-2)), member("Sam", late(25))] }],
      ["Working", "live", { execution: "in_progress", crew: [member("Alex", here(-2)), member("Sam", here(-1))] }],
      ["Crew needs an answer", "bad", { execution: "in_progress", crew: [member("Alex", here(-2)), member("Sam", late(25))], openReports: [report] }],
      ["No check-in", "bad", { crew: [member("Alex", here(-2)), member("Sam", { arrival: "operator_alerted" })] }],
      ["Possible no-show", "bad", { crew: [member("Alex", here(-2)), member("Sam", { arrival: "no_show_suspected" })], openReports: [report] }],
      ["Waiting for review", "plain", { execution: "submitted", quality: "reviewing" }],
      ["Submitted, not reviewed", "bad", { execution: "submitted", quality: "failed" }],
      ["Submitted, reviewed", "plain", { execution: "submitted", quality: "complete" }],
      ["Completed", "good", { execution: "completed", quality: "complete" }],
      ["Cancelled", "plain", { execution: "canceled" }],
    ];
    for (const [words, tone, over] of cases) expect(stateOf(visit(over), at(12)), words).toEqual({ words, tone });
    // Every task ticked is not a finished visit.
    expect(stateOf(visit({ execution: "in_progress", crew: [member("Alex", here(-2)), member("Sam", here(-1))], checklist: { total: 12, done: 12, skipped: 0 } }), at(100)).words).toBe("Working");
  });

  it("raises an open place only once the server says it needs a person", () => {
    expect(stateOf(visit({ crew: [member("Alex")] }), at(-5000))).toEqual({ words: "1 place open", tone: "plain" });
    expect(stateOf(visit({ crew: [member("Alex")], attention: ["staffing"] }), at(-300))).toEqual({ words: "1 place open", tone: "bad" });
  });
});

describe("what is next, and what can be done", () => {
  it("names the owner and, for a cleaner not here yet, Dispatch's own next step at its own time", () => {
    const crew = [member("Alex Reed", here(-2)), member("Sam Ito", { ...late(25), next: { at: at(40), key: "missing_check_in", words: "Dispatch asks where they are if there's no check-in" } })];
    const row = visit({ execution: "in_progress", crew, next: { words: "Crew finishes and submits the visit.", owner: "cleaner" } });
    expect(nextOf(row, null)).toEqual({ owner: "Dispatch", words: "Text Sam if they haven’t checked in", when: { at: at(40), as: "at" }, hold: null });
    // A pause is said beside it, except where Dispatch only tells the office.
    expect(nextOf(row, "Dispatch is paused, so nothing goes until it's resumed.")?.hold).toMatch(/paused/);
    expect(nextOf(visit({ crew: [member("Sam Ito", { next: { at: at(-15), key: "departure_flag", words: "x" } })] }), "Dispatch is paused.")).toMatchObject({ words: "Tell you if Sam hasn’t said they left", hold: null });
    expect(nextOf(visit({ execution: "in_progress", crew: [member("Alex", here(-2))], next: { words: "Crew finishes and submits the visit.", owner: "cleaner" } }), null)).toMatchObject({ owner: "The crew", when: { at: at(120), as: "by" } });
    // Anything the server puts first stays first.
    expect(nextOf(visit({ crew, next: { words: "Respond to the crew's issue.", owner: "dispatch" } }), null)).toMatchObject({ owner: "Dispatch", words: "Respond to the crew's issue" });
    expect(nextOf(visit({ next: null }), null)).toBeNull();
  });

  it("says what is in the way in one sentence, from the record", () => {
    const now = at(12);
    expect(exceptionOf(visit(), now, TZ)).toBeNull();
    expect(exceptionOf(visit({ crew: [member("Alex", here(-2)), member("Sam Ito", late(25))] }), now, TZ)).toMatchObject({ title: "Sam is running late", words: "Their ETA is 10:25 AM, before the arrival window ends at 10:30 AM." });
    expect(exceptionOf(visit({ crew: [member("Sam Ito", late(45))] }), now, TZ)?.words).toContain("after the arrival window ends");
    expect(exceptionOf(visit({ crew: [member("Alex Reed", late(20)), member("Sam Ito", late(25))] }), now, TZ)?.title).toBe("Alex and Sam are running late");
    expect(exceptionOf(visit({ crew: [member("Alex Reed", { arrival: "not_checked_in" }), member("Sam Ito", { arrival: "cleaner_asked" })] }), at(45), TZ)).toMatchObject({ title: "Alex and Sam haven’t checked in", words: "The arrival window ended at 10:30 AM." });
  });

  it("offers one action, and only one the role may do", () => {
    const sam = member("Sam Ito", late(25));
    const both: Over = { execution: "in_progress", crew: [member("Alex", here(-2)), sam] };
    expect(primaryOf(visit(both), true, at(12))).toMatchObject({ kind: "text", label: "Text Sam" });
    expect(primaryOf(visit(both), false, at(12)), "the office role can't text a cleaner").toBeNull();
    expect(primaryOf(visit({ ...both, crew: [{ ...sam, hasPhone: false }] }), true, at(12))).toMatchObject({ kind: "member", label: "Reach Sam" });
    expect(primaryOf(visit({ crew: [member("Sam Ito", { arrival: "no_show_suspected" })] }), true, at(70))).toMatchObject({ kind: "member", label: "Decide about Sam" });
    const report = { ...base.openReports[0]!, status: "awaiting_decision" as const };
    expect(primaryOf(visit({ ...both, openReports: [report] }), true, at(12))).toMatchObject({ kind: "section", label: "Answer the issue", tab: "progress", focus: "issue" });
    expect(primaryOf(visit({ ...both, openReports: [report] }), false, at(12))).toMatchObject({ label: "Read the issue" });
    expect(primaryOf(visit({ pendingApprovalIds: ["ap1" as never] }), false, at(-300))).toMatchObject({ kind: "approval", label: "See Dispatch’s proposal" });
    expect(primaryOf(visit({ execution: "submitted", quality: "human_decision" }), true, at(130))).toMatchObject({ tab: "quality" });
    expect(primaryOf(visit({ execution: "submitted", quality: "reviewing", time: { correctionsPending: 1 } }), false, at(130)), "time records are not the office role's").toMatchObject({ label: "See what they submitted" });
    expect(primaryOf(visit({ execution: "canceled", openReports: [report] }), true, at(12))).toBeNull();
    expect(primaryOf(visit(), true, at(-300)), "a visit going to plan asks for nothing").toBeNull();
  });
});

describe("the line of the visit", () => {
  it("tells what happened once each, oldest first, in plain words about the visit already open", () => {
    const line = recorded(sample.visit, TZ);
    expect(line.map((e) => e.at)).toEqual([...line.map((e) => e.at)].sort((a, b) => a - b));
    const words = line.map((e) => `${e.who} ${e.words}`);
    expect(words).toContain("Lena checked in");
    expect(words).toContain("Lena accepted the visit");
    expect(words.filter((w) => /check-in|checked in|on site|started the visit/.test(w)), "a check-in is one thing, not three").toHaveLength(1);
    expect(words.join("\n")).not.toMatch(/by link|Dana Whitfield|recorded that/);
    // Each message is in it with what is known about whether it arrived. One that has not gone is not something that happened.
    const waiting = { ...sample.visit.said[0]!, id: "m-held" as never, state: "waiting" as const };
    const texts = recorded({ ...sample.visit, said: [...sample.visit.said, waiting] }, TZ).filter((e) => e.message);
    expect(texts).toHaveLength(sample.visit.said.length);
    expect(texts[0]).toMatchObject({ who: expect.stringMatching(/^Text to /), message: "delivered" });
  });

  it("folds a run of ticks by one person into a line, and starts again after anything else", () => {
    const tick = (id: string, minutes: number, label = "Lena (by link)") => ({ ...sample.visit.activity[0]!, id: id as never, at: at(minutes), type: "job.checklist_item_set", actor: { kind: "system" as const, agent: null, label }, text: "updated the checklist on the visit" });
    const other = { ...tick("x", 9), type: "job.report_added", text: "reported an issue from the visit" };
    const line = recorded({ ...sample.visit, said: [], activity: [tick("a", 4), tick("b", 6), tick("c", 8), other as never, tick("d", 10), tick("e", 11, "Rosa (by link)")] as never }, TZ);
    expect(line.map((e) => `${(e.at - TEN) / MINUTE} ${e.who} ${e.words}`)).toEqual(["8 Lena updated the checklist 3 times since 10:04 AM", "9 Lena reported an issue from the visit", "10 Lena updated the checklist on the visit", "11 Rosa updated the checklist on the visit"]);
  });

  const options: { now: number; hold: string | null; qualityPaused: boolean } = { now: at(12), hold: null, qualityPaused: false };
  const words = (row: Row, over: Partial<typeof options> = {}) => expected(row, { ...options, ...over }).map((step) => `${step.at === null ? "later" : (step.at - TEN) / MINUTE}: ${step.words} (${step.when})`);

  it("expects only what a record gives a time for, soonest first", () => {
    const row = visit({ execution: "in_progress", crew: [member("Alex Reed", here(-2)), member("Sam Ito", { ...late(25), next: { at: at(40), key: "missing_check_in", words: "x" } })] });
    expect(words(row)).toEqual(["25: Sam arrives (Their own ETA)", "40: Dispatch asks where Sam is (Only if there’s no check-in)", "120: The crew finishes and submits the visit (Booked until)", "later: Quality reviews the work (After they submit)"]);
    expect(words(row, { hold: "Dispatch is paused." })[1]).toContain("(Dispatch is paused.)");
    // Nobody who gave no time is given one: they are due at the booked start, which is not an arrival.
    expect(words(visit(), { now: at(-60) }).filter((w) => /Alex|Sam/.test(w))).toEqual(["0: Alex is due (The arrival window opens)", "0: Sam is due (The arrival window opens)"]);
  });

  it("follows a submission to its close, says when Quality is paused, and expects nothing of a closed or cancelled visit", () => {
    expect(words(visit({ execution: "submitted", quality: "reviewing" }))).toEqual(["later: Quality reviews the work (Under way)", "later: A person closes the visit (After the review)"]);
    expect(words(visit({ execution: "submitted", quality: "pending" }), { qualityPaused: true })[0]).toContain("Waiting: Quality is paused");
    expect(words(visit({ execution: "submitted", quality: "complete" }))).toEqual(["later: A person closes the visit (Ready to close)"]);
    expect(words(visit({ execution: "completed" }))).toEqual([]);
    expect(words(visit({ execution: "canceled" }))).toEqual([]);
    expect(words(visit({ execution: "in_progress" }), { now: at(150) })).toContain("later: The crew finishes and submits the visit (The booked end has passed)");
  });
});
