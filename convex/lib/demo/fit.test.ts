/** The /ai-team fit score (convex/lib/demo/fit.ts): the four supplied examples, bands, flags and reading answers. */
import { describe, expect, it } from "vitest";

import { FIT_QUESTIONS, FIT_SCORING_VERSION, fitAnswersFrom, fitTier, scoreFit } from "./fit";

describe("the fit score", () => {
  it("matches the four supplied examples", () => {
    expect(scoreFit({ time_drain: "owner_does_all", team_size: "6_15", current_system: "jobber" })).toMatchObject({ complete: true, score: 100, tier: "strong" });
    expect(scoreFit({ time_drain: "scheduling", team_size: "1_5", current_system: "bookingkoala" })).toMatchObject({ complete: true, score: 75, tier: "potential" });
    expect(scoreFit({ time_drain: "recruiting", team_size: "1_5", current_system: "manual" })).toMatchObject({ complete: true, score: 60, tier: "potential", flags: ["hiring_focused"] });
    expect(scoreFit({ time_drain: "recruiting", team_size: "just_me", current_system: "manual" })).toMatchObject({ complete: true, score: 35, tier: "focused", flags: ["hiring_focused"] });
  });

  it("caps at 100 with each question's maximum giving the 30 / 50 / 20 influence", () => {
    const max = FIT_QUESTIONS.map((question) => Math.max(...question.answers.map((answer) => answer.points)));
    expect(max).toEqual([30, 50, 20]);
    expect(max.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("bands at 80 and 60", () => {
    expect(fitTier(80)).toBe("strong");
    expect(fitTier(79)).toBe("potential");
    expect(fitTier(60)).toBe("potential");
    expect(fitTier(59)).toBe("focused");
  });

  it("marks missing or unknown answers incomplete, never zero", () => {
    const result = scoreFit({ time_drain: "scheduling", team_size: "nope" });
    expect(result.complete).toBe(false);
    expect(result).not.toHaveProperty("score");
    if (!result.complete) expect(result.missing).toEqual(["team_size", "current_system"]);
    expect(result.version).toBe(FIT_SCORING_VERSION);
  });

  it("flags 31+ cleaners for implementation review", () => {
    expect(scoreFit({ time_drain: "scheduling", team_size: "31_plus", current_system: "zenmaid" })).toMatchObject({ score: 75, flags: ["implementation_review"] });
  });
});

describe("reading a provider's answers", () => {
  it("reads iClosed's numbered question/response pairs by exact wording", () => {
    const answers = fitAnswersFrom({
      "1_question": "What takes the most time away from running and growing your cleaning business?",
      "1_response": "I'm handling most of this myself",
      "2_question": "How many cleaners are currently working with you?",
      "2_response": "6-15 cleaners",
      "3_question": "How are you managing your cleaning business today?",
      "3_response": "Jobber",
    });
    expect(answers).toEqual({ time_drain: "owner_does_all", team_size: "6_15", current_system: "jobber" });
    expect(scoreFit(answers)).toMatchObject({ score: 100 });
  });

  it("reads label-keyed answers, stable ids and lists", () => {
    expect(fitAnswersFrom({ customData: { "How many cleaners are currently working with you?": "1–5 cleaners", time_drain: "scheduling" } })).toEqual({ team_size: "1_5", time_drain: "scheduling" });
    expect(fitAnswersFrom({ answers: [{ question: "How are you managing your cleaning business today?", answer: "Spreadsheets, texts and calendars" }] })).toEqual({ current_system: "manual" });
  });

  it("guesses nothing from wording that doesn't match", () => {
    expect(fitAnswersFrom({ "How many cleaners are currently working with you?": "about ten" })).toEqual({});
    expect(fitAnswersFrom(null, "text", 3)).toEqual({});
  });
});
