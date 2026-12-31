/** Each step of an agent's work reads in plain words, named for the action inside a wrapper tool. */
import { describe, expect, it } from "vitest";

import { ASKING_AND_NARRATION, systemPrompt } from "./prompt";
import { actionLabel, facts, innerCall, pastTense, pendingLabels, stepFacts, stepWords } from "./stepWords";

describe("step words", () => {
  it("puts a label in the past once the step ran", () => {
    expect(pastTense("Creating a task")).toBe("Created a task");
    expect(pastTense("Sending the quote")).toBe("Sent the quote");
    expect(pastTense("Checking availability")).toBe("Checked availability");
    expect(pastTense("Stopping the repeating work")).toBe("Stopped the repeating work");
    expect(pastTense("Publishing the booking form")).toBe("Published the booking form");
    expect(pastTense("Looking up records")).toBe("Looked up records");
    expect(pastTense("Setting a follow-up")).toBe("Set a follow-up");
    expect(pastTense("Scheduling a follow-up")).toBe("Scheduled a follow-up");
    expect(pastTense("Finding quiet customers")).toBe("Found quiet customers");
    expect(pastTense("Telling the owner")).toBe("Told the owner");
    expect(pastTense("Working out the price")).toBe("Worked out the price");
    expect(pastTense("Adding a note")).toBe("Added a note");
  });

  it("names the action inside use_app_action, look_up, prepare_draft and use_agent_tool", () => {
    expect(innerCall("use_app_action", { tool: "publish_booking_experience", arguments: '{"experience":"x"}' })).toEqual({ name: "publish_booking_experience", args: { experience: "x" } });
    expect(innerCall("use_agent_tool", { tool: "send_quote", arguments: "" }).name).toBe("send_quote");
    expect(innerCall("send_check_in", { customerId: "c" })).toEqual({ name: "send_check_in", args: { customerId: "c" } });
    expect(actionLabel("publish_booking_experience")).not.toBe("Publish booking experience");
    expect(actionLabel("send_check_in")).toBe("Sending a check-in");
    expect(actionLabel("made_up_tool")).toBe("Made up tool");
  });

  it("reads a done step as its result's summary, a proposal as waiting, and a refusal as why", () => {
    const done = stepWords({ tool: "send_check_in", decision: "executed", why: null, input: '{"customerId":"k57abcdefghijklmnopqrstuvwx1234","body":"Hi Dana"}', output: '{"ok":true,"summary":"Texted Dana.","result":{"messageCount":1}}' });
    expect(done.title).toBe("Sent a check-in");
    expect(done.detail).toBe("Texted Dana.");
    const proposed = stepWords({ tool: "use_app_action", decision: "proposed", why: "A person approves it.", input: '{"tool":"publish_booking_experience","arguments":"{}"}', output: null });
    expect(proposed.title).not.toMatch(/^Published/);
    expect(proposed.detail).toBe("Waiting for your approval");
    const refused = stepWords({ tool: "send_quote", decision: "refused", why: "The Owner switched this off.", input: "{}", output: null });
    expect(refused.title).toBe("Sending the quote");
    expect(refused.detail).toBe("The Owner switched this off.");
  });

  it("shows none of what went in or came back, and says a fault of ours without its details", () => {
    const step = stepWords({ tool: "send_check_in", decision: "invalid", why: "input.customerId is required.", input: '{"customer_id":"x"}', output: null });
    expect(step).toEqual({ title: "Sending a check-in", detail: "That needed another detail, so nothing was done yet." });
    expect(stepWords({ tool: "send_check_in", decision: "error", why: "Uncaught TypeError: x is undefined at handler (../convex/a.ts:3)", input: "{}", output: null }).detail).toBe("That didn't go through, and nothing was changed.");
    expect(stepWords({ tool: "look_up", decision: "refused", why: "Use list_services first.", input: "{}", output: null }).detail).toBe("Use list services first.");
  });

  it("keeps a few readable facts for the activity log, apart from the words", () => {
    expect(facts({ jobId: "k57abcdefghijklmnopqrstuvwx1234", amountCents: 12_500, nested: { a: 1 }, urgent: true })).toEqual([
      { label: "Amount", value: "$125.00" },
      { label: "Urgent", value: "Yes" },
    ]);
    expect(stepFacts({ tool: "send_check_in", decision: "executed", input: '{"body":"Hi Dana"}', output: '{"ok":true,"result":{"messageCount":1}}' })).toEqual({ inputFacts: [{ label: "Message", value: "Hi Dana" }], resultFacts: [{ label: "Message count", value: "1" }] });
  });

  it("lists what a model turn asked for by label", () => {
    expect(pendingLabels('["send_check_in","find_quiet_customers"]')).toEqual(["Sending a check-in", "Finding quiet customers"]);
    expect(pendingLabels(null)).toEqual([]);
  });
});

describe("how agents ask", () => {
  it("tells every agent to call the approval tool instead of handing the step back, and not to claim inability first", () => {
    const prompt = systemPrompt({ agent: "sales", companyName: "Alpha", timezone: "America/Chicago", now: 0, memory: [], goal: "Publish the booking form" });
    expect(prompt).toContain(ASKING_AND_NARRATION);
    expect(ASKING_AND_NARRATION).toMatch(/call the tool that does it/);
    expect(ASKING_AND_NARRATION).toMatch(/Never write that you can't/);
    expect(ASKING_AND_NARRATION).toMatch(/Do not ask the person to do it themselves/);
  });
});
