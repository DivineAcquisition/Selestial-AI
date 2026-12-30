import { describe, expect, it } from "vitest";

import { booksOf, byMethod, monthName, runStep, whoGotIt, type Earned, type Sent } from "./pay-books";

const job = (id: string, date: string, totalCents: number | null, status = "approved", owedCents = status === "approved" ? (totalCents ?? 0) : 0): Earned => ({ id, date, service: "Deep clean", basis: "Half of $1", status, totalCents, owedCents });
const pay = (id: string, date: string, amountCents: number, status: Sent["status"] = "paid"): Sent => ({ id, date, amountCents, status, method: "Zelle" });
const december = { from: "2026-12-01", to: "2026-12-29" };

describe("one person's books", () => {
  it("runs from the oldest line to what they are owed now, newest first", () => {
    const books = booksOf({ ...december, jobs: [job("a", "2026-12-02", 38000, "paid"), job("b", "2026-12-22", 23000), job("c", "2026-12-24", 12000)], payments: [pay("p", "2026-12-03", 38000)] });
    expect(books).toMatchObject({ openingCents: 0, earnedCents: 73000, paidCents: 38000, closingCents: 35000 });
    expect(books.lines.map((l) => [l.id, l.owedCents])).toEqual([["c", 35000], ["b", 23000], ["p", 0], ["a", 38000]]);
  });

  it("never says a payment was sent while it is still with the company's bank", () => {
    const one = (waiting: boolean) => booksOf({ ...december, jobs: [], payments: [{ ...pay("s", "2026-12-12", 10000, "started"), waiting }] }).lines[0].label;
    expect([one(true), one(false)]).toEqual(["On its way", "Sent"]);
  });

  it("opens with what was owed before these days, so it always ends at what the server says", () => {
    const books = booksOf({ ...december, jobs: [job("old", "2026-11-28", 9000), job("new", "2026-12-04", 5000)], payments: [] });
    expect(books).toMatchObject({ openingCents: 9000, earnedCents: 5000, closingCents: 14000 });
    expect(books.lines.at(0)!.owedCents).toBe(14000);
  });

  it("takes a payment off once it is sent and says it isn't confirmed, and leaves canceled ones and jobs still to check out", () => {
    const books = booksOf({ ...december, jobs: [job("a", "2026-12-10", 10000, "payment_started"), job("r", "2026-12-11", 7000, "calculated"), job("n", "2026-12-12", null, "needs_review")], payments: [pay("s", "2026-12-12", 10000, "started"), pay("x", "2026-12-12", 99900, "canceled")] });
    expect(books.lines.map((l) => [l.id, l.pending])).toEqual([["s", true], ["a", false]]);
    expect(books).toMatchObject({ earnedCents: 10000, paidCents: 10000, closingCents: 0, openingCents: 0 });
  });

  it("holds for any mix: earned less paid from the opening is always what is owed", () => {
    for (let n = 0; n < 200; n += 1) {
      const r = (k: number) => ((n * 7919 + k * 104729) % 9973) / 9973;
      const jobs = Array.from({ length: Math.floor(r(1) * 9) }, (_, i) => job(`j${i}`, `2026-${r(i + 2) > 0.3 ? "12" : "11"}-${String(1 + Math.floor(r(i + 3) * 28)).padStart(2, "0")}`, Math.round(r(i + 4) * 50000), ["approved", "paid", "payment_started", "calculated"][Math.floor(r(i + 5) * 4)]));
      const payments = Array.from({ length: Math.floor(r(6) * 5) }, (_, i) => pay(`p${i}`, `2026-12-${String(1 + Math.floor(r(i + 7) * 28)).padStart(2, "0")}`, Math.round(r(i + 8) * 40000)));
      const b = booksOf({ ...december, jobs, payments });
      expect(b.openingCents + b.earnedCents - b.paidCents).toBe(b.closingCents);
      expect(b.lines.length ? b.lines[0].owedCents : b.openingCents).toBe(b.closingCents);
    }
  });
});

describe("a run in a few words", () => {
  it("says who has it only from the Owner's own word", () => {
    expect(whoGotIt(["receipt_confirmed", "receipt_confirmed", "sent", "receipt_confirmed"]).words).toBe("3 of 4 got it");
    expect(whoGotIt(["receipt_confirmed", "canceled"]).words).toBe("They got it");
    expect(whoGotIt(["sent", "sent"]).words).toBe("Sent, not confirmed");
    expect(whoGotIt(["returned", "sent"]).words).toBe("1 of 2 didn't arrive");
    expect(whoGotIt(["failed", "failed"]).words).toBe("Nobody was paid");
    // No answer from Stripe isn't a no: they may have been paid.
    expect(whoGotIt(["unknown"])).toMatchObject({ words: "1 needs a look", back: 1 });
    expect(whoGotIt(["needs_attention", "unknown", "failed"]).words).toBe("2 need a look");
    expect(whoGotIt(["clearing", "clearing"]).words).toBe("On its way");
    expect(whoGotIt(["canceled"]).words).toBe("Canceled");
  });
  it("places it on the way from checked to paid", () => {
    expect(runStep(["scheduled"], true)).toBe(1);
    expect(runStep(["collecting", "collecting"], false)).toBe(2);
    expect(runStep(["sent", "processing"], false)).toBe(2);
    expect(runStep(["sent", "canceled"], false)).toBe(3);
    expect([runStep(["started", "receipt_confirmed"], false), runStep(["receipt_confirmed"], false)]).toEqual([2, 3]);
  });
  it("keeps the capital of a name in a sentence", () => expect(["Zelle", "Check", "Bank transfer"].map(byMethod)).toEqual(["Zelle", "check", "bank transfer"]));
  it("names the month on its own calendar", () => expect(monthName("2026-12-01")).toBe("December"));
});
