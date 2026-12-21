/**
 * The reply table from the agent ownership and reliability brief (section 4), through the parser. Suppression wins over
 * positive words; "stop by" is never STOP; a no to one thing is never read as a yes to it; quoted material and
 * Prospector's own footer are never the person's words. The inbound mutation's side of the same table (suppression,
 * pending sends, the Sales opportunity) is in convex/prospectorReplyTable.test.ts.
 */
import { describe, expect, it } from "vitest";

import { readReply } from "./replies";
import { HAND_OFF_AT_ONCE, POSITIVE, type ReplyCategory } from "./spec";

const FROM = "Jordan Reyes <jordan@maple-offices.example>";
const read = (text: string, extra: { subject?: string; from?: string; automatic?: boolean } = {}) =>
  readReply({ text, subject: extra.subject ?? "Re: Evening cleaning for Maple Offices", from: extra.from ?? FROM, automatic: extra.automatic ?? false });

/** What the brief requires of each reply, as the set of categories that satisfy it. */
const STOP: ReplyCategory[] = ["unsubscribe"];
const NO_POSITIVE_LEAD: ReplyCategory[] = ["not_interested", "needs_review", "has_provider"];
const NO_APPOINTMENT: ReplyCategory[] = ["not_interested", "needs_review"];

describe("the brief's reply table", () => {
  it.each<[string, string, ReplyCategory[]]>([
    ["Don't send me any more quotes", "Re: Evening cleaning", STOP],
    ["Don’t send me any more quotes", "Re: Evening cleaning", STOP],
    ["Please don't email me again", "Re: Evening cleaning", STOP],
    ["Please don’t email me again.", "Re: Evening cleaning", STOP],
    ["Stop please", "Re: Evening cleaning", STOP],
    ["STOP", "Re: Evening cleaning", STOP],
    ["remove us", "Re: Evening cleaning", STOP],
    ["Remove us.", "Re: Evening cleaning", STOP],
    ["We don't need a quote", "Re: Evening cleaning", NO_POSITIVE_LEAD],
    ["We don’t need a quote.", "Re: Evening cleaning", NO_POSITIVE_LEAD],
    ["No walkthrough please", "Re: Evening cleaning", NO_APPOINTMENT],
    ["Can you send a quote?", "Re: Evening cleaning", ["pricing"]],
    ["Can you stop by on Friday?", "Re: Evening cleaning", ["walkthrough"]],
    ["We already have a cleaner. Try us in March.", "Re: Evening cleaning", ["not_now", "renewal_later", "has_provider"]],
    ["Wrong person, contact our facilities manager", "Re: Evening cleaning", ["referral"]],
  ])("%s", (text, subject, allowed) => {
    expect(allowed).toContain(read(text, { subject }).category);
  });

  it("never reads a refusal of a walkthrough or a quote as a positive lead, or a STOP-like word as a walkthrough", () => {
    for (const text of ["No walkthrough please", "We don't need a quote", "We don’t need a quote", "No quote needed, thanks"]) {
      expect(POSITIVE).not.toContain(read(text).category);
      expect(HAND_OFF_AT_ONCE).not.toContain(read(text).category);
    }
    expect(read("Can you stop by on Friday?").category).not.toBe("unsubscribe");
    expect(read("Stop by any evening after 6.").category).toBe("walkthrough");
  });

  it("respects 'no walkthrough, just send a quote': the quote alone, or a person reads it", () => {
    const category = read("No walkthrough, just send a quote").category;
    expect(["pricing", "needs_review"]).toContain(category);
    expect(category).not.toBe("walkthrough");
  });

  it("ignores quoted material and Prospector's own footer in an out-of-office reply", () => {
    const text = "I am out of the office until Monday with limited access to email.\n\n> Reply \"unsubscribe\" and we won't write again.\n> If you'd rather not hear from us, reply unsubscribe.";
    expect(read(text, { automatic: true, subject: "Automatic reply: Evening cleaning" }).category).toBe("out_of_office");
  });

  it("keeps a legitimate automatic unsubscribe (a mail program's Unsubscribe button)", () => {
    expect(read("This message was automatically generated.", { automatic: true, subject: "unsubscribe" }).category).toBe("unsubscribe");
  });

  it("reads a subject-only opt-out, with or without punctuation", () => {
    for (const subject of ["Unsubscribe", "unsubscribe!", "Re: remove me", "STOP", "opt-out"]) expect(read("", { subject }).category).toBe("unsubscribe");
  });

  it("lets an opt-out win over positive words in the same reply", () => {
    expect(read("Sounds interesting but please remove us from your list.").category).toBe("unsubscribe");
    expect(read("Interested in a quote? No. Do not contact us again.").category).toBe("unsubscribe");
  });

  it("an opt-out after a signature or a forwarded block is still the person's", () => {
    expect(read("Please stop emailing us.\n\nJordan Reyes\nFacilities | Maple Offices\n410-555-0100").category).toBe("unsubscribe");
  });

  it("a long ambiguous reply goes to a person", () => {
    expect(read("We have been thinking about our facilities. ".repeat(60)).category).toBe("needs_review");
  });

  it("a delivery failure and a complaint are never a lead", () => {
    expect(read("Delivery to the following recipient failed permanently", { from: "mailer-daemon@googlemail.com", automatic: true, subject: "Delivery Status Notification (Failure)" }).category).toBe("delivery_failure");
    expect(read("This is spam. How did you get my email?").category).toBe("complaint");
  });
});
