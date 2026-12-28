import { describe, expect, it } from "vitest";

import {
  aiTextProblem,
  APPLICATION_REMINDER_SPEC,
  cleanDesign,
  compose,
  designFingerprint,
  designProblem,
  forDisplay,
  insertPersonalLine,
  QUOTE_REMINDER_SPEC,
  sampleValues,
  switchMode,
  withoutPersonalLine,
} from "./messageDesign";

const APP = APPLICATION_REMINDER_SPEC;
const QUOTE = QUOTE_REMINDER_SPEC;

describe("message designs", () => {
  it("checks a template: fields it can fill, the link once and only in the body, and no typed prices for a quote", () => {
    expect(designProblem({ mode: "standard" }, APP)).toBeNull();
    expect(designProblem({ mode: "exact", subject: "Finish your {role} application", body: "Hi {first_name}, finish here: {link}" }, APP)).toBeNull();
    expect(designProblem({ mode: "exact", subject: "", body: "x {link}" }, APP)).toMatch(/subject/);
    expect(designProblem({ mode: "exact", subject: "Hi", body: "Finish your application." }, APP)).toMatch(/must include \{link\}/);
    expect(designProblem({ mode: "exact", subject: "Your link {link}", body: "{link}" }, APP)).toMatch(/can't go in the subject/);
    expect(designProblem({ mode: "exact", subject: "Hi", body: "{link} and again {link}" }, APP)).toMatch(/once/);
    expect(designProblem({ mode: "exact", subject: "Hi", body: "Your pay is {pay}: {link}" }, APP)).toMatch(/\{pay\}/);
    expect(designProblem({ mode: "exact", subject: "Hi", body: "Go to https://example.test now" }, APP)).toMatch(/link/);
    expect(designProblem({ mode: "exact", subject: "Your quote", body: "Only $150 today: {link}" }, QUOTE)).toMatch(/Use \{price\}/);
    expect(designProblem({ mode: "exact", subject: "Your quote", body: "Your {service} quote is {price}: {link}" }, QUOTE)).toBeNull();
  });

  it("asks for the personal line once in a personalized template, and real instructions for AI to write from", () => {
    expect(designProblem({ mode: "personalize", subject: "Hi", body: "Hi {first_name}. Finish here: {link}" }, APP)).toMatch(/\{personal_line\} once/);
    expect(designProblem({ mode: "exact", subject: "Hi", body: "{personal_line} {link}" }, APP)).toMatch(/only for "Personalize/);
    expect(designProblem({ mode: "personalize", subject: "Hi", body: "Hi {first_name}. {personal_line} Finish here: {link}", instructions: "Mention it takes ten minutes." }, APP)).toBeNull();
    expect(designProblem({ mode: "instructions", subject: "Your application", instructions: "Short." }, APP)).toMatch(/instructions/);
    expect(designProblem({ mode: "instructions", subject: "Your application", instructions: "Remind them kindly, and say the form is quick to finish." }, APP)).toBeNull();
  });

  it("fills in fields from the record, falls back where it has none, and keeps the link for the sender", () => {
    const words = compose({ mode: "exact", subject: "Your {role} application", body: "Hi {first_name}, finish here: {link}" }, APP, { "{first_name}": null, "{role}": "House Cleaner", "{company}": "Alpha" });
    expect(words).toMatchObject({ subject: "Your House Cleaner application", body: "Hi there, finish here: {link}", fallback: false });
    expect(words.missing).toEqual([{ token: "{first_name}", label: "Applicant first name", used: "there" }]);
    expect(forDisplay(words.body)).toBe("Hi there, finish here: [secure link]");
  });

  it("uses what AI wrote where it was accepted, and otherwise leaves the line out or goes back to the standard words", () => {
    const values = sampleValues(APP, "Alpha Cleaning");
    const design = { mode: "personalize" as const, subject: "Your {role} application", body: "Hi {first_name},\n\n{personal_line}\n\nFinish here:\n{link}" };
    expect(compose(design, APP, values, { line: "It only takes a few minutes." }).body).toBe("Hi Maria,\n\nIt only takes a few minutes.\n\nFinish here:\n{link}");
    expect(compose(design, APP, values)).toMatchObject({ body: "Hi Maria,\n\nFinish here:\n{link}", fallback: true });
    const written = compose({ mode: "instructions", subject: "A reminder from {company}", instructions: "Remind them kindly." }, APP, values);
    expect(written.fallback).toBe(true);
    expect(written.subject).toBe("A reminder from Alpha Cleaning");
    expect(written.body).toContain("is not finished yet");
  });

  it("takes the personal line out cleanly, in a paragraph or mid-sentence", () => {
    expect(withoutPersonalLine("Hi.\n\n{personal_line}\n\nBye {link}")).toBe("Hi.\n\nBye {link}");
    expect(withoutPersonalLine("Hi. {personal_line} Bye {link}")).toBe("Hi. Bye {link}");
    expect(insertPersonalLine("Hi {first_name},\n\nFinish it:\n{link}")).toBe("Hi {first_name},\n\n{personal_line}\n\nFinish it:\n{link}");
    expect(insertPersonalLine("Hi {first_name}! Your quote is open: {link}")).toBe("Hi {first_name}! {personal_line} Your quote is open: {link}");
  });

  it("refuses what AI wrote that types a figure, a link, a promise, an opt-out or a hiring decision", () => {
    const approved = "Role: House Cleaner\nThe form takes about 10 minutes.";
    expect(aiTextProblem("It only takes a few minutes to finish.", APP, "line", approved)).toBeNull();
    expect(aiTextProblem("It takes about 10 minutes.", APP, "line", approved)).toBeNull();
    expect(aiTextProblem("It takes 5 minutes.", APP, "line", approved)).toMatch(/"5 minutes"/);
    expect(aiTextProblem("Visit www.example.com to finish.", APP, "line", approved)).toMatch(/link/);
    expect(aiTextProblem("We guarantee you an interview.", APP, "line", approved)).toMatch(/promise/);
    expect(aiTextProblem("You're shortlisted!", APP, "line", approved)).toMatch(/hiring decision/);
    expect(aiTextProblem("Reply STOP to opt out.", APP, "line", approved)).toMatch(/opt out/);
    expect(aiTextProblem("Hi {first_name}.", APP, "line", approved)).toMatch(/merge field/);
    expect(aiTextProblem("", APP, "line", approved)).toMatch(/nothing/);
    // A quote's price can only be the field: a typed one is refused even when it is right.
    expect(aiTextProblem("Hi {first_name}, your {service} quote for {price} is open until {valid_until}: {link}", QUOTE, "body", "Be brief.")).toBeNull();
    expect(aiTextProblem("Hi {first_name}, your quote for $180 is ready: {link}", QUOTE, "body", "Be brief.")).toMatch(/"\$180"/);
    expect(aiTextProblem("Hi {first_name}, your quote is ready.", QUOTE, "body", "Be brief.")).toMatch(/\{link\} exactly once/);
    expect(aiTextProblem("Hi {first_name}, get 10% off today only: {link}", QUOTE, "body", "Be brief.")).toBeTruthy();
    expect(aiTextProblem("Hi {first_name}, act now: {link}", QUOTE, "body", "Be brief.")).toMatch(/pressured/);
    expect(aiTextProblem("Hi {first_name}, {discount} for you: {link}", QUOTE, "body", "Be brief.")).toMatch(/\{discount\}/);
  });

  it("keeps the words someone wrote when they switch mode, and fingerprints only real changes", () => {
    const exact = switchMode(undefined, "exact", APP);
    expect(exact).toMatchObject({ mode: "exact", subject: APP.standard.subject, body: APP.standard.body });
    const personal = switchMode(exact, "personalize", APP);
    expect(personal.body).toContain("{personal_line}");
    expect(switchMode(personal, "exact", APP).body).toBe(APP.standard.body);
    expect(switchMode(personal, "instructions", APP)).toEqual({ mode: "instructions", subject: APP.standard.subject, instructions: "" });
    expect(switchMode(personal, "standard", APP)).toEqual({ mode: "standard" });
    expect(cleanDesign({ mode: "standard", subject: "x", body: "y" })).toEqual({ mode: "standard" });
    expect(designFingerprint({ mode: "standard" })).toBe("standard");
    expect(designFingerprint({ mode: "exact", subject: "A", body: "B {link}" })).not.toBe(designFingerprint({ mode: "exact", subject: "A", body: "C {link}" }));
    expect(designFingerprint({ mode: "exact", subject: " A ", body: "B {link}\n" })).toBe(designFingerprint({ mode: "exact", subject: "A", body: "B {link}" }));
  });

  it("refuses AI words that invent a sender, introduce a role or repeat the introduction", () => {
    const check = (text: string, part: "line" | "body", approved = "") => aiTextProblem(text, QUOTE, part, approved, "Oak Street Cleaning");
    for (const line of ["Hi, just a quick note.", "This is Oak Street Cleaning's assistant.", "It's Oak Street Cleaning with a reminder."]) expect(check(line, "line"), line).toMatch(/greeted them or said who is writing/);
    const body = (who: string) => `Hi {first_name}, ${who} Your {service} quote is open until {valid_until}: {link}`;
    expect(check(body("it's {company}."), "body")).toBeNull();
    expect(check(body("it's Jess with {company}."), "body")).toMatch(/person named Jess/);
    expect(check(body("it's Jess with {company}."), "body", "Write as Jess, our office manager.")).toBeNull();
    expect(check(body("I'm your scheduling coordinator."), "body")).toMatch(/by a role/);
    expect(check(body("I'm a real person."), "body")).toMatch(/claims to be a person/);
    expect(check("[Name], your quote is ready: {link}", "body")).toMatch(/nobody filled in/);
  });

  it("keeps examples fictional", () => {
    for (const spec of [APP, QUOTE]) {
      for (const field of spec.fields) expect(field.sample).not.toMatch(/@|https?:/);
      expect(designProblem({ mode: "instructions", subject: spec.standard.subject, instructions: "Write a short, friendly reminder." }, spec)).toBeNull();
      expect(aiTextProblem(spec.fixtures.line, spec, "line", "")).toBeNull();
      expect(aiTextProblem(spec.fixtures.body, spec, "body", "")).toBeNull();
    }
  });
});
