/**
 * The Test run for "Cover a cleaner callout": a pure walk of fictional cases through the cover sequence's own
 * decisions. convex/workflowsOakStreet.test.ts checks the same story against the real functions.
 */
import { describe, expect, it } from "vitest";

import { calloutChanges, calloutNotes, checkedCallout, fingerprint, liveCallout, toRule, type CalloutSettings } from "./callout";
import { calloutScenarios, type ScenarioContext } from "./scenarios";
import { longestWait, simulate, type Run, type Scenario } from "./simulate";

const MINUTE = 60_000;
const TZ = "America/Chicago";
const FOUR_PM = Date.UTC(2027, 2, 3, 22, 0);

const CONTEXT: ScenarioContext = {
  companyName: "Oak Street Cleaning",
  timezone: TZ,
  levels: { cover: "execute", urgentHire: "off", broadcast: "off" },
  broadcast: { enabled: false, size: 3 },
};
const FIRST: CalloutSettings = { offerMinutes: 10, withinHours: 24, maxAttempts: 3, careUpdate: false };
const SECOND: CalloutSettings = { offerMinutes: 5, withinHours: 24, maxAttempts: 3, careUpdate: true };

function scenario(key: string, context: ScenarioContext = CONTEXT): Scenario {
  const found = calloutScenarios(context).find((row) => row.key === key);
  if (!found) throw new Error(`no scenario ${key}`);
  return found;
}

/** Minutes after 4:00 PM Wednesday, the step, and the first word of the title (the cleaner's name, where there is one). */
function timeline(run: Run, steps: string[] = ["offer", "wait", "covered", "care", "you", "stopped"]) {
  return run.trace.filter((row) => steps.includes(row.step)).map((row) => [Math.floor((row.at - FOUR_PM) / MINUTE), row.step, row.title.split(" ")[0]]);
}

