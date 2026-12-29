/** What Retention takes from a customer's text, by rule: a wish to cancel and a problem, only when they say one. */
import { describe, expect, it } from "vitest";

import { readText } from "./continuity";

describe("reading a customer's text for Retention", () => {
  it.each(["I don't want to cancel my service", "Please don\u2019t stop the cleaning, we love it", "We're not trying to cancel our plan, just asking"])("records no wish to cancel for \"%s\"", (text) => {
    expect(readText(text).cancel).toBe(false);
  });

  it.each(["I want to cancel my service", "please cancel our plan", "We no longer need cleaning", "I don't need you anymore", "Please stop the service", "I'm not happy, cancel my plan", "I'm not happy cancel my plan", "I didn't want to stop but I need to cancel"])("records a wish to cancel for \"%s\"", (text) => {
    expect(readText(text).cancel).toBe(true);
  });

  it.each(["I forgot to leave the key out", "Sorry, we missed your call", "Never disappointed with you guys!", "Nothing was missed, looks great", "No complaints here", "I didn't get your email, can you resend?"])("opens no case for \"%s\"", (text) => {
    expect(readText(text).problem).toBe(false);
  });

  it.each(["You missed the bathroom", "They forgot the kitchen", "I didn't get my oven cleaned", "The floors are still dirty", "We're not happy with the clean", "The shower wasn't cleaned", "I'm disappointed", "I want to complain", "Sorry I missed your call. The kitchen was skipped.", "I forgot to tell you they missed the kitchen"])("sees a problem in \"%s\"", (text) => {
    expect(readText(text).problem).toBe(true);
  });
});
