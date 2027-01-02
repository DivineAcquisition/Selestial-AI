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

  // Everyday go-aheads that happen to have a "don't" in them. Each once stopped a whole chat from sending or booking.
  it.each([
    "Don't forget to text Sam about Tuesday",
    "Please don't forget to book Maria for Friday",
    "I don't want to lose her, text her now",
    "We don't have anyone Friday, please assign Maria",
    "Don't wait, call the customer today",
    "No need to wait for me, book it for 3pm",
    "She has not yet confirmed so text her a reminder",
    "Reschedule it, but don't worry about calling them first",
    "Never had a problem with him, send the quote",
    "Don't be late on this one: schedule it for 9am",
    "Send the quote and don't include the discount when you email it",
    "I do not know why it failed, please send it again",
    "Don't hesitate to call her",
    "They don't answer the phone so email them",
    "If they don't reply by Friday, text them again",
    "Avoid mornings when you schedule her",
    "Text her without mentioning the price",
    "Book the visit without the deposit",
    // Part of it only: a time, a person, a price, a way.
    "Don't call her before 9",
    "Don't text customers after 8pm",
    "Don't schedule anyone on Sunday",
    "Don't book mornings",
    "Don't assign Maria to this one",
    "Don't tell her the price",
    "Don't offer a discount",
    "Don't send the quote without the discount",
    "Don't send it without calling first",
    "Don't text her, call her",
    "Don't text her. Call her instead",
    "Don't email him, he prefers texts",
    "Don't book Devon, book Maria",
    "Don't call it a deep clean on the invoice",
    "Send the quote to Dana but don't contact anyone else",
    // About someone, not to anyone.
    "They don't text back much. What should we do?",
    "Why don't you text her?",
    "We don't call customers on weekends, do we?",
    "Never been late, never missed a booking",
    "If she doesn't confirm don't book it",
    "Don't book Maria back to back",
    "Don't let her wait, call her now",
    "Don't cancel it, reschedule it",
    "Email the quote, don't text it",
    "Don't call. Text only.",
    "The customer said don't call before noon",
    "Make sure you don't double book Maria",
    "Don't stop texting her until she answers",
    "I don't think we contacted her yet, please do",
  ])("sets nothing: %s", (text) => expect(restrictionsIn(text)).toEqual([]));

  it.each([
    ["Dont text her", ["no_contact"]],
    ["Don’t call, text or email her", ["no_contact"]],
    ["check who's free friday dont book it", ["no_booking"]],
    ["Check who's free but don't book it", ["no_booking"]],
    ["Hold off on scheduling", ["no_booking"]],
    ["Please hold off on contacting them for now", ["no_contact"]],
    ["I don't want you to text her yet", ["no_contact"]],
    ["I don't think we should book this yet", ["no_booking"]],
    ["Don't go ahead and send it", ["no_contact"]],
    ["Never contact this customer", ["no_contact"]],
    ["Don't book or text anyone", ["no_contact", "no_booking"]],
    ["Don't book anything for Friday yet", ["no_booking"]],
    ["Don't contact the customer until I approve it", ["no_contact"]],
    ["Don't text her, she's at work", ["no_contact"]],
    ["Draft the email but don't send it", ["no_contact"]],
    ["Send me the options and don't contact anyone yet", ["no_contact"]],
    ["Tell Dispatch to check Friday. Don't book it.", ["no_booking"]],
    ["Don't offer the visit to anyone yet", ["no_booking"]],
    ["Don't reach out to them", ["no_contact"]],
    ["She doesn't want to be contacted. They don't want to be called.", ["no_contact"]],
    ["Find a time without booking it", ["no_booking"]],
    ["Don't bother calling them", ["no_contact"]],
    ["Let's not book it yet", ["no_booking"]],
    ["I'd rather you didn't text her", ["no_contact"]],
    ["He asked us not to text him", ["no_contact"]],
    ["Stop texting her", ["no_contact"]],
    ["Don't do anything yet", ["no_contact", "no_booking"]],
    ["Hold off for now", ["no_contact", "no_booking"]],
    ["Never book without asking me", ["no_booking"]],
    ["Don't text anyone tonight", ["no_contact"]],
    ["Don't tell anyone about this", ["no_contact"]],
    ["She asked not to be contacted", ["no_contact"]],
    ["He told us not to be texted again", ["no_contact"]],
    ["Look into Friday dont contact anyone", ["no_contact"]],
  ])("sets it: %s", (text, expected) => expect(restrictionsIn(text)).toEqual(expected));

  it("is lifted by a plain instruction, and by yes to an agent that asked", () => {
    const both = ["no_contact", "no_booking"] as const;
    for (const text of ["OK text Sam now", "Can you text her now?", "Go ahead and email the customer.", "Send the quote"]) expect(restrictionsAfter(text, both), text).toEqual(["no_booking"]);
    for (const text of ["Book Friday at 9", "Great, book Maria for Friday.", "Confirm it.", "Could you schedule it for 9?"]) expect(restrictionsAfter(text, both), text).toEqual(["no_contact"]);
    for (const text of ["Send me the times", "Email looks good", "Is it booked?", "Yes", "Thanks!", "What would you text her?"]) expect(restrictionsAfter(text, both), text).toEqual(both);
    const held = "Thursday at 9 works for everyone. Would you like me to book it?";
    for (const text of ["Yes", "Yes, do it.", "ok go ahead", "Sounds good, please do", "Yes please, thanks!"]) expect(restrictionsAfter(text, both, held), text).toEqual(["no_contact"]);
    expect(restrictionsAfter("Go ahead", both, "You asked me not to text her yet. Tell me when to send it.")).toEqual(["no_booking"]);
    // Yes to something else lifts nothing.
    expect(restrictionsAfter("Yes", both, "No slots have been reserved. Would you like a draft proposal?")).toEqual(both);
    expect(restrictionsAfter("Yes, but don't book it yet", both, held)).toEqual(both);
    expect(restrictionsAfter("Is that a yes?", both, held)).toEqual(both);
  });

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

describe("a very long message", () => {
  // Read inside the transaction that saves the person's message: slow words would lose it.
  it.each([
    ["yeses", "Yes " + "ok, ok sure ".repeat(700) + "text"],
    ["yeses and a no", "Yes, " + "sure ".repeat(2000) + "but no"],
    ["separators", "yes" + " ,.!".repeat(2000) + "x"],
    ["don'ts", "don't ".repeat(1500) + "text"],
    ["four times the don'ts", "don't ".repeat(6000) + "text"],
    ["a list", "Don't call, " + "text, ".repeat(1500) + "or email her"],
    ["fillers", "don't " + "please actually just ".repeat(700) + "send it"],
    ["names", "asked " + "not to be ".repeat(1200)],
    ["one word", "a".repeat(8000)],
    ["spaces", "don't" + " ".repeat(8000) + "text her"],
  ])("is read in a moment: %s", (_, text) => {
    const started = performance.now();
    restrictionsAfter(text, ["no_contact", "no_booking"], "Would you like me to book it?");
    expect(performance.now() - started).toBeLessThan(250);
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
