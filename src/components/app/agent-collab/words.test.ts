import { describe, expect, it } from "vitest";

import { cancelWords, figure, holderWords, metricWords, nextWords, saidWords, statusLook } from "./words";

const you = { kind: "person" as const, agent: null, name: "You", you: true };
const sam = { kind: "person" as const, agent: null, name: "Sam", you: false };
const dispatch = { kind: "agent" as const, agent: "dispatch" as const, name: "Dispatch", you: false };
const nobody = { kind: "nobody" as const, agent: null, name: null, you: false };
const base = { waiting: [], approvals: [], limit: null, off: null, delivery: null, requests: [], origin: "chat" as const, paused: false, follows: null };

describe("what a conversation says about itself", () => {
  it("says it needs you only to the person it waits on", () => {
    expect(statusLook({ status: "needs_you", holder: you })).toEqual({ label: "Needs you", tone: "attention" });
    expect(statusLook({ status: "needs_you", holder: sam }).label).toBe("Waiting for a person");
    expect(holderWords({ status: "needs_you", holder: sam })).toBe("Next: Sam");
  });

  it("never says work is going on when it only waits", () => {
    expect(holderWords({ status: "active", holder: dispatch })).toBe("Dispatch is working on it");
    expect(holderWords({ status: "waiting", holder: dispatch })).toBe("Next: Dispatch");
    expect(statusLook({ status: "waiting", holder: dispatch }).tone).toBe("neutral");
    expect(holderWords({ status: "waiting", holder: nobody })).toBe("Waiting for the customer");
  });

  it("puts what stops it first: a pause, the switch, an approval, a question, an answer nobody took up", () => {
    const row = { status: "needs_you" as const, holder: you };
    const asked = { needs: "Dispatch", mayAnswer: true } as never;
    expect(nextWords({ ...base, ...row, waiting: [asked] })).toBe("Dispatch needs one detail from you to finish.");
    expect(nextWords({ ...base, ...row, waiting: [asked], approvals: [{} as never] })).toContain("decision in Approvals");
    expect(nextWords({ ...base, ...row, waiting: [asked], off: "The Owner has switched off agents working together." })).toContain("Every question is kept");
    expect(nextWords({ ...base, ...row, waiting: [asked], paused: true })).toMatch(/^Paused\./);
    expect(nextWords({ ...base, status: "waiting", holder: dispatch, delivery: { state: "blocked", why: "This agent is paused." } })).toBe("The answer is here and waits to be used: this agent is paused.");
    expect(nextWords({ ...base, status: "blocked", holder: you, requests: [{ why: "Dispatch finished without an answer." } as never] })).toBe("It ended without an answer: Dispatch finished without an answer.");
    expect(nextWords({ ...base, ...row, follows: { words: "Ask the customer whether the bathroom is right now.", href: "/app" } })).toBe("Ask the customer whether the bathroom is right now.");
    expect(nextWords({ ...base, status: "resolved", holder: nobody })).toBe("The agents have nothing left to do here.");
  });

  it("reads a discussion line, a figure and what cancelling does", () => {
    const to = { kind: "agent" as const, agent: "dispatch" as const, name: "Dispatch" };
    const from = { kind: "agent" as const, agent: "sales" as const, name: "Sales" };
    expect(saidWords({ kind: "question", to, from })).toBe("asked Dispatch");
    expect(saidWords({ kind: "clarification", to: { kind: "person", agent: null, name: "You" }, from })).toBe("asked you");
    expect(saidWords({ kind: "clarification", to: from, from: to })).toBe("needs a detail from Sales");
    expect(saidWords({ kind: "check", to: null, from })).toBe("checked the schedule");
    expect(metricWords("fridaysFullyCovered")).toBe("Fridays fully covered");
    expect(figure({ metric: "x", value: 6, outOf: 8, support: "verified" })).toBe("6 of 8");
    expect(cancelWords({ messages: [], requests: [{ state: "working" } as never], approvals: [] })).toEqual({ stops: "1 open question, and any answer still on its way", done: "Nothing. No agent has sent, booked or changed anything here." });
    expect(cancelWords({ messages: [{ actions: ["Offered the visit to Maya"] } as never], requests: [], approvals: [] }).done).toBe("Offered the visit to Maya");
  });
});
