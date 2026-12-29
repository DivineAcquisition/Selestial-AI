import { signedAs } from "./smsVoice";
import { splitReply, wholeBody } from "./splitReply";
import { describe, expect, it } from "vitest";

import { asksForPerson, asksIfAutomated, automationAnswer, claimsHuman, introducesSender, introduction, styleProblem, threadActive, voiceProblem, type VoiceRules } from "./smsVoice";

const names = ["Alpha Cleaning"];
const problem = (text: string, rules: Partial<VoiceRules> = {}) => voiceProblem(text, { names, ...rules });

describe("introductions", () => {
  it("accepts the business and its assistant on first contact", () => {
    for (const text of [`Hi Dana, ${introduction("Alpha Cleaning")} How many bedrooms?`, "Hi Dana, it's Alpha. How many bedrooms?", "Thanks for asking Alpha Cleaning about a deep clean.", "Hello, this is the team at Alpha Cleaning.", "I'm the automated assistant for Alpha Cleaning."]) expect(problem(text, { thread: "first" }), text).toBeNull();
  });

  it("asks a first message to say who is writing", () => {
    expect(problem("Hi Dana, how many bedrooms?", { thread: "first" })).toMatch(/This is Alpha Cleaning's assistant\./);
    // A short form of the name that is also an ordinary word isn't the business.
    expect(voiceProblem("Hi Dana, Fresh linens are included.", { names: ["Fresh Cleaning"], thread: "first" })).toMatch(/first message/);
  });

  it("refuses a sender introduced by a role", () => {
    for (const text of ["Hi Dana, this is Sales from Alpha Cleaning.", "Hi Dana, I'm the scheduling coordinator at Alpha Cleaning.", "This is Alpha Cleaning's sales agent.", "Hi! It's your Customer Care representative.", "I'm your account manager, happy to help.", "I am the owner of Alpha Cleaning."]) expect(problem(text), text).toMatch(/by a role/);
  });

  it("refuses an invented person, and allows a name the company wrote", () => {
    for (const text of ["Hey Dana, it's Jess with Alpha Cleaning. Still good for tomorrow?", "Hi Dana, this is Jess.", "Hi, I’m Jess and I can help.", "My name is Jess Park.", "Hi Dana, Jess with Alpha. Quick note.", "Jess here from Alpha Cleaning.", "Your visit is set for 9.\n- Jess", "Your visit is set.\nJess, Alpha Cleaning"]) expect(problem(text), text).toMatch(/person named Jess/);
    expect(problem("Hi Dana, this is Jess with Alpha Cleaning.", { approved: "Sign as Jess." })).toBeNull();
    expect(voiceProblem("Hi Dana, it's Jess at Alpha.", { names: ["Jess at Alpha", "Alpha Cleaning"] })).toBeNull();
  });

  it("leaves ordinary sentences alone", () => {
    for (const text of ["Hi Dana, Maria from Alpha Cleaning is on her way.", "It's Maria, arriving at 9.", "It's Maria from our crew.", "This is Maria's visit on Friday.", "It's Friday at 9. Does that work?", "This is a quick note about your quote. It's open until Mar 12.", "It's cleaner and safer for pets.", "I'm glad it went well. It's the owner's decision.", "This is your cleaner for Friday: Maria.", "Thanks, Dana!", "It's Alpha Cleaning policy to bring supplies.", "A person on our team will reply."]) expect(problem(text, { thread: "active" }), text).toBeNull();
  });

  it("doesn't introduce anyone again in an active thread, except to answer what it is", () => {
    for (const text of ["Hi Dana, this is Alpha Cleaning's assistant. How many bathrooms?", "It's Alpha Cleaning. How many bathrooms?", "I'm the assistant for Alpha Cleaning."]) {
      expect(problem(text, { thread: "active" }), text).toMatch(/already in this conversation/);
      expect(problem(text), text).toBeNull();
    }
    expect(problem(automationAnswer("Alpha Cleaning"), { thread: "active", askedIfAutomated: true })).toBeNull();
    expect(problem("Yes, I'm an AI agent for Alpha Cleaning.", { thread: "active", askedIfAutomated: true })).toBeNull();
    expect(problem("Got it, 3 bedrooms. How many bathrooms?", { thread: "active" })).toBeNull();
  });

  it("refuses claims to be human and details nobody filled in", () => {
    for (const text of ["I'm a real person", "I’m not a bot", "This isn't a bot", "Yes, I'm human!", "You're texting with a person"]) expect(problem(text, { askedIfAutomated: true }), text).toMatch(/claims to be a person/);
    expect(claimsHuman("If you'd rather talk with a real person, say so.")).toBe(false);
    for (const text of ["Hi [Name], Alpha Cleaning here.", "Hi {first_name}, it's Alpha Cleaning.", "Hi {{name}}"]) expect(problem(text), text).toMatch(/nobody filled in/);
    expect(problem("Your quote is ready: {link}")).toBeNull();
  });

  it("knows an introduction when it sees one", () => {
    expect(introducesSender("Hi Dana, this is Alpha Cleaning's assistant.", names)).toBe(true);
    expect(introducesSender("Hi Dana! Your quote is ready.", names)).toBe(false);
  });
});

describe("what a person asks", () => {
  it("recognises a question about automation", () => {
    for (const text of ["is this a bot lol", "Are you a robot?", "are you real", "Am I talking to a person or a machine?", "is this automated?", "Is this a real person", "are you AI?", "Are you guys using AI?"]) expect(asksIfAutomated(text), text).toBe(true);
    for (const text of ["Is it ok if the robot vacuum is out?", "Is this automated billing?", "Are you available Friday?", "3 bedrooms", "Is it one person cleaning?", "Do you clean machine rooms?"]) expect(asksIfAutomated(text), text).toBe(false);
  });

  it("recognises a request for a person", () => {
    for (const text of ["Can I talk to a real person?", "human please", "Could I speak with the owner?", "please have a person call me", "I'd rather have a person"]) expect(asksForPerson(text), text).toBe(true);
    for (const text of ["Is this a real person?", "I have to speak with the owner first", "Can someone text me a quote?", "How many people come?", "It's a one person apartment"]) expect(asksForPerson(text), text).toBe(false);
  });

  it("calls a thread active for a day", () => {
    const now = 10 * 24 * 60 * 60_000;
    expect(threadActive(now - 1000, now)).toBe(true);
    expect(threadActive(now - 25 * 60 * 60_000, now)).toBe(false);
    expect(threadActive(undefined, now)).toBe(false);
  });
});

describe("how a message reads", () => {
  it("accepts what a friendly office would text", () => {
    for (const text of ["Got it, 3 bedrooms. How many bathrooms? Count a half bath as 0.5.", "No problem! I've got Thu, Mar 4 at 10:00 AM or Fri, Mar 5 at 1:00 PM open. Either work?", "Hi Dana, it's Alpha Cleaning. Still good for tomorrow, 9 to 10am? Same plan for getting in as last time?", "Got it, I'll make sure Maria has the updated code. See you tomorrow!", "Absolutely, we bring supplies.", "Please don't text card numbers here, the link is the safe way.", "Can you call the office with the new one so the crew can get in?", "Could you give the crew the gate code when they arrive?", "Your cleaner's 30-minute window starts at 9."]) expect(styleProblem(text, "sms"), text).toBeNull();
  });

  it("refuses stock phrases, pressure, markup, lists, long texts and access codes", () => {
    const refused: [string, RegExp][] = [
      ["I hope this message finds you well.", /Leave out/],
      ["Just checking in on your quote.", /Leave out "Just checking in"/],
      ["Certainly! We do that.", /Leave out/],
      ["I\u2019d be happy to assist you with that.", /Leave out/],
      ["Please don't hesitate to contact us.", /Leave out/],
      ["This is our final attempt to reach you.", /Leave out/],
      ["Reply 1 to confirm.", /Leave out/],
      ["Last chance to book this week.", /presses them/],
      ["Your quote is ready \u2014 take a look.", /dashes/],
      ["We do:\n- Kitchens\n- Bathrooms", /no lists/],
      ["**Your quote** is ready.", /plain text/],
      ["Thanks! \u{1F389}\u{1F389}", /emoji/],
      ["Got it, the gate code is 4821.", /access code/],
      ["Can you text me your card number?", /card number or an entry code/],
      ["Please send the new gate code.", /card number or an entry code/],
      ["Bedrooms? Bathrooms? Pets?", /one question/],
      ["We clean. ".repeat(60), /too long/],
    ];
    for (const [text, why] of refused) expect(styleProblem(text, "sms"), text).toMatch(why);
    // An email may have a list, and be longer.
    expect(styleProblem("We do:\n- Kitchens\n- Bathrooms", "email")).toBeNull();
  });
});

describe("the name the Owner gave the assistant", () => {
  const names = ["Alpha Cleaning"];
  const rules = { names, assistant: "Jess" };

  it("is used, and a first message still says it is an assistant", () => {
    expect(introduction("Alpha Cleaning", "Jess")).toBe("this is Jess, Alpha Cleaning's assistant.");
    expect(signedAs("Alpha Cleaning", "Jess")).toBe("Jess with Alpha Cleaning");
    expect(signedAs("Alpha Cleaning")).toBe("Alpha Cleaning");
    expect(voiceProblem("Hi Dana, this is Jess, Alpha Cleaning's assistant. How many bedrooms?", { ...rules, thread: "first" })).toBeNull();
    expect(voiceProblem("Hi Dana, it's Jess with Alpha Cleaning. How many bedrooms?", { ...rules, thread: "first" })).toMatch(/say that Jess is the assistant/);
    expect(voiceProblem("Hi Dana, it's Jess with Alpha Cleaning. Still good for tomorrow?", rules)).toBeNull();
  });

  it("is the only name allowed, never repeated in an active thread, and never a person", () => {
    expect(voiceProblem("Hi Dana, it's Maria with Alpha Cleaning.", rules)).toMatch(/person named Maria/);
    expect(voiceProblem("Hi Dana, it's Jess with Alpha Cleaning.", { names })).toMatch(/person named Jess/);
    expect(voiceProblem("It's Jess with Alpha Cleaning. How many bedrooms?", { ...rules, thread: "active" })).toMatch(/don't introduce/);
    expect(voiceProblem("I'm a real person, Jess.", rules)).toMatch(/claims to be a person/);
    expect(voiceProblem("I'm Jess, your scheduling coordinator.", rules)).not.toBeNull();
  });
});

describe("a long reply as two texts", () => {
  const long = "Yes, we bring all our own supplies, and the crew can use yours instead if you have pets or allergies at home. Just leave them on the kitchen counter for us. How many bedrooms and bathrooms do you have?";

  it("sends the answer, then the question", () => {
    const [first, second] = splitReply(long)!;
    expect(first).toMatch(/kitchen counter for us\.$/);
    expect(second).toBe("How many bedrooms and bathrooms do you have?");
    expect(wholeBody({ body: first, rest: second })).toBe(long);
  });

  it("keeps a short text, a price, a link, STOP and a signature whole, and doesn't break at an abbreviation", () => {
    for (const text of ["Got it. How many bathrooms?", `${long} It's $185.00.`, `${long} https://a.example/q`, `${long} {link}`, `${long} Reply STOP to opt out.`, `${long}\nAlpha Cleaning`, "word ".repeat(50)]) expect(splitReply(text), text).toBeNull();
    const address = `The crew parks behind the building on the corner of Oak and ${"Third ".repeat(12)}and walks over to St. Mary for the visit at 9 a.m. Tuesday with everything they need for it.`;
    expect(splitReply(address)).toBeNull();
  });
});
