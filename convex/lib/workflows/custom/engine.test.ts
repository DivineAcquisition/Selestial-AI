/** The evaluator, the checks and the simulator, on a clock the test controls. */
import { describe, expect, it } from "vitest";

import { ACTIONS, RECORD_TYPES, TRIGGERS } from "./catalog";
import { checkDefinition, claimsOf, mostMessages, publishable } from "./check";
import { changesBetween, publicationOf } from "./describe";
import { advance, groupTruth, settle, startState, waitEnds, windowOpens, type Facts, type RunState } from "./engine";
import { CALLOUT_COVER, COMMERCIAL_FOLLOW_UP, RECRUITER_REMINDER } from "./fixtures";
import { ordinaryFacts, testWorkflow } from "./simulate";
import { definitionKey, type Definition, type Step } from "./types";

const TZ = "America/Chicago";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Tuesday March 2, 2027, 10:00 in Chicago. */
const TUESDAY = Date.UTC(2027, 2, 2, 16, 0);
const local = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at)).replace(/\u202f/g, " ");
const go = (def: Definition, state: RunState, facts: Facts, now: number, record: "application" | "proposal" | "cover" = "application") => advance(def, record, state, facts, { now, timezone: TZ, hours: [] }, RECORD_TYPES[record].amount);
const edit = (def: Definition, change: (copy: Definition) => void): Definition => {
  const copy = structuredClone(def);
  change(copy);
  return copy;
};
const step = <K extends Step["kind"]>(def: Definition, id: string) => def.steps.find((one) => one.id === id) as Extract<Step, { kind: K }>;

describe("conditions", () => {
  it("keeps not known apart from no", () => {
    const facts = { a: true, b: null, n: 5 };
    const is = (fact: string, value: boolean) => ({ fact, op: "is" as const, value });
    expect(groupTruth({ match: "all", conditions: [is("a", true), is("b", true)] }, facts)).toBe("unknown");
    expect(groupTruth({ match: "all", conditions: [is("a", false), is("b", true)] }, facts)).toBe("no");
    expect(groupTruth({ match: "any", conditions: [is("a", true), is("b", true)] }, facts)).toBe("yes");
    expect(groupTruth({ match: "any", conditions: [is("a", false), is("missing", true)] }, facts)).toBe("unknown");
    expect(groupTruth({ match: "all", conditions: [{ fact: "n", op: "more_than", value: 5 }] }, facts)).toBe("no");
    expect(groupTruth({ match: "all", conditions: [{ fact: "n", op: "at_least", value: 5 }] }, facts)).toBe("yes");
  });
});

describe("stops", () => {
  it("don't end a workflow for what its own step did, and end it for the same thing done by someone else", () => {
    const def: Definition = {
      trigger: { key: "prospect_interested" },
      start: "hand",
      steps: [
        { id: "hand", kind: "action", action: "prospector.hand_to_sales", control: "automatic", next: "call", onFailure: "person" },
        { id: "call", kind: "action", action: "team.open_task", inputs: { title: "Call them", note: "Today.", due_hours: 8 }, control: "automatic", next: "done", onFailure: "person" },
        { id: "done", kind: "end", outcome: "done" },
      ],
      settings: { stopWhen: [], maxMessages: 0, endAfterDays: 7, again: false },
    };
    const facts = { ...ordinaryFacts("prospect"), with_sales: false };
    const ctx = { now: TUESDAY, timezone: TZ, hours: [] };
    const first = advance(def, "prospect", startState(def, TUESDAY), facts, ctx);
    expect(first.move).toMatchObject({ kind: "act", step: { id: "hand" } });
    const handed = settle(def, first.state, { kind: "done", words: "Handed to Sales." }, TUESDAY);
    expect(advance(def, "prospect", handed.state, { ...facts, with_sales: true }, ctx).move).toMatchObject({ kind: "act", step: { id: "call" } });
    // Someone else handed it over first.
    expect(advance(def, "prospect", startState(def, TUESDAY), { ...facts, with_sales: true }, ctx).move).toMatchObject({ kind: "stop", fact: "with_sales" });
    // They asked not to be contacted: nothing excuses that.
    expect(advance(def, "prospect", handed.state, { ...facts, with_sales: true, asked_to_stop: true }, ctx).move).toMatchObject({ kind: "stop", fact: "asked_to_stop" });
    // The test tells the same story as the live run.
    const run = testWorkflow(def, "Route interested businesses", { startAt: TUESDAY, timezone: TZ, company: "Alpha Cleaning" });
    expect(run.passed).toBe(true);
    expect(run.cases.find((one) => one.kind === "path")!.trail.map((row) => row.stepId)).toEqual(expect.arrayContaining(["hand", "call", "done"]));
  });
});

