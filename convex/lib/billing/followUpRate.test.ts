/**
 * The owner's price for AI-written workflow reminders (docs/workflows/06-communication-designer.md): 2026-12w is
 * 2026-12r with one change, a personalized follow-up draft at 1 credit. The proposed Prospector card carries it too,
 * so approving that card never takes the price away. Earlier cards are never edited.
 */
import { describe, expect, it } from "vitest";

import { priceOf, rateCard } from "./rateCards";

describe("the follow-up draft price", () => {
  it("adds follow_up_draft at 1 credit on 2026-12w and changes nothing else", () => {
    const r = rateCard("2026-12r")!;
    const w = rateCard("2026-12w")!;
    expect(w.fixture).toBe(false);
    expect(r.rates.follow_up_draft).toBeNull();
    expect(w.rates.follow_up_draft).toBe(1);
    expect({ ...w.rates, follow_up_draft: null }).toEqual(r.rates);
    expect(w.specs).toEqual(r.specs);
    expect(priceOf(w, "follow_up_draft", 2)).toBe(2);
  });

  it("is carried by the proposed Prospector card, with every other 2026-12w rate", () => {
    const w = rateCard("2026-12w")!;
    const p = rateCard("2026-12p")!;
    for (const [task, rate] of Object.entries(w.rates)) {
      if (rate !== null) expect(p.rates[task as keyof typeof p.rates]).toBe(rate);
    }
  });
});
