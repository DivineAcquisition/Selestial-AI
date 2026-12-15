import { describe, expect, it } from "vitest";

import { standing, type QuoteFacts } from "./estimate-state";

const quote = (over: Partial<QuoteFacts> = {}): QuoteFacts => ({ status: "sent", kind: "one_time", firstCents: null, visitCents: 18500, ...over });

describe("estimate standing", () => {
  it("says the quote stands when the live price is the quoted one", () => {
    expect(standing(quote(), { kind: "one_time", firstCents: 18500, ongoingCents: null }, null)).toEqual({ state: "matches", quotedCents: 18500, words: "Sent to the customer" });
    expect(standing(quote({ status: "saved" }), { kind: "one_time", firstCents: 18500, ongoingCents: null }, null)).toMatchObject({ words: "Saved, not sent" });
  });

  it("keeps the quoted and the new price apart when an edit moved the price", () => {
    expect(standing(quote(), { kind: "one_time", firstCents: 20500, ongoingCents: null }, null)).toEqual({ state: "changed", quotedCents: 18500, liveCents: 20500 });
    // Recurring: the first visit and each visit after both have to match, and so does the kind.
    const recurring = quote({ kind: "recurring", firstCents: 23000, visitCents: 14000 });
    expect(standing(recurring, { kind: "recurring", firstCents: 23000, ongoingCents: 14000 }, null).state).toBe("matches");
    expect(standing(recurring, { kind: "recurring", firstCents: 23000, ongoingCents: 15000 }, null).state).toBe("changed");
    expect(standing(recurring, { kind: "one_time", firstCents: 23000, ongoingCents: null }, null).state).toBe("changed");
  });

  it("never shows a quote as a booking, nor a closed quote as live", () => {
    expect(standing(quote(), null, "requested")).toEqual({ state: "booked", booking: "requested" });
    expect(standing(quote({ status: "accepted" }), null, null)).toEqual({ state: "accepted", quotedCents: 18500 });
    expect(standing(quote({ status: "superseded" }), null, null)).toMatchObject({ state: "closed", words: "Replaced" });
    expect(standing(quote(), { kind: "one_time", firstCents: null, ongoingCents: null }, null).state).toBe("unpriced");
    expect(standing(null, { kind: "one_time", firstCents: 9000, ongoingCents: null }, null)).toEqual({ state: "none", liveCents: 9000 });
  });
});
