import { describe, expect, it } from "vitest";

import { checkDraft, inboundEscalations } from "./aiGuard";

describe("what HQ's AI hands to a person", () => {
  it.each([
    ["Can you migrate all our customers?", "migration"],
    ["How does migration work?", "migration"],
    ["Can you import our clients?", "migration"],
    ["Can we negotiate?", "pricing"],
    ["Any discounts or deals?", "pricing"],
    ["Would you waive the first month?", "pricing"],
    ["Do you have contracts?", "contract"],
    ["What about liability?", "contract"],
    ["I'm really frustrated", "complaints"],
    ["This is a complaint", "complaints"],
    ["I’m disappointed", "complaints"],
    ["She was diagnosed last week", "sensitive"],
    ["don’t text me", "opt_out"],
    ["Don’t contact me again", "opt_out"],
    ["Do not email us", "opt_out"],
    ["Please quit messaging", "opt_out"],
  ])("%s", (text, key) => {
    expect(inboundEscalations(text).map((e) => e.key)).toContain(key);
  });

  it.each(["What does the Sales agent do?", "Can we talk Thursday instead?", "We use Jobber and have 12 cleaners.", "I clock in at 8, call me after", "Thanks!"])("leaves an ordinary message to the AI: %s", (text) => {
    expect(inboundEscalations(text)).toEqual([]);
  });
});

describe("what HQ's AI may write", () => {
  const approved = { approvedText: "The Standard plan is $299 a month, or $2,990.00 a year. There is no long-term contract. More at selestial.io.", approvedUrls: ["https://cal.com/selestial/demo", "https://www.selestial.io/pricing"] };
  const rules = (draft: string) => checkDraft(draft, approved).problems.map((p) => p.rule);

  it.each([
    "It's $299 a month.",
    "It's 299 dollars a month, or $2990 a year.",
    "There's no contract.",
    "Book here: https://cal.com/selestial/demo.",
    "Book here: https://cal.com/selestial/demo?month=2027-01",
    "Book at cal.com/selestial/demo",
    "See www.selestial.io/pricing, or selestial.io",
    "Write to malik@selestial.io and we'll look at it together.",
  ])("may repeat what is approved: %s", (draft) => {
    expect(rules(draft)).toEqual([]);
  });

  it.each([
    ["It's $29 a month.", "no_money"],
    ["It's $250 a month.", "no_money"],
    ["It's $299 a month, or $199 if you start today.", "no_money"],
    ["It's €299 a month.", "no_money"],
    ["It's two hundred dollars.", "no_money"],
    ["I can take 50% off.", "no_money"],
    ["There are discounts for that.", "no_money"],
    ["You take on no liability.", "no_contract"],
    ["We promised that already.", "no_guarantee"],
    ["We’ll migrate all of it.", "no_migration_scope"],
    ["Book at calendly.com/somebody", "approved_links"],
    ["Book at cal.com/somebody-else", "approved_links"],
    ["See https://selestial.example/pricing", "approved_links"],
  ])("never sends what isn't: %s", (draft, rule) => {
    expect(rules(draft)).toContain(rule);
  });
});