describe("the callout Test run", () => {
  it("tells the Oak Street story: Priya at 4:00, Mia at 4:05, cover at 4:08, then Care's draft", () => {
    const run = simulate(SECOND, scenario("oak_street"));
    expect(run.passed).toBe(true);
    expect(run.outcome.kind).toBe("covered");
    expect(timeline(run)).toEqual([
      [0, "offer", "Texted"],
      [5, "wait", "Priya"],
      [5, "offer", "Texted"],
      [8, "covered", "Mia"],
      [8, "care", "Care"],
    ]);
    expect(run.trace.filter((row) => row.step === "offer").map((row) => row.title)).toEqual(["Texted Priya (fictional)", "Texted Mia (fictional)"]);
    const care = run.trace.find((row) => row.step === "care")!;
    expect(care.detail).toContain("Hi Dana, a quick update from Oak Street Cleaning: your cleaning on Thu, Mar 4, 9:00 AM is confirmed at the same time. Mia will be your cleaner.");
    expect(care.detail).toContain("Nothing is sent until a person sends it.");
  });

  it("follows the first version of the rule: ten minutes each and no customer update", () => {
    const run = simulate(FIRST, scenario("oak_street"));
    expect(timeline(run)).toEqual([
      [0, "offer", "Texted"],
      [10, "wait", "Priya"],
      [10, "offer", "Texted"],
      [13, "covered", "Mia"],
    ]);
  });

  it("passes every case for the owner's rule, and for Selestial's standard settings", () => {
    for (const settings of [SECOND, FIRST, { offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false }]) {
      const runs = calloutScenarios(CONTEXT).map((row) => simulate(settings, row));
      expect(runs.filter((run) => !run.passed).map((run) => `${run.scenario}: ${run.broken.join(" ")}`)).toEqual([]);
    }
  });

  it("alerts after the asks are used, names each cleaner, and asks nobody else", () => {
    const run = simulate({ ...SECOND, maxAttempts: 2 }, scenario("nobody_answers"));
    expect(run.outcome.kind).toBe("unresolved");
    expect(run.trace.filter((row) => row.step === "offer")).toHaveLength(2);
    const alert = run.trace.find((row) => row.step === "you")!;
    expect(alert.at - FOUR_PM).toBe(10 * MINUTE + 2);
    expect(alert.detail).toBe(
      "Dispatch asked 2 of 2 cleaners and none took the visit: Priya (fictional) did not answer in time; Mia (fictional) did not answer in time. Assign a cleaner yourself by Thu, Mar 4, 9:00 AM. The visit keeps its time; nothing was moved.",
    );
  });

  it("asks everyone eligible when the rule sets no limit, then says nobody is left", () => {
    const run = simulate({ ...SECOND, maxAttempts: null }, scenario("nobody_answers"));
    expect(run.trace.filter((row) => row.step === "offer")).toHaveLength(3);
    expect(run.trace.find((row) => row.step === "you")!.title).toBe("Alerted you: nobody left to ask");
  });

  it("alerts at once when nobody is eligible, and says why each cleaner was left out", () => {
    const run = simulate(SECOND, scenario("nobody_eligible"));
    expect(run.outcome.kind).toBe("unresolved");
    expect(run.trace.filter((row) => row.step === "offer")).toEqual([]);
    expect(run.trace.find((row) => row.step === "find")!.title).toBe("Nobody eligible is free");
  });

  it("holds the first text for quiet hours and gives the full window from 8:00 AM", () => {
    const run = simulate(SECOND, scenario("quiet_hours"));
    const sent = run.trace.filter((row) => row.step === "offer" && row.title.startsWith("Texted"));
    expect(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(sent[0].at)).toBe("8:00 AM");
    expect(sent[0].detail).toBe("Answer due 8:05 AM.");
    expect(run.outcome.kind).toBe("covered");
  });

  it("brings a person in without using up the asks when texting isn't ready", () => {
    const run = simulate(SECOND, scenario("sender_not_ready"));
    expect(run.outcome.kind).toBe("with_person");
    expect(run.texts).toBe(0);
  });

  it("stops the moment a person fills the place by hand", () => {
    const run = simulate(SECOND, scenario("filled_by_hand"));
    expect(run.outcome.kind).toBe("stopped");
    expect(timeline(run)).toEqual([
      [0, "offer", "Texted"],
      [2, "stopped", "You"],
      [2, "wait", "Priya"],
    ]);
  });

  it("starts one attempt for a drop-out reported twice, and doesn't count a late answer", () => {
    const twice = simulate(SECOND, scenario("reported_twice"));
    expect(twice.trace.filter((row) => row.step === "offer")).toHaveLength(2);
    const late = simulate(SECOND, scenario("late_answer"));
    expect(late.outcome.words).toContain("Mia (fictional) took the visit");
    const note = late.trace.find((row) => row.title.includes("answered after the deadline"))!;
    expect(note.at - FOUR_PM).toBe(6 * MINUTE + 1);
    // In time order: the late tap at 4:06 comes before Mia's yes at 4:08.
    expect(late.trace.indexOf(note)).toBeLessThan(late.trace.findIndex((row) => row.step === "covered"));
  });

  it("offers a drop-out days ahead like any open visit", () => {
    const run = simulate(SECOND, scenario("early_drop"));
    expect(run.outcome.kind).toBe("regular");
    expect(run.trace.map((row) => row.step)).toEqual(["lost", "regular"]);
    // With no window, the same drop-out gets the cover steps.
    expect(simulate({ ...SECOND, withinHours: null }, scenario("early_drop")).outcome.kind).toBe("covered");
  });

  it("asks several cleaners at once when the owner allows it, capped by the asks, and withdraws the rest on a yes", () => {
    const context: ScenarioContext = { ...CONTEXT, levels: { ...CONTEXT.levels, broadcast: "execute" }, broadcast: { enabled: true, size: 2 } };
    const run = simulate(SECOND, scenario("oak_street", context));
    expect(timeline(run)).toEqual([
      [0, "offer", "Texted"],
      [0, "offer", "Texted"],
      [3, "covered", "Mia"],
      [3, "wait", "Priya"],
      [3, "care", "Care"],
    ]);
    expect(run.passed).toBe(true);
    const capped = simulate({ ...SECOND, maxAttempts: 1 }, scenario("nobody_answers", context));
    expect(capped.trace.filter((row) => row.step === "offer")).toHaveLength(1);
  });

  it("waits for the owner's approval of each offer when cover is Ask me first", () => {
    const context: ScenarioContext = { ...CONTEXT, levels: { ...CONTEXT.levels, cover: "propose" } };
    const run = simulate(SECOND, scenario("oak_street", context));
    expect(run.trace.filter((row) => row.step === "approve").length).toBeGreaterThanOrEqual(2);
    expect(run.passed).toBe(true);
  });

  it("hands every callout to a person when finding cover is off, and still passes", () => {
    const context: ScenarioContext = { ...CONTEXT, levels: { ...CONTEXT.levels, cover: "off" } };
    const runs = calloutScenarios(context).map((row) => simulate(SECOND, row));
    expect(runs.every((run) => run.passed)).toBe(true);
    expect(runs.filter((run) => run.scenario !== "early_drop").every((run) => run.outcome.kind === "with_person")).toBe(true);
  });

  it("fails a run that breaks its expectation, and says how", () => {
    const run = simulate(SECOND, { ...scenario("nobody_answers"), expect: ["covered"] });
    expect(run.passed).toBe(false);
    expect(run.broken).toEqual(["Expected the run to end covered, but it ended unresolved."]);
  });

  it("shows texts with a placeholder for the link, counts segments and prices them at the rate card", () => {
    const run = simulate(SECOND, scenario("oak_street"));
    const bodies = run.trace.filter((row) => row.message).map((row) => row.message!.body);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).not.toMatch(/https?:\/\//);
      expect(body).not.toContain("{link}");
    }
    expect(bodies[0]).toContain("[secure link]");
    // $0.025 a segment, rounded up to the cent.
    expect(run.costCents).toBe(Math.ceil(run.segments * 2.5));
  });

  it("uses only fictional people and places", () => {
    for (const row of calloutScenarios(CONTEXT)) {
      expect(row.job.customerName).toContain("(fictional)");
      expect(row.job.street).toContain("(fictional)");
      expect(row.drop.cleanerName).toContain("(fictional)");
      for (const cleaner of row.cleaners) expect(cleaner.name).toContain("(fictional)");
    }
  });

  it("works out the longest wait before cover or an alert", () => {
    expect(longestWait(SECOND, 10) / MINUTE).toBe(15);
    expect(longestWait({ ...SECOND, maxAttempts: null }, 4) / MINUTE).toBe(20);
  });
});

