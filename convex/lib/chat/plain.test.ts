/** Nothing of how Selestial works inside reaches a person in a chat, and what they do need is left alone. */
import { describe, expect, it } from "vitest";

import { plainLine, plainReply } from "./plain";

const ID = "k57abcdefghijklmnopqrstuvwx1234";

describe("what a person is shown of a reply", () => {
  it("leaves ordinary writing exactly as it is", () => {
    for (const text of [
      "**Done.** Dana's clean is Thursday, January 7 at 9:00 AM for $185.00.\n\n1. Confirm the crew\n2. Text Dana",
      "| Service | Price |\n| --- | --- |\n| Deep clean | $320.00 |",
      "Write to dana_ortiz@example.com or @clean_home_co, and see https://example.com/a_b?x_y=1 for details.",
      "Open [Services](/app/services) or the file march_invoices.pdf.",
      "Price: [[TO CONFIRM: monthly price]]. Call 555-010-1234 from your iPhone; eBay and QuickBooks are fine.",
      "5 < 6 and 7 > 3. 2*3*4 = 24.",
    ])
      expect(plainReply(text)).toBe(text);
  });

  it("says names of tools and fields in words, in or out of code marks", () => {
    expect(plainReply("I'll run `publish_booking_experience` once amountsConfirmed is set.")).toBe("I'll run publish booking experience once amounts confirmed is set.");
    expect(plainReply("The stage is `not_qualified`.")).toBe("The stage is not qualified.");
    expect(plainReply("priceCents: 12500")).toBe("price: $125.00");
    expect(plainReply("Hi {first_name}, apply here: {link}")).toBe("Hi [first name], apply here: [link]");
  });

  it("takes record ids out, with the words that only introduce them", () => {
    expect(plainReply(`Booked Dana's visit (id: ${ID}).`)).toBe("Booked Dana's visit.");
    expect(plainReply(`Booked the visit (${ID}) for Thursday.`)).toBe("Booked the visit for Thursday.");
    expect(plainReply(`Dana Ortiz, customerId: ${ID}, is ready.`)).toBe("Dana Ortiz, is ready.");
    expect(plainReply(`Open [Dana](/app/customers/${ID}).`)).toBe(`Open [Dana](/app/customers/${ID}).`);
  });

  it("never shows JSON: what it says is said in words, and what is only ours is left out", () => {
    expect(plainReply(`Here it is:\n\n\`\`\`json\n{"customerId":"${ID}","name":"Dana Ortiz","amountCents":18500,"urgent":true,"revision":4}\n\`\`\`\n\nAnything else?`)).toBe("Here it is:\n\n- Name: Dana Ortiz\n- Amount: $185.00\n- Urgent: yes\n\nAnything else?");
    expect(plainReply('{"tool":"book_visit",\n "arguments":{"crew":2}}')).toBe("- Tool: book visit\n- Crew: 2");
    expect(plainReply(`\`\`\`\n{"id":"${ID}"}\n\`\`\``)).toBe("");
  });

  it("never shows code, but keeps words someone set apart to copy", () => {
    expect(plainReply("Add this:\n```html\n<script src='x'></script>\n```\nDone.")).toBe("Add this:\nDone.");
    expect(plainReply("```\nconst x = 1;\nreturn x;\n```")).toBe("");
    expect(plainReply("```\nHi Dana,\nYour clean is booked for Thursday.\n```")).toBe("Hi Dana,\nYour clean is booked for Thursday.");
  });

  it("leaves out tags and notes about its own work that a model copied", () => {
    expect(plainReply("[Action list_services: done. 4 services in the catalog]\nYou have four services.")).toBe("You have four services.");
    expect(plainReply('<record name="Dana">Dana is a weekly client.</record>')).toBe("Dana is a weekly client.");
  });

  it("turns one of our addresses into a link with words", () => {
    expect(plainReply("Finish it at /app/services/changes.")).toBe("Finish it at [this page](/app/services/changes).");
  });

  it("holds back what may turn out to be ours while it is still being written", () => {
    const whole = `Booked it (id: ${ID}). Next I run \`send_quote\` for Dana.\n\n\`\`\`json\n{"stage":"won"}\n\`\`\`\nAll done.`;
    for (let at = 1; at <= whole.length; at += 1) {
      const shown = plainReply(whole.slice(0, at), true);
      expect(shown).not.toMatch(/[a-z]_|[{}]|```|[a-z0-9]{16,}/);
    }
    expect(plainReply(whole)).toBe("Booked it. Next I run send quote for Dana.\n\n- Stage: won\nAll done.");
  });

  it("does the same for one line, and leaves an empty one empty", () => {
    expect(plainLine("input.targetMarginPercent is required.")).not.toMatch(/targetMargin/);
    expect(plainLine("Queued. Use list_services.")).toBe("Queued. Use list services.");
    expect(plainLine(null)).toBeNull();
  });
});
