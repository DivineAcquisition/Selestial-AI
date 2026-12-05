import { describe, expect, it } from "vitest";

import { depositWords, playbookChanges, timingChanged, type PlaybookShape } from "./sales-playbook";

const saved: PlaybookShape = {
  voice: { tone: "warm", signature: null },
  eligibility: { kinds: ["residential", "commercial"], textInquiries: true, commercialNeedsWalkthrough: true },
  answers: [{ id: "a1", topic: "Insurance", question: "Are you insured?", answer: "Yes, fully insured." }],
  followUp: { missingInfoHours: [24, 72], quoteHours: [48, 120], bookingHours: [24, 72] },
  discounts: { maxPercent: 0, reasons: [] },
  booking: { agreementRequired: false, deposit: { kind: "none" }, holdMinutes: 60, minimumNoticeHours: 24 },
  quotes: { validDays: 14, paymentTerms: "Due on completion.", cancellationTerms: "24 hours notice.", reviewAboveCents: null },
  escalation: { keywords: ["mold"] },
};

describe("the Sales Playbook's change review", () => {
  it("says nothing changed when nothing did, whatever the order of fields", () => {
    const reordered = JSON.parse(JSON.stringify({ ...saved, voice: { signature: null, tone: "warm" } })) as PlaybookShape;
    expect(playbookChanges(saved, reordered)).toEqual([]);
    expect(timingChanged(saved, reordered)).toBe(false);
  });

  it("names each change in the owner's words", () => {
    const edited: PlaybookShape = {
      ...saved,
      voice: { tone: "direct", signature: "Maria at Bright Home" },
      followUp: { ...saved.followUp, quoteHours: [48, 120, 240] },
      booking: { ...saved.booking, deposit: { kind: "percent", percent: 25 } },
      quotes: { ...saved.quotes, reviewAboveCents: 50000 },
      answers: [...saved.answers, { id: "a2", topic: "Supplies", question: "Do you bring supplies?", answer: "Yes." }],
    };
    expect(playbookChanges(saved, edited)).toEqual([
      "Tone: Warm → Direct",
      "Messages signed “Maria at Bright Home”",
      "Quote reminders: 3 reminders: after 2 days, 5 days later, then 10 days later",
      "Approved answers: 1 added (2 in all)",
      "Deposit: 25% of the quote (was no deposit)",
      "You review every quote above $500",
    ]);
    expect(timingChanged(saved, edited)).toBe(true);
  });

  it("describes restoring the shared signature, and ignores blank answer rows", () => {
    const before = { ...saved, voice: { tone: "warm", signature: "Maria" } };
    const after = { ...saved, answers: [...saved.answers, { id: "a9", topic: "", question: "", answer: "" }] };
    expect(playbookChanges(before, after)).toEqual(["Signature restored to your company name (emails) and none on texts"]);
    expect(depositWords({ kind: "fixed", cents: 5050 })).toBe("$50.50");
  });

  it("ignores the unused booking-step timing", () => {
    expect(playbookChanges(saved, { ...saved, followUp: { ...saved.followUp, bookingHours: [12] } })).toEqual([]);
  });
});
