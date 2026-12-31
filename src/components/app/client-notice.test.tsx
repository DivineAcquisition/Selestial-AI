/** What the screens say about a client's message: the exact words first, and never more afterwards than is known. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ClientNoticeChoice, CrewTold, noticeOutcome, type ClientNoticePreview } from "./client-notice";
import { crewTold } from "./screens/dispatch/live/told";
import { nameMismatch, NameWarning, overlapWords, rowState } from "./settings/company-notices";
import { smsWords } from "./settings/notice-drawer";

const ready: ClientNoticePreview = { ready: true, words: "A text to Maya Ellison: “Hi Maya…”", channel: "sms", message: { subject: null, body: "Hi Maya, Cedar Lane Cleaning here." } };
const show = (preview: ClientNoticePreview | undefined, value: "notify" | "told" | "none" = "notify") => renderToStaticMarkup(<ClientNoticeChoice preview={preview} value={value} onChange={() => undefined} />);

describe("telling a client about a change", () => {
  it("shows the exact message and starts at telling them", () => {
    const html = show(ready);
    expect(html).toContain("Hi Maya, Cedar Lane Cleaning here.");
    expect(html).toContain("A text to Maya Ellison.");
    for (const words of ["Tell the client", "I already told them", "Don&#x27;t tell them from here"]) expect(html).toContain(words);
    // Not sending it hides the words that wouldn't be sent.
    expect(show(ready, "none")).not.toContain("Hi Maya, Cedar Lane Cleaning here.");
  });

  it("offers a person instead when it can't go, and nothing at all when nothing changes for them", () => {
    const html = show({ ready: false, words: "Not possible: Maya Ellison has no phone number or email on file.", channel: null, message: null });
    expect(html).toContain("Have someone tell them");
    expect(html).toContain("They can&#x27;t be messaged: Maya Ellison has no phone number or email on file. A person gets a to-do to reach them.");
    const nothing = show({ ready: false, words: "The start time stays the same, so there is nothing to tell the client.", channel: null, message: null, nothing: true });
    expect(nothing).not.toContain("radio");
  });

  it("never calls a queued, held or refused message delivered", () => {
    expect(noticeOutcome({ status: "queued", words: "A message to Maya is on its way. The visit shows when it arrives." })).toBe("A message to Maya is on its way. The visit shows when it arrives.");
    expect(noticeOutcome({ status: "held", words: "It can go at 8:00 AM." })).toBe("The change is saved. The client's message is waiting: It can go at 8:00 AM.");
    expect(noticeOutcome({ status: "not_sent", words: "This number replied STOP." })).toContain("the client was not told");
    expect(noticeOutcome(null)).toBeNull();
  });

  it("names each cleaner a change takes off, with the dates", () => {
    const html = renderToStaticMarkup(<CrewTold crew={[{ cleanerId: "a", name: "Alex", accepted: 2, offered: 0, dates: "Tue, Mar 9 and Tue, Mar 16 at 1:00 PM" }, { cleanerId: "b", name: "Bo", accepted: 0, offered: 1, dates: "Tue, Mar 9 at 1:00 PM" }]} />);
    expect(html.replace(/<[^>]+>/g, "")).toBe("CrewAlex gets one text saying not to travel: Tue, Mar 9 and Tue, Mar 16 at 1:00 PM.Bo gets one text saying the offer is no longer open: Tue, Mar 9 at 1:00 PM.");
    expect(renderToStaticMarkup(<CrewTold crew={[]} />)).toBe("");
  });
});

describe("the words around the company's notices", () => {
  it("a notice that could go doesn't read as going while the rest is off, previewing or paused", () => {
    const row = { state: "ready", audience: "customer" } as const;
    expect(rowState(row, { inForce: "off", paused: null }).label).toBe("Ready, not running");
    expect(rowState(row, { inForce: "preview", paused: null }).label).toBe("Previewing");
    expect(rowState(row, { inForce: "on", paused: { at: 1, by: "Robin", reason: null } }).label).toBe("Paused");
    expect(rowState(row, { inForce: "on", paused: null }).label).toBe("On");
    expect(rowState({ ...row, state: "blocked" }, { inForce: "on", paused: null }).label).toBe("Can't send");
  });

  it("says when a customer could meet two names for one business, and how to put either right", () => {
    const own = { name: "Cedar Lane Cleaning", source: "booking_profile", from: null } as const;
    const text = (identity: Parameters<typeof NameWarning>[0]["identity"]) => renderToStaticMarkup(<NameWarning identity={identity} />).replace(/<\/(?:p|li)>/g, "\n").replace(/<[^>]+>/g, "");
    expect(text({ ...own, registeredName: null, textingName: null })).toBe("");
    const both = text({ ...own, registeredName: "Cedar Lane Holdings", textingName: "Cedar Lane Holdings" });
    expect(both).toContain("Your texts are registered under another name");
    expect(both).toContain("The phone carriers have “Cedar Lane Holdings” on file. Replies your agents write use that name too. These notices say “Cedar Lane Cleaning”");
    expect(both).toContain("If “Cedar Lane Cleaning” is right, ask Selestial to correct the registration.\nThen change the sender name your agents use.\nIf “Cedar Lane Holdings” is right, change your public business name.");
    expect(both).toContain("You can turn notices on either way.");
    // Put right in Settings only: the carriers still have the old one.
    const filed = nameMismatch({ ...own, registeredName: "Cedar Lane Holdings", textingName: null })!;
    expect(filed.words).not.toContain("agents");
    expect(filed.fixes.map((fix) => fix.href)).toEqual(["/app/help", "/app/agents/sales/booking-forms?panel=rules"]);
    // Registered elsewhere, so what the carriers have isn't known here and isn't claimed.
    const agents = nameMismatch({ ...own, registeredName: null, textingName: "CLC" })!;
    expect(agents.title).toBe("Your agents sign their texts with another name");
    expect(`${agents.title} ${agents.words}`).not.toMatch(/carrier|registered/);
    expect(agents.fixes[0]).toMatchObject({ when: "If “Cedar Lane Cleaning” is right,", href: "/app/settings/messaging#messaging" });
  });

  it("says who already does it, and what a text costs", () => {
    expect(overlapWords([{ name: "Our reminders" }])).toBe("Your workflow “Our reminders” already messages clients about visits. A visit in it is left to it, so nobody is reminded twice.");
    expect(overlapWords([{ name: "A" }, { name: "B" }])).toContain("Your workflows “A” and “B” already message clients");
    expect(smsWords({ segments: 2, encoding: "gsm7", characters: 203, cost: 500 })).toBe("About 203 characters with a private link: 2 text segments, $0.05 each time.");
  });

  it("counts a crew by what is known to have arrived", () => {
    const member = (state: "delivered" | "sent" | "failed" | null) => ({ assignmentId: "a" as never, name: "Alex", what: state && "Job reminder", state, why: null, at: 1 });
    expect(crewTold([member("delivered"), member("failed")])).toBe("1 of 2 are known to have their latest message");
    expect(crewTold([member("delivered"), member("sent")])).toBe("1 of 2 are known to have their latest message");
    expect(crewTold([member("delivered"), member("delivered")])).toBe("All 2 have their latest message");
    expect(crewTold([member("delivered")])).toBeNull();
  });
});