describe("waits", () => {
  it("keeps the clock time over both clock changes, and counts hours exactly", () => {
    // Clocks go forward on March 14, 2027 and back on November 7, 2027.
    const saturday = Date.UTC(2027, 2, 13, 15, 0); // 9:00 AM
    expect(local(waitEnds({ amount: 1, unit: "days" }, saturday, TZ, []))).toBe("Sun, Mar 14, 9:00 AM");
    expect(waitEnds({ amount: 1, unit: "days" }, saturday, TZ, []) - saturday).toBe(23 * HOUR);
    expect(waitEnds({ amount: 24, unit: "hours" }, saturday, TZ, []) - saturday).toBe(24 * HOUR);
    const autumn = Date.UTC(2027, 10, 6, 14, 0); // 9:00 AM
    expect(waitEnds({ amount: 1, unit: "days" }, autumn, TZ, []) - autumn).toBe(25 * HOUR);
  });
  it("counts business days by the company's own week", () => {
    const friday = Date.UTC(2027, 2, 5, 16, 0);
    expect(local(waitEnds({ amount: 1, unit: "business_days" }, friday, TZ, []))).toBe("Mon, Mar 8, 10:00 AM");
    expect(local(waitEnds({ amount: 1, unit: "business_days" }, friday, TZ, [{ weekday: 6, startMinute: 480, endMinute: 900 }]))).toBe("Sat, Mar 6, 10:00 AM");
  });
  it("opens the sending hours on the company's clock", () => {
    const window = { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] };
    expect(windowOpens(window, TUESDAY, TZ)).toBe(TUESDAY);
    expect(local(windowOpens(window, Date.UTC(2027, 2, 5, 23, 0), TZ)!)).toBe("Mon, Mar 8, 9:00 AM"); // Friday 5:00 PM: closed at 5:00 exactly
    expect(windowOpens({ ...window, days: [] }, TUESDAY, TZ)).toBeNull();
  });
});

describe("the walk", () => {
  const facts = ordinaryFacts("application");

  it("waits, checks again, hands over one action, and never does it twice", () => {
    let { state, move } = go(RECRUITER_REMINDER, startState(RECRUITER_REMINDER, TUESDAY), facts, TUESDAY);
    expect(move).toMatchObject({ kind: "wait", until: TUESDAY + DAY });
    ({ state, move } = go(RECRUITER_REMINDER, state, facts, TUESDAY + DAY - 1));
    expect(move.kind).toBe("wait");
    ({ state, move } = go(RECRUITER_REMINDER, state, facts, TUESDAY + DAY));
    expect(move).toMatchObject({ kind: "act", opKey: "remind:1", ask: false });
    // Asked again while it is acting (a second worker, a retried job): the same operation, not another.
    const again = go(RECRUITER_REMINDER, state, facts, TUESDAY + DAY + 5);
    expect(again.move).toMatchObject({ kind: "act", opKey: "remind:1" });
    expect(again.state.visits).toEqual(state.visits);
    const settled = settle(RECRUITER_REMINDER, state, { kind: "done", words: "Sent", message: true }, TUESDAY + DAY + 10);
    expect(settled.state.messages).toBe(1);
    expect(go(RECRUITER_REMINDER, settled.state, facts, TUESDAY + DAY + 11).move.kind).toBe("end");
  });

  it("stops on what happened during the wait, before anything is prepared", () => {
    const { state } = go(RECRUITER_REMINDER, startState(RECRUITER_REMINDER, TUESDAY), facts, TUESDAY);
    expect(go(RECRUITER_REMINDER, state, { ...facts, submitted: true }, TUESDAY + HOUR).move).toEqual({ kind: "stop", fact: "submitted", words: "The application was submitted" });
    expect(go(RECRUITER_REMINDER, state, { ...facts, role_closed: true }, TUESDAY + DAY).move).toMatchObject({ kind: "stop", fact: "role_closed" });
  });

  it("holds for a person when a reason to stop can't be read, and sends an unknown answer its own way", () => {
    const def = edit(RECRUITER_REMINDER, (copy) => (copy.start = "remind"));
    expect(go(def, startState(def, TUESDAY), { ...facts, opted_out: null }, TUESDAY).move).toMatchObject({ kind: "person" });
    const { state } = go(RECRUITER_REMINDER, startState(RECRUITER_REMINDER, TUESDAY), facts, TUESDAY);
    const later = go(RECRUITER_REMINDER, state, { ...facts, link_works: null }, TUESDAY + DAY);
    expect(later.trail.map((row) => row.exit)).toContain("unknown");
    expect(later.move.kind).toBe("person");
  });

  it("asks the owner only above the limit, and when the amount isn't known", () => {
    const def = edit(COMMERCIAL_FOLLOW_UP, (copy) => (copy.start = "first"));
    const at = (amount: number | null) => go(def, startState(def, TUESDAY), { ...ordinaryFacts("proposal"), amount }, TUESDAY, "proposal").move;
    expect(at(1_999_99)).toMatchObject({ kind: "act", ask: false });
    expect(at(2_000_00)).toMatchObject({ kind: "act", ask: false });
    expect(at(2_000_01)).toMatchObject({ kind: "act", ask: true, askWhy: "The amount is over your $2,000 limit." });
    expect(at(null)).toMatchObject({ kind: "act", ask: true });
  });

  it("holds messages for the sending hours and checks again when they open", () => {
    const evening = Date.UTC(2027, 2, 2, 23, 30); // Tuesday 5:30 PM
    const def = edit(COMMERCIAL_FOLLOW_UP, (copy) => (copy.start = "first"));
    const { state, move } = go(def, startState(def, evening), ordinaryFacts("proposal"), evening, "proposal");
    expect(move).toMatchObject({ kind: "wait", why: "window" });
    const opens = (move as { until: number }).until;
    expect(local(opens)).toBe("Wed, Mar 3, 9:00 AM");
    expect(go(def, state, { ...ordinaryFacts("proposal"), replied: true }, opens, "proposal").move).toMatchObject({ kind: "stop", fact: "replied" });
    expect(go(def, state, { ...ordinaryFacts("proposal"), replied: null }, opens, "proposal").move.kind).toBe("person");
    expect(go(def, state, ordinaryFacts("proposal"), opens, "proposal").move).toMatchObject({ kind: "act", opKey: "first:1" });
  });

  it("never sends more than allowed, and never goes around forever", () => {
    const loop: Definition = {
      trigger: { key: "proposal_sent" },
      start: "send",
      steps: [
        { id: "send", kind: "action", action: "sales.send_proposal_follow_up", control: "automatic", next: "wait", onFailure: "person" },
        { id: "wait", kind: "wait", wait: { amount: 1, unit: "days" }, next: "send" },
      ],
      settings: { stopWhen: ["replied"], maxMessages: 3, endAfterDays: 60, again: false },
    };
    expect(publishable(checkDefinition(loop))).toBe(true);
    const result = testWorkflow(loop, "Loop");
    expect(result.cases[0]).toMatchObject({ outcome: "person", passed: true });
    expect(result.cases[0].messages).toHaveLength(3);
    const busy = edit(loop, (copy) => (step<"wait">(copy, "wait").wait = { amount: 10, unit: "minutes" }));
    expect(checkDefinition(busy).map((row) => row.words).join()).toMatch(/around this circle/);
  });
});

