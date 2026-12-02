import { describe, expect, it } from "vitest";

import { decideCalendar, ICLOSED_WINDOW_MS, parseLaunchAt, SESSION_PIN_MS, sessionProvider } from "./calendar";
import { decide, salesSequencesAllowed, STAGES, statusOfStage } from "./pipeline";
import { answersFromPairs, mergeAnswers, normalizeAnswer, recommendedAgents, scoreAnswers, SCORING_VERSION, type Answer, type QuestionId } from "./scoring";

const NOW = Date.UTC(2026, 11, 2, 15);
const answers = (constraint: string, cleaners: string, platform: string): Partial<Record<QuestionId, Answer>> => ({
  constraint: normalizeAnswer("constraint", constraint)!,
  cleaners: normalizeAnswer("cleaners", cleaners)!,
  platform: normalizeAnswer("platform", platform)!,
});

describe("qualification scoring", () => {
  it("totals a complete set out of 100 and categorises it", () => {
    const top = scoreAnswers(answers("I’m handling most of this myself", "6–15", "Jobber"), NOW);
    expect(top).toMatchObject({ status: "complete", score: 100, category: "strong_fit", version: SCORING_VERSION, calculatedAt: NOW, missing: [] });
    expect(scoreAnswers(answers("Following up with leads and quotes", "16–30", "Spreadsheets, texts, and calendars"), NOW)).toMatchObject({ score: 80, category: "strong_fit" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "1–5", "ZenMaid"), NOW)).toMatchObject({ score: 65, category: "potential_full_platform" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "Just me", "Spreadsheets, texts, and calendars"), NOW)).toMatchObject({ score: 35, category: "focused_start" });
  });

  it("puts each boundary in the right category", () => {
    // 79: 30 + 30 + ... no exact combination; check the thresholds directly with real combinations.
    expect(scoreAnswers(answers("Handling customer messages and requests", "6–15", "Housecall Pro"), NOW).score).toBe(90);
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "16–30", "Spreadsheets, texts, and calendars"), NOW)).toMatchObject({ score: 70, category: "potential_full_platform" });
    expect(scoreAnswers(answers("Getting customers to book again", "1–5", "Spreadsheets, texts, and calendars"), NOW)).toMatchObject({ score: 65 });
    expect(scoreAnswers(answers("Scheduling cleaners and finding coverage", "Just me", "Jobber"), NOW)).toMatchObject({ score: 50, category: "focused_start" });
    expect(scoreAnswers(answers("Getting customers to book again", "16–30", "Jobber"), NOW)).toMatchObject({ score: 80, category: "strong_fit" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "16–30", "Another platform"), NOW)).toMatchObject({ score: 75, category: "potential_full_platform" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "31+", "Spreadsheets, texts, and calendars"), NOW)).toMatchObject({ score: 60, category: "potential_full_platform" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "1–5", "Spreadsheets, texts, and calendars"), NOW)).toMatchObject({ score: 60, category: "potential_full_platform" });
  });

  it("reports missing or unknown answers as incomplete, never as a guess", () => {
    const partial = scoreAnswers({ constraint: normalizeAnswer("constraint", "Recruiting and onboarding cleaners")! }, NOW);
    expect(partial).toMatchObject({ status: "incomplete", score: null, category: null, missing: ["cleaners", "platform"] });
    expect(partial.flags.hiringFocused).toBe(true);
    const unknown = scoreAnswers(answers("Something else", "6–15", "Jobber"), NOW);
    expect(unknown).toMatchObject({ status: "incomplete", score: null, missing: ["constraint"] });
    expect(unknown.answers.constraint).toEqual({ raw: "Something else", value: null });
  });

  it("reads hyphen and apostrophe variants and raises independent flags", () => {
    expect(normalizeAnswer("cleaners", "6-15")?.value).toBe("6_15");
    expect(normalizeAnswer("constraint", "I'm handling most of this myself")?.value).toBe("doing_it_all");
    expect(normalizeAnswer("platform", "  booking koala ")?.value).toBe("bookingkoala");
    expect(normalizeAnswer("platform", "")).toBeNull();
    const big = scoreAnswers(answers("Scheduling cleaners and finding coverage", "31+", "Jobber"), NOW);
    expect(big.flags).toEqual({ hiringFocused: false, largeTeam: true });
  });

  it("never lets an empty payload erase an earlier answer", () => {
    const kept = mergeAnswers(answers("Recruiting and onboarding cleaners", "1–5", "Jobber"), { constraint: null, cleaners: normalizeAnswer("cleaners", "6–15") });
    expect(kept.constraint?.value).toBe("recruiting");
    expect(kept.cleaners?.value).toBe("6_15");
  });

  it("finds the answers in a provider's question list by wording", () => {
    const found = answersFromPairs([
      { question: "Your phone", answer: "555" },
      { question: "What takes the most time away from running and growing your cleaning business?", answer: "Following up with leads and quotes" },
      { question: "How many cleaners are currently working with you?", answer: "16–30" },
      { question: "How are you managing your cleaning business today?", answer: "ZenMaid" },
    ]);
    expect(Object.values(found).map((a) => a?.value)).toEqual(["lead_follow_up", "16_30", "zenmaid"]);
  });

  it("orders agents by the stated priority, always keeping the full platform", () => {
    expect(recommendedAgents(answers("Recruiting and onboarding cleaners", "1–5", "Jobber"))).toEqual(["recruiter", "sales", "dispatch", "retention"]);
    expect(recommendedAgents(answers("Scheduling cleaners and finding coverage", "31+", "Jobber"))[0]).toBe("dispatch");
    expect(recommendedAgents({})).toEqual(["sales", "recruiter", "dispatch", "retention"]);
  });
});

