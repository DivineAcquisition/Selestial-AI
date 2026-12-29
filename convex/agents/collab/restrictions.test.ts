import { describe, expect, it } from "vitest";

import { ceilingReason, liftedBy, restrictionsAfter, restrictionsIn } from "./restrictions";

describe("what a person's words forbid", () => {
  it.each([
    ["Can we take a three-hour clean every Friday at 9 AM? Don’t contact the customer or book anything yet.", ["no_contact", "no_booking"]],
    ["Don't text her yet.", ["no_contact"]],
    ["Check Friday, but do not schedule it.", ["no_booking"]],
    ["Look into it without emailing the client.", ["no_contact"]],
    ["Hold off on booking until I say so", ["no_booking"]],
    ["Text the customer that Friday works.", []],
    ["Don't text Sam, email her instead.", []],
    ["Don't worry about the price, but text her the times.", []],
    ["Is she booked for Friday?", []],
    ["What did we send the customer?", []],
  ])("%s", (text, expected) => expect(restrictionsIn(text)).toEqual(expected));

  it("keeps a limit until the person's own instruction lifts it", () => {
    const both = ["no_contact", "no_booking"] as const;
    expect(restrictionsAfter("Two cleaners. Keep the same lead if possible.", both)).toEqual(both);
    expect(restrictionsAfter("Should we book it?", both)).toEqual(both);
    expect(restrictionsAfter("Great, draft a proposal.", both)).toEqual(both);
    expect(restrictionsAfter("OK, book it.", both)).toEqual(["no_contact"]);
    expect(restrictionsAfter("Go ahead and send them the proposal.", both)).toEqual(["no_booking"]);
    expect(liftedBy("Don't book it yet, still thinking.", both)).toEqual([]);
  });
});

describe("the ceiling", () => {
  const both = { restrictions: ["no_contact", "no_booking"] as const };
  it("lets a consultation read and reply, and nothing else", () => {
    const consult = { readOnly: true };
    expect(ceilingReason(consult, { name: "look_up", risk: "read" })).toBeNull();
    expect(ceilingReason(consult, { name: "reply_to_agent", risk: "internal_write" })).toBeNull();
    for (const name of ["remember", "notify_owner", "follow_up_later", "repeat_work", "use_app_action", "prepare_draft", "open_coverage_request"]) expect(ceilingReason(consult, { name, risk: "internal_write" }), name).toMatch(/nothing else/);
    expect(ceilingReason(consult, { name: "offer_visit", risk: "external_send" })).toMatch(/nothing else/);
  });
  it("holds a person's limits on sends, offers and app actions, and leaves drafts open", () => {
    expect(ceilingReason(both, { name: "send_message", risk: "external_send" })).toMatch(/not to contact/);
    expect(ceilingReason({ restrictions: ["no_booking"] }, { name: "offer_visit", risk: "external_send" })).toMatch(/not to book/);
    expect(ceilingReason(both, { name: "open_coverage_request", risk: "internal_write" })).toMatch(/not to book/);
    expect(ceilingReason(both, { name: "use_app_action", risk: "internal_write" }, { name: "send_customer_message", draft: false })).toBeTruthy();
    expect(ceilingReason(both, { name: "use_app_action", risk: "internal_write" }, { name: "save_draft", draft: true })).toBeNull();
    expect(ceilingReason(both, { name: "use_app_action", risk: "internal_write" }, { name: "create_task", draft: false })).toBeNull();
    expect(ceilingReason(both, { name: "prepare_quote", risk: "internal_write" })).toBeNull();
    expect(ceilingReason({}, { name: "send_message", risk: "external_send" })).toBeNull();
  });
});
