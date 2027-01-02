import { describe, expect, it } from "vitest";

import { countSegments } from "../messagingBilling/segments";
import type { Requirement } from "./facts";
import { acceptWording, answerMessage, askTogether, designedQuoteReminder, questionMessage, quoteMessage, quoteReminder, roomsHeard, type Voice } from "./words";

const voice: Voice = { company: "Alpha Cleaning", tone: "warm", signature: null, firstContact: false, channel: "sms" };
const active: Voice = { ...voice, active: true };
const ask = (...asks: string[]) => asks.map((text) => ({ ask: text }) as Requirement);
const names = ["Alpha Cleaning"];

describe("how a Sales message starts", () => {
  it("introduces the assistant first, says nothing in an active text thread, and names the business after a quiet spell", () => {
    const say = (v: Voice, name = "Dana Lee") => answerMessage(name, v, "Yes, we do.", null);
    expect(say({ ...voice, firstContact: true })).toBe("Hi Dana, this is Alpha Cleaning's assistant. Yes, we do. Reply STOP to opt out.");
    expect(say(active)).toBe("Yes, we do.");
    expect(say(voice)).toBe("Hi Dana, it's Alpha Cleaning. Yes, we do.");
    expect(say({ ...voice, firstContact: true, tone: "formal", channel: "email" }, "555 010 7070")).toBe("Hello there, this is Alpha Cleaning's assistant. Yes, we do.\nAlpha Cleaning");
    expect(say({ ...active, channel: "email", signature: "The Alpha team" })).toBe("Hi Dana! Yes, we do.\nThe Alpha team");
  });

  it("acknowledges a room count once, after the answer to their question", () => {
    expect(roomsHeard({ bedrooms: 1, bathrooms: 2.5 })).toBe("Got it, 1 bedroom and 2.5 bathrooms.");
    expect(roomsHeard({ bedrooms: 0 })).toBeNull();
    expect(roomsHeard({})).toBeNull();
    expect(questionMessage("Dana", active, { service: null, ask: ask("How many bathrooms?"), answered: "We bring supplies.", heard: "Got it, 3 bedrooms." })).toBe("We bring supplies. Got it, 3 bedrooms. How many bathrooms?");
    expect(questionMessage("Dana", { ...voice, firstContact: true }, { service: "Deep clean", ask: askTogether([{ key: "bedrooms", ask: "Bedrooms?" }, { key: "bathrooms", ask: "Bathrooms?" }, { key: "schedule", ask: "How often?" }] as Requirement[]), answered: "We bring supplies." })).toBe("Hi Dana, this is Alpha Cleaning's assistant. Happy to get you a price for Deep clean. We bring supplies. How many bedrooms and bathrooms? Count a half bath as 0.5. Reply STOP to opt out.");
    // Anything else is asked one at a time.
    expect(askTogether([{ key: "postalCode" }, { key: "bedrooms" }])).toEqual([{ key: "postalCode" }]);
  });

  it("starts an owner's exact template and the standard reminder with the same words", () => {
    const input = { service: "Standard clean", totalCents: 18000, validUntil: "Mar 12" };
    expect(designedQuoteReminder("Dana", voice, input, { mode: "standard" }).body).toBe(quoteReminder("Dana", voice, input));
    // An owner's own words are sent as written.
    expect(designedQuoteReminder("Dana", voice, input, { mode: "exact", subject: "Hi", body: "Hi {first_name}! Jess here: {link}" }).body).toBe("Hi Dana! Jess here: {link}");
  });

  it("stays within three segments with the link and STOP in place", () => {
    const link = `https://link.selestial.io/c/quote/${"a".repeat(22)}.${"b".repeat(43)}`;
    const quote = { service: "Standard clean", totalCents: 18500, per: "visit", estimate: false, validUntil: "Mar 12", depositCents: 5000 };
    for (const body of [quoteMessage("Dana", active, quote), quoteMessage("Dana", { ...voice, firstContact: true }, quote), quoteReminder("Dana", voice, quote)]) {
      const count = countSegments(body.replace("{link}", link));
      expect(count.encoding).toBe("gsm7");
      expect(count.segments, body).toBeLessThanOrEqual(3);
    }
  });
});

describe("acceptWording", () => {
  const quote = quoteMessage("Dana", { ...active, signature: "The Alpha team" }, { service: "Standard clean", totalCents: 18500, per: "visit", estimate: false, validUntil: "Mar 12", depositCents: 5000 });
  const first = questionMessage("Dana", { ...voice, firstContact: true }, { service: null, ask: ask("How many bedrooms?"), answered: null });

  it("keeps a rewording that says the same", () => {
    const text = "Your Standard clean quote is ready: $185.00 per visit, with a $50.00 deposit to hold it. See it here: {link} It's open until Mar 12.\nThe Alpha team";
    expect(acceptWording(quote, text, "sms", names)).toBe(text);
    expect(acceptWording(first, "Hi Dana, this is Alpha Cleaning's assistant. Happy to help! How many bedrooms do you have? Reply STOP to opt out.", "sms", names)).not.toBeNull();
  });

  it("drops one that loses the price, the deposit, the date, the link, the signature, the introduction or STOP", () => {
    for (const gone of ["$185.00", "$50.00", "Mar 12", "{link}", "\nThe Alpha team"]) expect(acceptWording(quote, quote.replace(gone, " "), "sms", names), gone).toBeNull();
    expect(acceptWording(first, first.replace("this is Alpha Cleaning's assistant.", "thanks for writing."), "sms", names)).toBeNull();
    expect(acceptWording(first, first.replace(" Reply STOP to opt out.", ""), "sms", names)).toBeNull();
  });

  it("drops one that adds an introduction, a person, a role or a figure", () => {
    for (const added of ["This is Alpha Cleaning's assistant.", "Hi Dana, it's Jess with Alpha Cleaning.", "I'm your account manager.", "It takes 2 hours.", "I'm a real person."]) expect(acceptWording(quote, `${added} ${quote}`, "sms", names), added).toBeNull();
  });
});
