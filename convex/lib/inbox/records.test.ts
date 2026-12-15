import { describe, expect, it } from "vitest";

import { bookingFact, dateWords, offerFact, quoteFact, stageFact, visitFact, visitWords } from "./records";

// Friday, December 18, 2026, 9:00 to 11:00 AM in Chicago (UTC-6).
const START = Date.UTC(2026, 11, 18, 15, 0);
const END = Date.UTC(2026, 11, 18, 17, 0);

describe("Inbox record facts", () => {
  it("says a visit's time on the company's clock, whatever the reader's", () => {
    expect(visitWords(START, END, "America/Chicago")).toBe("Friday, December 18, between 9:00 AM and 11:00 AM");
    expect(visitWords(START, END, "America/Los_Angeles")).toBe("Friday, December 18, between 7:00 AM and 9:00 AM");
    expect(visitWords(START, null, "America/Chicago")).toBe("Friday, December 18, at 9:00 AM");
    // An end that isn't after the start is not a window.
    expect(visitWords(START, START, "America/Chicago")).toBe("Friday, December 18, at 9:00 AM");
    // Late evening in Chicago is the next day in UTC: the day follows the company.
    expect(visitWords(Date.UTC(2026, 11, 19, 3, 30), null, "America/Chicago")).toBe("Friday, December 18, at 9:30 PM");
  });

  it("gives a visit both the short form for the column and the words for a reply", () => {
    const fact = visitFact({ _id: "j1" as never, startsAt: START, endsAt: END, serviceType: "Standard clean" }, "America/Chicago");
    expect(fact).toMatchObject({ when: "Fri, Dec 18 · 9:00 AM – 11:00 AM", words: "Friday, December 18, between 9:00 AM and 11:00 AM", title: "Standard clean" });
  });

  it("says a quote's price, a different first visit, its state, and its expiry only while it can still be accepted", () => {
    const quote = { _id: "q1" as never, status: "sent" as const, visit: { totalCents: 18_000 }, first: { totalCents: 32_050 }, expiresAt: END + 4 * 86_400_000 };
    expect(quoteFact(quote as never, START, "America/Chicago")).toMatchObject({ state: "Sent", total: "$180", first: "$320.50", expires: "Tue, Dec 22" });
    expect(quoteFact({ ...quote, status: "accepted" } as never, START, "America/Chicago").expires).toBeNull();
    expect(quoteFact({ ...quote, first: undefined } as never, START, "America/Chicago").first).toBeNull();
    expect(quoteFact({ ...quote, status: "awaiting_approval" } as never, START, "America/Chicago")).toMatchObject({ state: "Waiting for approval", tone: "warning" });
  });

  it("says a booking's slot and state", () => {
    expect(bookingFact({ _id: "b1" as never, status: "awaiting", slot: { startsAt: START, endsAt: END } } as never, "America/Chicago")).toMatchObject({ state: "Waiting on the client", when: "Fri, Dec 18 · 9:00 AM – 11:00 AM" });
  });

  it("counts a cleaner's open offers and names the soonest, with its answer-by time", () => {
    const later = { startsAt: START + 86_400_000, endsAt: END + 86_400_000, respondBy: START };
    const sooner = { startsAt: START, endsAt: END, respondBy: START - 3 * 3_600_000 };
    expect(offerFact([later, sooner], "America/Chicago")).toEqual({ count: 2, next: { when: "Fri, Dec 18 · 9:00 AM – 11:00 AM", respondBy: "Fri 6:00 AM" } });
    expect(offerFact([], "America/Chicago")).toEqual({ count: 0, next: null });
  });

  it("names an applicant's stage in the Applicants page's words", () => {
    expect(stageFact({ stage: "interview", appliedAt: START } as never, "America/Chicago")).toEqual({ words: "Interview", closed: false, applied: "Dec 18, 2026" });
    expect(stageFact({ stage: "withdrawn", appliedAt: START } as never, "America/Chicago").closed).toBe(true);
    expect(dateWords(Date.UTC(2027, 0, 1, 3, 0), "America/Chicago")).toBe("Dec 31, 2026");
  });
});
