import { describe, expect, it } from "vitest";

import { decide, salesSequencesAllowed, STAGES, statusOfStage } from "./pipeline";
import { answersFromPairs, mergeAnswers, normalizeAnswer, recommendedAgents, scoreAnswers, SCORING_VERSION, type Answer, type QuestionId } from "./scoring";

const NOW = Date.UTC(2026, 11, 2, 15);
const answers = (time: string, team: string, system: string): Partial<Record<QuestionId, Answer>> => ({
  time_drain: normalizeAnswer("time_drain", time)!,
  team_size: normalizeAnswer("team_size", team)!,
  current_system: normalizeAnswer("current_system", system)!,
});

describe("qualification scoring (main's fit table, convex/lib/demo/fit.ts)", () => {
  it("totals a complete set out of 100 and categorises it", () => {
    expect(scoreAnswers(answers("I’m handling most of this myself", "6–15 cleaners", "Jobber"), NOW)).toMatchObject({ status: "complete", score: 100, category: "strong", version: SCORING_VERSION, calculatedAt: NOW, missing: [] });
    expect(scoreAnswers(answers("Following up with leads and quotes", "16–30 cleaners", "Spreadsheets, texts and calendars"), NOW)).toMatchObject({ score: 80, category: "strong" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "16–30 cleaners", "Another platform"), NOW)).toMatchObject({ score: 75, category: "potential" });
    expect(scoreAnswers(answers("Recruiting and onboarding cleaners", "1–5 cleaners", "Spreadsheets, texts and calendars"), NOW)).toMatchObject({ score: 60, category: "potential" });
    expect(scoreAnswers(answers("Scheduling cleaners and finding coverage", "Just me", "Jobber"), NOW)).toMatchObject({ score: 50, category: "focused" });
  });

  it("reports missing or unrecognised answers as incomplete, never as a guess", () => {
    const partial = scoreAnswers({ time_drain: normalizeAnswer("time_drain", "Recruiting and onboarding cleaners")! }, NOW);
    expect(partial).toMatchObject({ status: "incomplete", score: null, category: null, missing: ["team_size", "current_system"] });
    expect(partial.flags.hiringFocused).toBe(true);
    const unknown = scoreAnswers(answers("Something else", "6–15 cleaners", "Jobber"), NOW);
    expect(unknown).toMatchObject({ status: "incomplete", score: null, missing: ["time_drain"] });
    expect(unknown.answers.time_drain).toEqual({ raw: "Something else", value: null });
    expect(normalizeAnswer("current_system", "")).toBeNull();
  });

  it("raises the independent flags", () => {
    expect(scoreAnswers(answers("Scheduling cleaners and finding coverage", "31+ cleaners", "Jobber"), NOW).flags).toEqual({ hiringFocused: false, largeTeam: true });
  });

  it("never lets an empty payload erase an earlier answer", () => {
    const kept = mergeAnswers(answers("Recruiting and onboarding cleaners", "1–5 cleaners", "Jobber"), { time_drain: null, team_size: normalizeAnswer("team_size", "6–15 cleaners") });
    expect(kept.time_drain?.value).toBe("recruiting");
    expect(kept.team_size?.value).toBe("6_15");
  });

  it("finds the answers in a provider's question list by exact wording", () => {
    const found = answersFromPairs([
      { question: "Your phone", answer: "555" },
      { question: "What takes the most time away from running and growing your cleaning business?", answer: "Following up with leads and quotes" },
      { question: "How many cleaners are currently working with you?", answer: "16–30 cleaners" },
      { question: "How are you managing your cleaning business today?", answer: "ZenMaid" },
    ]);
    expect([found.time_drain?.value, found.team_size?.value, found.current_system?.value]).toEqual(["lead_follow_up", "16_30", "zenmaid"]);
  });

  it("orders agents by the stated priority, always keeping the full platform", () => {
    expect(recommendedAgents(answers("Recruiting and onboarding cleaners", "1–5 cleaners", "Jobber"))).toEqual(["recruiter", "sales", "dispatch", "retention"]);
    expect(recommendedAgents(answers("Scheduling cleaners and finding coverage", "31+ cleaners", "Jobber"))[0]).toBe("dispatch");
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