describe("checks before publishing", () => {
  it("passes the three journeys and says what each one takes on", () => {
    for (const def of [RECRUITER_REMINDER, COMMERCIAL_FOLLOW_UP, CALLOUT_COVER]) expect(checkDefinition(def).filter((row) => row.level === "error")).toEqual([]);
    expect(claimsOf(RECRUITER_REMINDER)).toEqual(["application.reminders"]);
    expect(claimsOf(CALLOUT_COVER)).toEqual(["cover.search", "visit.client_updates"]);
    expect(mostMessages(COMMERCIAL_FOLLOW_UP)).toBe(2);
    expect(publicationOf(CALLOUT_COVER)!.contacts).toEqual(["your cleaners, to offer the visit", "the client"]);
    // The texts Dispatch sends to cleaners cost money too, so they are named beside the workflow's own message.
    expect(publicationOf(CALLOUT_COVER)!.usage).toEqual(["Up to 1 message for each call-out, at your usual rates", "Dispatch's texts to up to 5 cleaners for each call-out, at your usual rates"]);
    expect(publicationOf(COMMERCIAL_FOLLOW_UP)).toMatchObject({ contacts: ["the customer"], mostMessages: 2, hours: "9am to 5pm, Monday to Friday, on your company's clock", approvals: ["Follow up on the proposal: above $2,000"] });
  });

  it("refuses made-up actions, actions a person must do, wrong records, loose ends and unknown facts", () => {
    const words = (change: (copy: Definition) => void) => checkDefinition(edit(RECRUITER_REMINDER, change)).filter((row) => row.level === "error").map((row) => row.words).join("\n");
    expect(words((d) => (step<"action">(d, "remind").action = "recruiter.hire_them"))).toMatch(/doesn't have an action/);
    expect(words((d) => (step<"action">(d, "remind").action = "recruiter.decide"))).toMatch(/Only a person makes hiring decisions/);
    expect(words((d) => (step<"action">(d, "remind").action = "sales.send_quote_follow_up"))).toMatch(/works on quotes, and this workflow works on applications/);
    expect(words((d) => (step<"action">(d, "remind").inputs = { bcc: "everyone" }))).toMatch(/isn't a setting/);
    expect(words((d) => (step<"action">(d, "remind").next = null))).toMatch(/Connect this/);
    expect(words((d) => (step<"check">(d, "ready").when.conditions = [{ fact: "credit_score", op: "is", value: true }]))).toMatch(/isn't something Selestial knows/);
    expect(words((d) => (step<"check">(d, "ready").unknown = "gone"))).toMatch(/isn't here/);
    expect(words((d) => (d.settings.maxMessages = 99))).toMatch(/Allow 0 to 10/);
    expect(words((d) => (d.settings.stopWhen = ["submitted"]))).toMatch(/can't be a reason/);
    expect(words((d) => (step<"action">(d, "remind").message = { mode: "exact", subject: "Hi", body: "Finish here: https://example.com" }))).toMatch(/\{link\}/);
    expect(words((d) => (step<"action">(d, "remind").approvalOver = { amountCents: 100, currency: "USD" }))).toMatch(/no amount/);
    expect(words((d) => (d.trigger.key = "moon_is_full"))).toMatch(/isn't something Selestial records/);
  });

  it("identifies what runs, not where it sits: any change to a rule, a word or a connection is a new draft to test", () => {
    const key = definitionKey(RECRUITER_REMINDER);
    expect(definitionKey(edit(RECRUITER_REMINDER, (d) => d.steps.reverse()))).toBe(key);
    expect(definitionKey(edit(RECRUITER_REMINDER, (d) => (step<"check">(d, "ready").no = "person")))).not.toBe(key);
    expect(definitionKey(edit(RECRUITER_REMINDER, (d) => (step<"wait">(d, "wait").wait.amount = 25)))).not.toBe(key);
    expect(changesBetween(RECRUITER_REMINDER, edit(RECRUITER_REMINDER, (d) => (step<"wait">(d, "wait").wait.amount = 48)))[0]).toMatchObject({ label: "Changed" });
    expect(changesBetween(RECRUITER_REMINDER, RECRUITER_REMINDER)).toEqual([]);
  });
});

describe("the test run", () => {
  it("walks every way through, tries every reason to stop, and sends nothing after one", () => {
    for (const def of [RECRUITER_REMINDER, COMMERCIAL_FOLLOW_UP, CALLOUT_COVER]) {
      const result = testWorkflow(def, "Test", { timezone: TZ, company: "Oak Street Cleaning" });
      expect(result.problems).toEqual([]);
      expect(result.passed).toBe(true);
      for (const one of result.cases.filter((row) => row.id.startsWith("stop:"))) expect(one, one.id).toMatchObject({ outcome: "stopped", messages: [] });
      expect(result.cases.find((row) => row.id === "unknown")?.messages).toEqual([]);
    }
  });

  it("shows the commercial follow-up at, under and over the limit, and the exact words", () => {
    const result = testWorkflow(COMMERCIAL_FOLLOW_UP, "Commercial", { timezone: TZ, company: "Oak Street Cleaning" });
    const byId = (id: string) => result.cases.find((row) => row.id === id)!;
    expect(byId("limit:under").approvals).toBe(0);
    expect(byId("limit:at").approvals).toBe(0);
    expect(byId("limit:over").approvals).toBe(2);
    expect(byId("ordinary").messages.map((message) => local(message.at))).toEqual(["Wed, Mar 3, 10:00 AM", "Mon, Mar 8, 10:00 AM"]);
    expect(byId("ordinary").messages[0].body).toContain("[secure link]");
    expect(byId("declined")).toMatchObject({ outcome: "person", messages: [] });
  });

  it("gives the same result for the same draft, and refuses to run a broken one", () => {
    expect(testWorkflow(CALLOUT_COVER, "x")).toEqual(testWorkflow(CALLOUT_COVER, "x"));
    expect(testWorkflow(edit(CALLOUT_COVER, (d) => (step<"action">(d, "find").next = null)), "x")).toMatchObject({ passed: false, cases: [] });
  });
});

describe("the catalog", () => {
  it("offers only steps with a writer behind them, and says why the rest can't be used", () => {
    expect(new Set(ACTIONS.map((row) => row.key)).size).toBe(ACTIONS.length);
    expect(new Set(TRIGGERS.map((row) => row.key)).size).toBe(TRIGGERS.length);
    for (const action of ACTIONS) {
      if (action.status === "supported") expect(action.writer, action.key).toMatch(/\.ts /);
      else expect(action.why, action.key).toBeTruthy();
    }
  });
  it("names only permissions the catalog of permissions has", async () => {
    const { actionDef } = await import("../../permissionCatalog");
    for (const action of ACTIONS) if (action.permission) expect(actionDef(action.permission)?.agent, action.key).toBe(action.agent);
  });
});
