import { beforeEach, describe, expect, it } from "vitest";

import { mockAgentLLM, mockProvider, resetMockAgentLLM } from "../agents/runtime/providers/mock";
import { applicantReplySpec, bestOfN, MAX_N, scoreOf, type BestOfNSpec } from "./bestOfN";

const INPUT = { firstName: "Maya", companyName: "Alpha Cleaning", facts: ["We clean homes in Austin.", "Shifts are on weekdays."], nextStep: "Pick an interview time" };
const GOOD = "Hi Maya, thanks for applying to Alpha Cleaning. Please pick an interview time that suits you.";
const OK = "Hello, thanks for applying. We clean homes in Austin on weekdays. Could you pick a time to talk?";
const usage = { inputTokens: 300, outputTokens: 60 };

describe("best-of-N selection (mock provider)", () => {
  beforeEach(() => resetMockAgentLLM());

  it("drops candidates that fail the checks and selects the best by the rubric", async () => {
    resetMockAgentLLM([
      { text: "Hi Maya, you're hired! Pick an interview time.", usage },
      { text: OK, usage },
      { text: "Hi Maya, pick an interview time here: https://example.com [link]", usage },
    ]);
    const result = await bestOfN(mockProvider(), { ...applicantReplySpec(INPUT), acceptAt: undefined });
    expect(result.outcome).toBe("selected");
    expect(result.chosen).toMatchObject({ index: 1, value: OK });
    expect(result.candidates.map((c) => c.valid)).toEqual([false, true, false]);
    expect(result.candidates[0]!.errors).toContain("Promises a job, pay or hours.");
    expect(result.candidates[2]!.errors).toEqual(expect.arrayContaining(["Contains a placeholder or markup.", expect.stringContaining("Contains a link")]));
    expect(result.calls).toBe(3);
    // Each candidate was asked from its own angle, so they differ.
    expect(mockAgentLLM.seen.map((s) => (s.messages.at(-1) as { text: string }).text.split("\n").at(-1))).toEqual(["Lead with the next step.", "Keep it to three sentences.", "Answer their likely question first."]);
    expect(mockAgentLLM.seen.every((s) => s.tools.length === 0)).toBe(true);
    expect(result.spentMicros).toBe(3 * (300 * 3 + 60 * 15));
  });

  it("stops at the first good-enough answer, so a good first draft costs one call", async () => {
    resetMockAgentLLM([{ text: GOOD, usage }, { text: OK, usage }]);
    const result = await bestOfN(mockProvider(), applicantReplySpec(INPUT));
    expect(result).toMatchObject({ outcome: "selected", stoppedBy: "accepted", calls: 1, chosen: { index: 0, value: GOOD } });
    expect(mockAgentLLM.script).toHaveLength(1);
  });

  it("escalates to a person when nothing passes or the best is not good enough", async () => {
    resetMockAgentLLM([{ text: "", usage }, { text: "We guarantee $25 per hour.", usage }, { stop: "refusal", text: "", usage }]);
    const none = await bestOfN(mockProvider(), applicantReplySpec(INPUT));
    expect(none).toMatchObject({ outcome: "escalate", chosen: null, why: "No candidate passed the checks." });
    expect(none.candidates.map((c) => c.errors[0])).toEqual(["The answer was empty.", "Promises a job, pay or hours.", "The model declined."]);

    resetMockAgentLLM([{ text: "Thanks.", usage }, { text: "Thank you.", usage }, { text: "Noted, thanks.", usage }]);
    const weak = await bestOfN(mockProvider(), applicantReplySpec(INPUT));
    expect(weak.outcome).toBe("escalate");
    expect(weak.why).toMatch(/under the 0.6 needed/);
  });

  it("never starts a call the budget can't cover, and stops after two provider failures in a row", async () => {
    resetMockAgentLLM([{ text: OK, usage }, { text: OK, usage }, { text: OK, usage }]);
    // A call is estimated at its prompt plus the full 400-token answer (about 6,500 micros) and costs about 1,800.
    // 7,000 covers the first estimate; after it, 1,800 spent plus the next estimate no longer fits.
    const tight = await bestOfN(mockProvider(), { ...applicantReplySpec(INPUT, { maxCostMicros: 7_000 }), acceptAt: undefined });
    expect(tight).toMatchObject({ stoppedBy: "budget", calls: 1 });
    const none = await bestOfN(mockProvider(), applicantReplySpec(INPUT, { maxCostMicros: 100 }));
    expect(none).toMatchObject({ outcome: "escalate", calls: 0, why: "The budget did not allow one candidate." });

    resetMockAgentLLM([{ error: "overloaded" }, { error: "overloaded" }, { text: GOOD, usage }]);
    const failing = await bestOfN(mockProvider(), applicantReplySpec(INPUT));
    expect(failing).toMatchObject({ stoppedBy: "failures", calls: 2, outcome: "escalate" });
  });

  it("caps N, refuses tasks where it doesn't pay off, and scores deterministically", async () => {
    resetMockAgentLLM(Array.from({ length: 10 }, () => ({ text: OK, usage })));
    const many = await bestOfN(mockProvider(), { ...applicantReplySpec(INPUT, { n: 10, maxCostMicros: 1_000_000 }), acceptAt: undefined });
    expect(many.calls).toBe(MAX_N);
    await expect(bestOfN(mockProvider(), { ...applicantReplySpec(INPUT), task: "chat" } as unknown as BestOfNSpec<string>)).rejects.toThrow(/not set up/);

    const rubric = applicantReplySpec(INPUT).rubric;
    expect(scoreOf(rubric, GOOD)).toEqual(scoreOf(rubric, GOOD));
    expect(scoreOf(rubric, GOOD).score).toBeGreaterThan(scoreOf(rubric, OK).score);
  });
});
