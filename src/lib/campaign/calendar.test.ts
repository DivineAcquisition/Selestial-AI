/** The /ai-team calendar switch (src/lib/campaign/calendar.ts). */
import { describe, expect, it } from "vitest";

import { calendarConfig, calendarFor, INITIAL_PERIOD_MS, parseStoredChoice, STICKY_MS, stickyProvider, utcInstant } from "./calendar";

const LAUNCH = "2026-12-07T14:00:00Z";
const L = Date.parse(LAUNCH);
const PROD = { VERCEL_ENV: "production" };

describe("the schedule", () => {
  it("serves iClosed for seven days from the configured launch, then GoHighLevel", () => {
    const config = calendarConfig({ ...PROD, AI_TEAM_LAUNCH_AT: LAUNCH });
    expect(config.cutoverAt).toBe(L + INITIAL_PERIOD_MS);
    expect(calendarFor(config, L - 1).provider).toBe("iclosed");
    expect(calendarFor(config, L + INITIAL_PERIOD_MS - 1)).toMatchObject({ provider: "iclosed", reason: "before_cutover" });
    expect(calendarFor(config, L + INITIAL_PERIOD_MS)).toMatchObject({ provider: "ghl", reason: "after_cutover" });
  });

  it("never starts a timer without a launch time", () => {
    const config = calendarConfig({ ...PROD });
    expect(calendarFor(config, Date.parse("2030-01-01T00:00:00Z"))).toEqual({ provider: "iclosed", reason: "launch_not_set", cutoverAt: null });
  });

  it("accepts an explicit cutover, and refuses ambiguous times", () => {
    expect(calendarConfig({ AI_TEAM_LAUNCH_AT: LAUNCH, AI_TEAM_CALENDAR_CUTOVER_AT: "2026-12-10T00:00:00-05:00" }).cutoverAt).toBe(Date.parse("2026-12-10T05:00:00Z"));
    expect(utcInstant("2026-12-07 14:00")).toBe("invalid");
    expect(utcInstant("2026-12-07T14:00:00")).toBe("invalid");
    const bad = calendarConfig({ AI_TEAM_LAUNCH_AT: "next monday" });
    expect(bad.launchAt).toBeNull();
    expect(bad.problems).toHaveLength(1);
  });

  it("lets an override force either provider (rollback), and previews only outside production", () => {
    const rollback = calendarConfig({ ...PROD, AI_TEAM_LAUNCH_AT: LAUNCH, AI_TEAM_CALENDAR_PROVIDER: "iclosed" });
    expect(calendarFor(rollback, L + 30 * 86_400_000)).toMatchObject({ provider: "iclosed", reason: "override" });
    const prod = calendarConfig({ ...PROD, AI_TEAM_LAUNCH_AT: LAUNCH });
    expect(calendarFor(prod, L, "ghl").provider).toBe("iclosed");
    const preview = calendarConfig({ VERCEL_ENV: "preview", AI_TEAM_LAUNCH_AT: LAUNCH });
    expect(calendarFor(preview, L, "ghl")).toMatchObject({ provider: "ghl", reason: "preview" });
    expect(calendarFor(preview, L, "bogus").provider).toBe("iclosed");
    expect(calendarConfig({ AI_TEAM_CALENDAR_PROVIDER: "calendly" }).problems).toHaveLength(1);
  });
});

describe("a booking under way", () => {
  const config = calendarConfig({ ...PROD, AI_TEAM_LAUNCH_AT: LAUNCH });
  const cutover = config.cutoverAt!;
  it("keeps iClosed for a tab that started before the cutover, for a limited time", () => {
    const decision = calendarFor(config, cutover + 60_000);
    expect(stickyProvider(decision, { provider: "iclosed", at: cutover - 60_000 }, cutover + 60_000)).toBe("iclosed");
    expect(stickyProvider(calendarFor(config, cutover + STICKY_MS), { provider: "iclosed", at: cutover - 60_000 }, cutover + STICKY_MS)).toBe("ghl");
  });

  it("gives new visits GoHighLevel after the cutover", () => {
    const decision = calendarFor(config, cutover + 1);
    expect(stickyProvider(decision, null, cutover + 1)).toBe("ghl");
    expect(stickyProvider(decision, { provider: "iclosed", at: cutover + 1 }, cutover + 2)).toBe("ghl");
  });

  it("reads only well-formed stored choices", () => {
    expect(parseStoredChoice('{"provider":"iclosed","at":5}')).toEqual({ provider: "iclosed", at: 5 });
    expect(parseStoredChoice('{"provider":"x","at":5}')).toBeNull();
    expect(parseStoredChoice("nope")).toBeNull();
  });
});
