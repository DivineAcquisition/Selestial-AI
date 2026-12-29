/** Asking not to be emailed, in a person's own words, straight or curly apostrophes alike. */
import { describe, expect, it } from "vitest";

import { readByRule } from "./clientCare/read";
import { asksToStopEmail, straightQuotes } from "./text";

describe("what people write, read plainly", () => {
  it.each(["unsubscribe", "Stop", "STOP.", "Please stop emailing me", "Please unsubscribe me", "Hi, please don\u2019t email me again", "Do not contact us", "Thanks, but take me off your list", "Remove my email from this", "Not for us. Don't send any more", "opt out"])("honours \"%s\"", (text) => {
    expect(asksToStopEmail(text)).toBe(true);
  });

  it.each(["Sounds good, email me the details", "Can you send more info?", "I don\u2019t have your email", "We want to stop using our old software", "Happy to talk Tuesday", "Never mind the demo, what does it cost?"])("isn't an opt-out: \"%s\"", (text) => {
    expect(asksToStopEmail(text)).toBe(false);
  });

  it("reads a curly apostrophe as a straight one", () => {
    expect(straightQuotes("Don\u2019t come")).toBe("Don't come");
    const now = Date.UTC(2026, 11, 1, 16);
    for (const text of ["Don't come Friday please", "You didn't clean the kitchen", "It wasn't clean"]) {
      const { intents } = readByRule(text, now, "America/Chicago");
      expect(intents.length).toBeGreaterThan(0);
      expect(readByRule(text.replace("'", "\u2019"), now, "America/Chicago").intents).toEqual(intents);
    }
  });
});
