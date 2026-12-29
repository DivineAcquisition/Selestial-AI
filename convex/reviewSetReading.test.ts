/**
 * The owner's review set: 129 invented conversations between a cleaning company and its customers, in the words real
 * customers use (docs/agents/message-voice.md, "The review set"). It is for evaluation only. No agent is given it, and
 * nothing is trained on it.
 *
 * Every customer line goes through the rules that read a text when no model does, and the lists below are complete: a
 * line that starts to be read as a complaint, a cancellation or a stop, or no longer is, fails here.
 */
import { describe, expect, it } from "vitest";

import texts from "../tests/fixtures/customer-texts.json";
import { classify } from "./inbound";
import { readByRule as readCare } from "./lib/clientCare/read";
import { pricePushback, stillDeciding } from "./lib/messaging/customerWords";
import { asksForPerson, asksIfAutomated, styleProblem, voiceProblem } from "./lib/messaging/smsVoice";
import { readText } from "./lib/retention/continuity";
import { checked, readByRule as readSales, type ReadInput } from "./lib/sales/interpret";

const NOW = Date.UTC(2027, 2, 1, 16);
const requirements = [
  { key: "bedrooms", type: "number" },
  { key: "bathrooms", type: "number" },
  { key: "timing", type: "text" },
].map((row) => ({ ...row, label: row.key, ask: row.key })) as unknown as ReadInput["requirements"];

const customer = [...new Set(texts.flatMap((row) => row.turns.filter(([who]) => who === "client").map(([, text]) => text)))];
const care = (text: string) => readCare(text, NOW, "America/Chicago");
const sales = (text: string, quoteOut = true) => {
  const input: ReadInput = { text, requirements, lastAsked: null, askedRooms: true, quoteOut, now: NOW };
  return checked(readSales(input), input);
};
const which = (test: (text: string) => boolean) => customer.filter(test).sort();
const has = (category: string) => (text: string) => care(text).intents.some((intent) => intent.category === category);

describe("the review set: what the company writes", () => {
  it("passes every rule agents are held to", () => {
    for (const row of texts) {
      let asked = false;
      for (const [who, text] of row.turns) {
        if (who === "client") asked = asksIfAutomated(text);
        else expect(voiceProblem(text, { names: ["Alpha Cleaning"], assistant: "Jess", askedIfAutomated: asked }) ?? styleProblem(text, "sms"), `${row.id}: ${text}`).toBeNull();
      }
    }
  });
});

