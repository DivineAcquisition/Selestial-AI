import { describe, expect, it } from "vitest";

import { STAGES } from "../../../../convex/lib/recruiter/schema";
import { EARLY, lineOf, needOf, OFFERED, sayRow, STARTING, type Person } from "./front";

const person = (extra: Partial<Person> = {}): Person => ({ name: "Dana Reyes", role: "Turnover Cleaner", stage: "screening", nextAction: { what: "Decide the next step" }, ...extra });
const words = { stage: (stage: string) => `at ${stage}`, closure: (reason: string) => `closed: ${reason}`, day: () => "Friday" };

describe("Recruiter's front page", () => {
  it("puts every open applicant at exactly one stop", () => {
    const stops = [...EARLY, ...OFFERED, ...STARTING];
    expect(new Set(stops).size).toBe(stops.length);
    // A stage added later must be given a stop, or people in it would vanish from the front page.
    expect([...stops].sort()).toEqual([...STAGES].filter((stage) => stage !== "closed" && stage !== "withdrawn").sort());
    const all = Object.fromEntries(stops.map((stage) => [stage, 2]));
    const yours = Object.fromEntries(stops.map((stage) => [stage, 1]));
    const line = lineOf(all, yours);
    expect(line.applied + line.yours + line.offered + line.starting).toBe(stops.length * 2);
    expect(line).toMatchObject({ yours: EARLY.length, offeredYours: OFFERED.length, startingYours: STARTING.length });
  });

  it("never counts below nothing while the two counts arrive a moment apart", () => {
    expect(lineOf({ screening: 1 }, { screening: 3 }).applied).toBe(0);
  });

  it("asks for the most pressing thing first", () => {
    expect(needOf(person({ bounced: true, waitingOnReply: true, standing: "ready" })).act).toBe("Fix it");
    expect(needOf(person({ waitingOnReply: true, standing: "ready" })).title).toBe("Dana wrote to you");
    expect(needOf(person({ pending: ["conflict"], standing: "conflict" })).title).toBe("Dana’s answers disagree");
    expect(needOf(person({ name: "Chris Lee", stage: "accepted" })).title).toBe("Chris’ offer needs you");
    expect(needOf(person({ standing: "ready", match: { low: 90, high: 90 } }))).toEqual({ title: "Dana meets everything", detail: "90% role match", act: "Decide" });
    expect(needOf(person({ standing: "needs_information", match: { low: 79.6, high: 100 } })).detail).toBe("79.6% to 100% role match");
    expect(needOf(person({ name: null })).title).toBe("Someone waits for your decision");
  });

  it("never says someone is turned down, whatever they miss", () => {
    const missed = needOf(person({ standing: "mismatch" }));
    expect(missed.detail).toBe("Nobody is turned down until you say so");
    for (const standing of ["ready", "mismatch", "needs_information", "conflict", "person", "not_scored"] as const) {
      expect(`${needOf(person({ standing })).title} ${sayRow(person({ standing }), words).words}`).not.toMatch(/reject|declin|unqualified|not qualified|fail/i);
    }
  });

  it("says what holds someone before how they fit, and in red only what failed or isn't met", () => {
    expect(sayRow({ ...person({ standing: "ready" }), closure: "hired" }, words)).toEqual({ words: "closed: hired" });
    expect(sayRow({ ...person({ standing: "ready" }), hold: { kind: "waitlist", dueAt: 1 } }, words)).toEqual({ words: "On the waitlist until Friday" });
    expect(sayRow({ ...person({ standing: "mismatch" }), musts: [{ label: "Works weekends", state: "unmet" }] }, words)).toEqual({ words: "Not met: works weekends", bad: true });
    expect(sayRow(person({ stage: "offer_sent", standing: "ready" }), words)).toEqual({ words: "Has your offer" });
    expect(sayRow(person({ standing: null }), words)).toEqual({ words: "at screening" });
    for (const standing of ["ready", "needs_information", "conflict", "person"] as const) expect(sayRow(person({ standing }), words).bad).toBeUndefined();
  });
});
