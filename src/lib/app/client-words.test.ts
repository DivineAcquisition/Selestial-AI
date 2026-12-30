import { describe, expect, it } from "vitest";

import { breakSays, callClient, crewSays, hoursOf, moneyFigure, moneySays, onDay, phoneWords, planPrice, visitWhen, yearSays } from "./client-words";

const NOW = Date.UTC(2026, 11, 14, 15);
const TZ = "America/Chicago";
const DAY = 86_400_000;
const crew = (required: number, accepted: number, offersOut = 0) => ({ state: accepted >= required ? ("full" as const) : accepted ? ("partial" as const) : ("none" as const), words: null, handling: null, required, accepted, open: Math.max(0, required - accepted), offersOut });
const visit = (staffing: ReturnType<typeof crew> | null, status = "scheduled", outcome = "Booked") => ({ status, outcome, staffing });

describe("what the Clients pages say", () => {
  it("calls people by their first name, and a business or a family by its whole one", () => {
    expect(callClient({ name: "Hannah Morales", type: "person" })).toBe("Hannah");
    expect(callClient({ name: "Lakeview Dental Group", type: "business" })).toBe("Lakeview Dental Group");
    expect(callClient({ name: "The Okafors", type: "person" })).toBe("The Okafors");
  });

  it("says a day the way a person would, on the company's clock", () => {
    expect([0, 1, 2, 16].map((days) => onDay(NOW + days * DAY, NOW, TZ))).toEqual(["today", "tomorrow", "on Wednesday", "on Dec 30"]);
    expect(visitWhen(NOW + DAY, NOW, TZ)).toBe("Tomorrow, 9:00 AM");
    expect(visitWhen(NOW + 2 * DAY, NOW, TZ)).toBe("Wed, 9:00 AM");
    expect(visitWhen(NOW + 16 * DAY, NOW, TZ)).toBe("Wed, Dec 30, 9:00 AM");
    // Late in the evening in Chicago is already tomorrow in London: the company's day is the one that counts.
    expect(onDay(Date.UTC(2026, 11, 15, 4), NOW, TZ)).toBe("today");
  });

  it("never says a cleaner is coming until one said yes", () => {
    expect(crewSays(visit(crew(2, 1)))).toEqual({ say: "One cleaner short", short: true });
    expect(crewSays(visit(crew(4, 1)))).toEqual({ say: "Three cleaners short", short: true });
    expect(crewSays(visit(crew(1, 0)))).toEqual({ say: "No cleaner yet", short: true });
    expect(crewSays(visit(crew(1, 0, 2)))).toEqual({ say: "Asked, no yes yet", short: true });
    expect(crewSays(visit(crew(1, 1))).say).toBe("The cleaner said yes");
    expect(crewSays(visit(crew(2, 2))).say).toBe("Everyone said yes");
    expect(crewSays(visit(null, "cancelled", "Skipped"))).toEqual({ say: "Skipped", short: false });
    expect(crewSays(visit(crew(2, 2), "in_progress", "In progress")).say).toBe("There now");
  });

  it("leads a client's page with the year and what is next, from their first day", () => {
    const say = (visits: number, nextAt: number | null, capped = false) => yearSays({ visits, capped, nextAt, now: NOW, timezone: TZ });
    expect(say(21, NOW + 2 * DAY)).toBe("21 visits this past year. Next on Wednesday.");
    expect(say(1, NOW + DAY)).toBe("1 visit this past year. Next is tomorrow.");
    expect(say(400, null, true)).toBe("Over 400 visits this past year. Nothing booked.");
    expect(say(0, NOW)).toBe("First visit is today.");
    expect(say(0, null)).toBe("Nothing booked yet.");
  });

  it("credits Retention with a return only when the record does", () => {
    const gap = { from: Date.UTC(2026, 6, 1, 15), to: Date.UTC(2026, 8, 23, 15) };
    expect(breakSays({ ...gap, invitedBack: true }, "Hannah", TZ)).toBe("Came back in September after Retention’s offer.");
    expect(breakSays({ ...gap, invitedBack: false }, "Hannah", TZ)).toBe("Away July 1 to September 23, then booked again.");
    expect(breakSays({ from: gap.from, to: null, invitedBack: false }, "Hannah", TZ)).toBe("No visit since July 1. That is longer than Hannah usually goes, and nothing is booked.");
    expect(breakSays({ from: gap.from, to: null, invitedBack: true }, "Hannah", TZ)).toContain("Retention sent a return offer, and nothing is booked yet.");
  });

  it("says paid up only when something was billed and nothing is owed, and only late is bad", () => {
    const owed = { overdueCents: 0, dueCents: 0, processingCents: 0, invoicedCents: 0 };
    expect(moneySays(owed)).toEqual({ say: "No bills yet.", bad: false });
    expect(moneySays({ ...owed, invoicedCents: 100 })).toEqual({ say: "Paid up.", bad: false });
    expect(moneySays({ ...owed, invoicedCents: 100, dueCents: 16500 })).toEqual({ say: "$165 to come.", bad: false });
    expect(moneySays({ ...owed, invoicedCents: 100, dueCents: 100, overdueCents: 16550 })).toEqual({ say: "$165.50 is late.", bad: true });
    expect(moneySays({ ...owed, invoicedCents: 100, processingCents: 5000 }).say).toBe("$50 is on its way.");
    expect(moneyFigure({ ...owed, invoicedCents: 100 })).toEqual({ figure: "Paid up", unit: "nothing owed", bad: false });
  });

  it("says a plan's price for what it pays for", () => {
    expect(planPrice({ kind: "recurring", priceCents: 16500 })).toEqual({ figure: "$165", unit: "a visit" });
    expect(planPrice({ kind: "standing", priceCents: 14000 })).toEqual({ figure: "$140", unit: "a turnover" });
    expect(planPrice({ kind: "recurring", priceCents: 16500, billing: { kind: "monthly", cents: 33000 } })).toEqual({ figure: "$330", unit: "a month" });
    expect(planPrice({ kind: "recurring", priceCents: null })).toBeNull();
    expect([45, 60, 150, 180].map(hoursOf)).toEqual(["45 minutes", "1 hour", "2.5 hours", "3 hours"]);
    expect(phoneWords("+13125550142")).toBe("(312) 555-0142");
  });
});