describe("pipeline", () => {
  it("has the twelve stages in order with GHL statuses", () => {
    expect(STAGES.map((s) => s.name)).toEqual([
      "1. New Inquiry",
      "2. Booking Incomplete",
      "3. Call Booked",
      "4. Call Rescheduled",
      "5. Call Cancelled",
      "6. No-Show — Rebook",
      "7. Call Completed — Decision Pending",
      "8. Follow-Up Scheduled",
      "9. Checkout Sent",
      "10. Customer — Paid",
      "11. Nurture — Later",
      "12. Closed Lost",
    ]);
    expect(statusOfStage("customer_paid")).toBe("won");
    expect(statusOfStage("closed_lost")).toBe("lost");
    expect(statusOfStage("checkout_sent")).toBe("open");
  });

  it("follows a booking through reschedule, cancellation and rebooking", () => {
    expect(decide(null, { kind: "captured" }).stage).toBe("new_inquiry");
    expect(decide("new_inquiry", { kind: "booking_incomplete" }).stage).toBe("booking_incomplete");
    expect(decide("booking_incomplete", { kind: "booked" }).stage).toBe("call_booked");
    expect(decide("call_booked", { kind: "rescheduled", active: true }).stage).toBe("call_rescheduled");
    expect(decide("call_rescheduled", { kind: "cancelled", active: true, replaced: false }).stage).toBe("call_cancelled");
    expect(decide("call_cancelled", { kind: "booked" }).stage).toBe("call_booked");
  });

  it("ignores events about an appointment that isn't current, and cancellations that were replaced", () => {
    expect(decide("call_booked", { kind: "cancelled", active: false, replaced: false })).toMatchObject({ stage: "call_booked", changed: false });
    expect(decide("call_booked", { kind: "cancelled", active: true, replaced: true })).toMatchObject({ stage: "call_booked", changed: false });
    expect(decide("call_booked", { kind: "no_show", active: false }).changed).toBe(false);
  });

  it("never moves a paying customer backward", () => {
    for (const event of [{ kind: "cancelled", active: true, replaced: false }, { kind: "booked" }, { kind: "lost" }, { kind: "no_show", active: true }, { kind: "manual", stage: "closed_lost" }] as const) {
      expect(decide("customer_paid", event)).toMatchObject({ stage: "customer_paid", status: "won", changed: false });
    }
    expect(decide("checkout_sent", { kind: "paid" })).toMatchObject({ stage: "customer_paid", status: "won", changed: true });
    expect(decide("checkout_sent", { kind: "booked" }).stage).toBe("checkout_sent");
    expect(salesSequencesAllowed("customer_paid")).toBe(false);
  });

  it("keeps commercial stages when a late scheduling event arrives", () => {
    expect(decide("decision_pending", { kind: "cancelled", active: true, replaced: false }).stage).toBe("decision_pending");
    expect(decide("follow_up_scheduled", { kind: "completed", active: true }).stage).toBe("follow_up_scheduled");
    expect(decide("call_booked", { kind: "completed", active: true }).stage).toBe("decision_pending");
    expect(decide("closed_lost", { kind: "booked" })).toMatchObject({ stage: "call_booked", status: "open" });
  });

  it("lets only billing mark a customer paid", () => {
    expect(decide("decision_pending", { kind: "manual", stage: "customer_paid" })).toMatchObject({ stage: "decision_pending", changed: false });
  });
});