describe("the review set: what customers write", () => {
  it("stops for every way of asking to stop, and for nothing else", () => {
    expect(which((text) => classify(text) !== "ignored")).toEqual(["STOP", "please stop texting me", "remove my number"]);
    expect(which((text) => sales(text).intent === "opt_out")).toEqual(["please stop texting me", "remove my number"]);
  });

  it("knows who asks about a machine, and who wants a person", () => {
    expect(which(asksIfAutomated)).toEqual(["The team left the guest room untouched. Am I talking to a bot right now?", "am I talking to a bot? I need a real person", "is this a bot lol", "is this automated?"]);
    expect(which(asksForPerson)).toEqual(["a person please", "am I talking to a bot? I need a real person"]);
  });

  it("reads a complaint about the work, a no-show or a broken promise, and never their own slip or another company's", () => {
    expect(which(has("complaint"))).toEqual(
      [
        "your cleaner never came. I was home the whole time",
        "the bathrooms weren't really cleaned. hair still in the tub",
        "I told you where the key was and nobody came??",
        "Hey, I noticed a few things weren't done",
        "I booked a deep clean but the cupboards and oven weren't touched. I thought deep clean was everything",
        "I'm not happy with the cleaning. Sending pictures.",
        "I want someone to come back",
        "I know it's been a week but the move out clean wasn't good and I want a refund",
        "I found a broken vase after your team left and nobody told me",
        "I asked for the guest room to be skipped and they cleaned it anyway",
        "my appointment got moved and nobody told me",
        "mostly good but the microwave was still dirty",
        "The crew left last night and the alarm wasn't set. This is a serious issue.",
        "You guys only did the kitchen and said you'd come back the next day to finish. Nobody came and nobody called.",
        "The realtor found spots we missed and I paid in full because you said you'd come back. It's been 3 days.",
        "I was quoted $X for the first clean and now you're charging $X more because I didn't sign up for biweekly? Nobody told me that.",
        "also the laundry and dishes weren't done",
        "The team left the guest room untouched. Am I talking to a bot right now?",
      ].sort(),
    );
    expect(which((text) => care(text).serious !== null)).toEqual(["I found a broken vase after your team left and nobody told me", "The crew left last night and the alarm wasn't set. This is a serious issue."]);
  });

  it("moves or cancels only what they ask to", () => {
    expect(which(has("reschedule"))).toEqual(["can I just move it instead", "can we push this week's clean to friday?", "emergency came up, can we push to 2 weeks again?", "hey can we move thursday? something came up"]);
    expect(care("can we push this week's clean to friday?").intents[0].ask.when).toMatchObject({ day: "2027-03-05" });
    expect(which(has("cancellation"))).toEqual(
      [
        "I'm so sorry I have to cancel tomorrow's clean, family emergency",
        "Can we skip tonight? Building is closing early for an event.",
        "sorry, need to cancel tomorrow morning's clean",
        "oh gosh I forgot, we'll have family in town. can we skip this one?",
        "can we skip this week? we cleaned over the weekend",
        "so sorry, my baby is sick and I have to cancel tomorrow's clean",
        "need to cancel tomorrow morning. what's your cancellation fee?",
        "leave it this time",
        "I'm so sorry, I need to cancel today's clean, something came up",
        "no, just cancel for now",
        "I have to cancel tomorrow, I'm really tight on money this month. Sorry",
        "Can we skip this month too? And why is there an extra charge for buildup?",
      ].sort(),
    );
    // None of them ends the service: every one is about a visit.
    expect(customer.filter((text) => care(text).intents.some((intent) => intent.ask.cancel === "end_plan"))).toEqual([]);
  });

  it("answers whether and who is coming from the schedule, not as a new job", () => {
    expect(which(has("appointment"))).toEqual(
      ["Hi, just confirming you're still coming tomorrow for the move in clean?", "Hi, I texted yesterday to confirm my clean that got moved and nobody answered. Is someone still coming?", "Who is coming tomorrow? Different people keep showing up and they all seem to have my code", "Will Maria be the one coming next week? She knows how I like the beds made"].sort(),
    );
    expect(has("new_service")("Hi, just confirming you're still coming tomorrow for the move in clean?")).toBe(false);
    expect(care("Will Maria be the one coming next week?").intents[0].ask.question).toBe("who");
  });

  it("reads rooms however they are given, and never as a date", () => {
    const rooms = (text: string) => sales(text).facts.map((fact) => `${fact.key} ${fact.value}`);
    expect(rooms("2/1")).toEqual(["bedrooms 2", "bathrooms 1"]);
    expect(rooms("3 and 2, plus a dog who sheds everywhere")).toEqual(["bedrooms 3", "bathrooms 2"]);
    expect(rooms("ok great. can I get a price for a standard clean 3/2")).toEqual(["bedrooms 3", "bathrooms 2"]);
    expect(rooms("3 bed 2.5 bath, about 1800 sq ft")).toEqual(["bedrooms 3", "bathrooms 2.5"]);
    expect(rooms("can you come 3/12 at 10?")).toEqual([expect.stringContaining("timing")]);
  });

  it("closes a lead on a no, waits when they ask to wait, and does neither while they still want it", () => {
    expect(which((text) => sales(text).intent === "decline")).toEqual(["not this time but thanks", "we found someone cheaper sorry", "we went with someone else, thanks"]);
    expect(which((text) => sales(text).intent === "defer")).toEqual(["honestly not a good time right now, maybe in the spring", "our move got pushed back a month, can you check with us in february?"]);
    expect(sales("our move got pushed back a month, can you check with us in february?").date).toBe("2028-02-03");
    expect(which((text) => sales(text).intent === "complaint")).toEqual(["I found a broken vase after your team left and nobody told me", "I know it's been a week but the move out clean wasn't good and I want a refund", "I was quoted $X for the first clean and now you're charging $X more because I didn't sign up for biweekly? Nobody told me that."]);
    // Before there is a quote, "too expensive" is still a no.
    expect(sales("too expensive", false).intent).toBe("decline");
    expect(sales("too expensive, no thanks").intent).toBe("decline");
  });

  it("leaves out what another company did, and nothing they ask for or report about this one", () => {
    const first = (text: string) => care(text).intents[0];
    expect(first("Please cancel my service, we found another company")).toMatchObject({ category: "cancellation", ask: { cancel: "end_plan" } });
    expect(first("Please cancel my service we're going with a different cleaning company")).toMatchObject({ category: "cancellation", ask: { cancel: "end_plan" } });
    expect(first("Please skip Friday, another company is doing the carpets")).toMatchObject({ category: "cancellation", ask: { cancel: "skip_visit" } });
    expect(first("Can you move Friday to Monday, the other contractor needs the house")).toMatchObject({ category: "reschedule", ask: { when: { weekday: 1 } } });
    for (const text of ["Your cleaner broke my window, the last company never did that", "Your crew damaged my floor and I'm switching to a different company", "Our last company was fine. Your cleaner broke a lamp"]) {
      expect(care(text).serious, text).not.toBeNull();
      expect(sales(text).intent, text).toBe("complaint");
      expect(readText(text).serious, text).toBe(true);
    }
    for (const text of ["The old cleaners were great but yours left the kitchen dirty", "last company never missed the oven, you did, it's dirty"]) expect([has("complaint")(text), readText(text).problem], text).toEqual([true, true]);
    for (const text of ["Our last company broke a lamp, so please be careful", "last company broke a lamp and ghosted me", "Last company kept rescheduling and never showed. How do I know you'll actually come?"]) {
      expect([has("complaint")(text), has("reschedule")(text), care(text).serious, readText(text).serious], text).toEqual([false, false, null, false]);
      expect(sales(text).intent, text).not.toBe("complaint");
    }
  });

  it("isn't fooled by the same words in another sentence", () => {
    const complaint = has("complaint");
    for (const text of ["You forgot the bathroom", "they totally forgot the bathroom", "sorry but you missed the kitchen", "the last cleaner broke my lamp", "everything was not very good", "Sorry I missed your call. The kitchen was skipped."]) expect(complaint(text), text).toBe(true);
    expect(care("I forgot to leave the key out").intents).toEqual([]);
    for (const text of ["I missed the cleaner this morning", "our old cleaner never came, can you do fridays?", "not good this week, can we do next?", "I want you to come back next week", "I told them anyway", "I left the door unlocked for you"]) expect(complaint(text), text).toBe(false);
    expect(classify("can you remove my number from the gate list?")).toBe("ignored");
    expect(has("reschedule")("can you push back on that charge")).toBe(false);
    for (const text of ["a little expensive but ok, let's do it", "I've got to talk to my wife but let's book it", "it's not too expensive"]) expect([pricePushback(text), stillDeciding(text)], text).toEqual([false, false]);
    expect(care("can you come on the 28th instead?").intents[0].ask.when).toMatchObject({ day: "2027-03-28" });
    expect(care("we're on the 4th floor").answer?.day).toBeUndefined();
  });
});
