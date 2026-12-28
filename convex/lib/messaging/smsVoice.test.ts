import { describe, expect, it } from "vitest";

import { asksForPerson, asksIfAutomated, automationAnswer, claimsHuman, greetingName, introducesSender, introduction, threadActive, usableFirstName, voiceProblem, type VoiceRules } from "./smsVoice";

const names = ["Alpha Cleaning"];
const problem = (text: string, rules: Partial<VoiceRules> = {}) => voiceProblem(text, { names, ...rules });

describe("the name to greet by", () => {
  it("uses a real first name, however the record writes it", () => {
    for (const [name, first] of [["Dana Lee", "Dana"], ["  maria   lopez ", "maria"], ["Lopez, Maria", "Maria"], ["José Núñez", "José"], ["Mary-Ann O’Neil", "Mary-Ann"], ["Dana & Mark", "Dana"], ["李 雷", "李"], ["Na Li", "Na"], ["Guest Porter", "Guest"]]) expect(usableFirstName(name), name).toBe(first);
  });

  it("never greets a number, an address, a placeholder, a title or a company", () => {
    for (const name of ["", undefined, null, "+1 (555) 010-7070", "5550107070", "dana@example.com", "Unknown", "Unknown Caller", "New Lead", "Lead 1042", "N/A", "Customer 12", "Cleaner 3", "applicant", "Website visitor", "no name", "{first_name}", "[Name]", "Mr. Smith", "D", "Oak Street Dental LLC", "http://x.test"]) {
      expect(usableFirstName(name), String(name)).toBeNull();
      expect(greetingName(name)).toBe("there");
    }
  });
});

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