describe("calendar transition", () => {
  const launch = Date.UTC(2026, 11, 3, 14);

  it("reads only explicit launch times", () => {
    expect(parseLaunchAt("2026-12-03T09:00:00-05:00")).toBe(launch);
    expect(parseLaunchAt(String(launch))).toBe(launch);
    expect(parseLaunchAt("2026-12-03")).toBeNull();
    expect(parseLaunchAt("")).toBeNull();
    expect(parseLaunchAt(undefined)).toBeNull();
  });

  it("uses iClosed before and during the window and GHL from the cutoff", () => {
    expect(decideCalendar({ launchAt: launch, override: null, now: launch - 1 }).provider).toBe("iclosed");
    expect(decideCalendar({ launchAt: launch, override: null, now: launch + ICLOSED_WINDOW_MS - 1 })).toMatchObject({ provider: "iclosed", basis: "iclosed_window" });
    expect(decideCalendar({ launchAt: launch, override: null, now: launch + ICLOSED_WINDOW_MS })).toMatchObject({ provider: "ghl", basis: "after_window", switchAt: launch + ICLOSED_WINDOW_MS });
    expect(decideCalendar({ launchAt: launch, override: null, now: launch + 30 * ICLOSED_WINDOW_MS }).provider).toBe("ghl");
  });

  it("never switches without a configured launch time, and obeys an override", () => {
    expect(decideCalendar({ launchAt: null, override: null, now: NOW + 365 * ICLOSED_WINDOW_MS })).toMatchObject({ provider: "iclosed", basis: "not_scheduled", switchAt: null });
    expect(decideCalendar({ launchAt: launch, override: { provider: "iclosed", setAt: 0, setBy: "x", reason: "r" }, now: launch + 2 * ICLOSED_WINDOW_MS })).toMatchObject({ provider: "iclosed", basis: "override" });
  });

  it("keeps a booking session on the calendar it started with", () => {
    const start = launch + ICLOSED_WINDOW_MS - 60_000;
    const pin = sessionProvider(null, "iclosed", start);
    expect(sessionProvider(pin, "ghl", start + 30 * 60_000)).toEqual({ provider: "iclosed", at: start });
    expect(sessionProvider(pin, "ghl", start + SESSION_PIN_MS)).toEqual({ provider: "ghl", at: start + SESSION_PIN_MS });
    expect(sessionProvider({ provider: "evil", at: start }, "ghl", start).provider).toBe("ghl");
    expect(sessionProvider({ provider: "iclosed", at: start + 10 }, "ghl", start).provider).toBe("ghl");
  });
});