describe("the callout settings", () => {
  it("reads what is live from Dispatch's own settings", () => {
    expect(liveCallout({ dispatchPolicy: undefined, coverRule: undefined })).toEqual({ settings: { offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false }, revision: 0 });
    expect(liveCallout({ dispatchPolicy: { backupOfferWindowMinutes: 5 } as never, coverRule: { withinHours: 24, maxAttempts: 3, careUpdate: true, revision: 2 } })).toEqual({ settings: SECOND, revision: 2 });
  });

  it("checks a draft in the owner's words", () => {
    expect(() => checkedCallout({ ...SECOND, offerMinutes: 4 })).toThrow("whole number of minutes from 5 to 240");
    expect(() => checkedCallout({ ...SECOND, maxAttempts: 0 })).toThrow("How many cleaners are asked before you are alerted must be a whole number from 1 to 10.");
    expect(() => checkedCallout({ ...SECOND, withinHours: 1.5 })).toThrow("whole number from 1 to 168");
    expect(checkedCallout(SECOND)).toEqual(SECOND);
    expect(toRule({ offerMinutes: 5, withinHours: null, maxAttempts: null, careUpdate: false })).toEqual({});
  });

  it("binds a test and a publication to exactly these settings", () => {
    expect(fingerprint(SECOND)).toBe("callout:v1|offer=5|within=24|asks=3|care=1");
    expect(fingerprint({ ...SECOND, maxAttempts: null })).not.toBe(fingerprint(SECOND));
  });

  it("describes a change setting by setting, with the steps it touches", () => {
    expect(calloutChanges(FIRST, SECOND)).toEqual([
      { field: "offerMinutes", label: "Time each cleaner has to answer", before: "10 minutes", after: "5 minutes", steps: ["offer"] },
      { field: "careUpdate", label: "Customer update once covered", before: "None", after: "Care drafts it for your review", steps: ["care"] },
    ]);
    expect(calloutChanges(SECOND, SECOND)).toEqual([]);
  });

  it("notes what the owner should know, without blocking", () => {
    expect(calloutNotes(SECOND, { coverLevel: "execute", careAvailable: true })).toEqual([]);
    expect(calloutNotes(SECOND, { coverLevel: "off", careAvailable: false })).toHaveLength(2);
    expect(calloutNotes(SECOND, { coverLevel: "propose", careAvailable: true })[0]).toContain("Ask first");
  });
});
