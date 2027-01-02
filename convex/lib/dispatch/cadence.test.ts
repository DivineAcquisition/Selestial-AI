import { describe, expect, it } from "vitest";

import { examples, textCounts, timelineFor, type Entry } from "./cadence";
import { POLICY_DEFAULTS } from "./policy";
import { RESIDENTIAL_PRESET } from "./residential";

const MINUTE = 60_000;
/** 10:00 AM in Chicago on Tuesday, March 2, 2027. */
const TEN = Date.UTC(2027, 2, 2, 16, 0);
const preset = { settings: RESIDENTIAL_PRESET.settings, policy: { ...POLICY_DEFAULTS, ...RESIDENTIAL_PRESET.policy } };
const usual = { settings: { offerWindowMinutes: 120 }, policy: POLICY_DEFAULTS };
const clock = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" }).format(new Date(at));
const shown = (entries: Entry[], name: string, day = TEN - 12 * 60 * MINUTE) => entries.filter((entry) => entry.name === name && entry.at >= day).map((entry) => `${clock(entry.at)} ${entry.step} ${entry.state}`);

describe("what a visit would bring, with nothing sent", () => {
  it("a 10:00 AM visit on the preset, for a cleaner who says nothing", () => {
    const visit = { startsAt: TEN, endsAt: TEN + 120 * MINUTE, checklist: false };
    const entries = timelineFor(visit, { name: "Sam", offeredAt: TEN - 3 * 1440 * MINUTE, acceptedAt: TEN - 3 * 1440 * MINUTE }, preset);
    expect(entries.find((entry) => entry.step === "reconfirm")!.at).toBe(TEN - 1440 * MINUTE);
    expect(shown(entries, "Sam")).toEqual(["8:00 AM reminder goes", "9:30 AM departure goes", "9:45 AM departure_flag if_needed", "10:10 AM missing_check_in if_needed", "10:15 AM alert if_needed", "10:30 AM no_show if_needed"]);
  });

  it("a revised ETA moves only that cleaner's steps, and the customer's update is a person's to send", () => {
    const eta = examples(TEN, preset, true).find((one) => one.key === "eta")!.entries;
    expect(shown(eta, "Sam", TEN - 15 * MINUTE)).toEqual(["9:45 AM departure_flag if_needed", "9:50 AM eta records", "9:50 AM customer_delay office", "10:24 AM checked_in records"]);
    expect(shown(eta, "Alex", TEN - 15 * MINUTE)).toEqual(["9:45 AM departure_flag skipped", "9:58 AM checked_in records"]);
    // With no check-in, the waits count from 10:25, not from the window.
    const visit = { startsAt: TEN, endsAt: TEN + 120 * MINUTE, checklist: false };
    const silent = timelineFor(visit, { name: "Sam", offeredAt: TEN - 9e8, acceptedAt: TEN - 9e8, late: { at: TEN - 10 * MINUTE, etaAt: TEN + 25 * MINUTE } }, preset);
    expect(shown(silent, "Sam", TEN + MINUTE)).toEqual(["10:35 AM missing_check_in if_needed", "10:40 AM alert if_needed", "10:55 AM no_show if_needed"]);
  });

  it("a replacement gets one confirmation, and the one who left hears nothing more", () => {
    const entries = examples(TEN, preset, true).find((one) => one.key === "replaced")!.entries;
    expect(shown(entries, "Jo").filter((line) => line.endsWith("goes"))).toEqual(["8:45 AM offer goes", "8:52 AM confirmed goes", "9:30 AM departure goes"]);
    expect(shown(entries, "Jo").filter((line) => line.endsWith("skipped")).map((line) => line.split(" ")[2])).toEqual(["reminder", "checklist", "departure_flag"]);
    expect(shown(entries, "Sam").at(-1)).toBe("8:45 AM dropped records");
  });

  it("shows a company without the playbook only what it already sends", () => {
    expect(new Set(examples(TEN, usual, true)[0].entries.map((entry) => entry.step))).toEqual(new Set(["offer", "accepted", "confirmed", "checklist", "reminder", "checked_in", "done"]));
    expect([textCounts(TEN, usual, true), textCounts(TEN, preset, true)]).toEqual([{ usual: 4, most: 5 }, { usual: 6, most: 7 }]);
  });

  it("counts the after-photo text from each cleaner's own check-in", () => {
    const rules = { ...preset, policy: { ...preset.policy, afterPhotosRequired: 2 } };
    const entries = timelineFor({ startsAt: TEN, endsAt: TEN + 120 * MINUTE, checklist: false }, { name: "Sam", offeredAt: TEN - 9e8, acceptedAt: TEN - 9e8, checkedInAt: TEN + 24 * MINUTE }, rules);
    expect(clock(entries.find((entry) => entry.step === "after_photos")!.at)).toBe("12:14 PM");
  });
});
