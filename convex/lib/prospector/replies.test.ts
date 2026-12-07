import { afterEach, describe, expect, it, vi } from "vitest";

import { bounceKind, qualifiersIn, readReply, referredAddress, replyAddressFor, theirWords } from "./replies";

const JORDAN = "Jordan Reyes <jordan.reyes@maple-offices.example>";
const read = (text: string, extra: { subject?: string; from?: string; automatic?: boolean } = {}) => readReply({ text, subject: extra.subject ?? "Re: Cleaning for Maple Offices", from: extra.from ?? JORDAN, automatic: extra.automatic ?? false });

describe("reading a prospect's reply", () => {
  it.each([
    ["Yes, interested. What would this look like for us?", "more_info"],
    ["Sounds interesting, happy to chat.", "interested"],
    ["Could you send over a quote?", "pricing"],
    ["What do you charge per visit?", "pricing"],
    ["Can someone come by and take a look at the space next week?", "walkthrough"],
    ["Happy to set up a walkthrough.", "walkthrough"],
    ["Tell me more about what you offer.", "more_info"],
    ["Are you insured and bonded?", "more_info"],
    ["Not interested, thanks.", "not_interested"],
    ["We already have a cleaning company we're happy with.", "not_interested"],
    ["Yes, we already have a janitorial service.", "not_interested"],
    ["Not right now. Our contract runs through next June.", "not_now"],
    ["Maybe later, reach out in a few months.", "not_now"],
    ["You should talk to Pat Lee, she handles our facilities: pat.lee@maple-offices.example", "referral"],
    ["I'm not the right person. Please contact our building manager.", "referral"],
    ["Please unsubscribe me.", "unsubscribe"],
    ["Remove me from your list", "unsubscribe"],
    ["Please stop emailing us.", "unsubscribe"],
    ["Who is this?", "needs_review"],
    ["Not interested in weekly service, but what would a one-time deep clean cost?", "needs_review"],
    ["Ok", "needs_review"],
  ])("%s → %s", (text, category) => {
    expect(read(text).category).toBe(category);
  });

  it("reads an answer to Prospector's own questions as the conversation going on, and only then", () => {
    const told = "About 12,000 sq ft, cleaned nightly. Our contract ends in March.";
    expect(readReply({ text: told, subject: "Re: Cleaning for Maple Offices", from: JORDAN, automatic: false, asked: true }).category).toBe("interested");
    // Unasked, a contract running until March is them saying "not yet".
    expect(read(told).category).toBe("not_now");
    expect(read("About 12,000 sq ft, cleaned nightly.").category).toBe("needs_review");
    expect(readReply({ text: "Who is this?", subject: "Re: Cleaning", from: JORDAN, automatic: false, asked: true }).category).toBe("needs_review");
    expect(readReply({ text: "Not right now, maybe later.", subject: "Re: Cleaning", from: JORDAN, automatic: false, asked: true }).category).toBe("not_now");
  });

  it("knows a mail program or a mail server from the person", () => {
    expect(read("I am out of the office until Monday with limited access to email.", { subject: "Automatic reply: Cleaning for Maple Offices", automatic: true }).category).toBe("out_of_office");
    expect(read("Thank you for contacting Maple Offices. We have received your message and will respond within 2 business days.", { automatic: true }).category).toBe("automated");
    expect(read("Delivery to the following recipient failed permanently: jordan.reyes@maple-offices.example", { from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)" }).category).toBe("delivery_failure");
  });

  it("asks for a person at once when they ask to talk, and says what can be answered from records", () => {
    expect(read("Interested. Call me at 512-555-0142.")).toMatchObject({ category: "interested", wantsPerson: true });
    expect(read("Do you offer office cleaning? What services do you provide?")).toMatchObject({ category: "more_info", answerable: "services" });
    expect(read("Are you licensed?")).toMatchObject({ category: "more_info", answerable: "credentials" });
  });

  it("never reads Prospector's own footer as the person opting out", () => {
    const quoted = 'Sounds good, let\'s talk.\n—\nThis is a business offer from Juniper, 100 Main St. If you\'d rather not hear from us, reply "unsubscribe" and we won\'t write again.';
    expect(theirWords(quoted)).toBe("Sounds good, let's talk.\n—");
    expect(read(quoted).category).toBe("interested");
  });

  it("finds what Sales needs, with the words it came from", () => {
    const found = qualifiersIn("We're about 12,000 sq ft over two floors and want it cleaned nightly. Our current contract ends in March. I manage the building, so it's my call.");
    expect(found.map((row) => row.qualifier).sort()).toEqual(["role", "size", "timing"]);
    expect(found.find((row) => row.qualifier === "size")!.words).toContain("12,000 sq ft");
    expect(qualifiersIn("Sounds good.")).toEqual([]);
    expect(qualifiersIn("We'd need it three times a week.").map((row) => row.qualifier)).toEqual(["size"]);
  });

  it("finds a referred address that isn't the sender's", () => {
    expect(referredAddress("Talk to pat.lee@maple-offices.example instead.", ["jordan.reyes@maple-offices.example"])).toBe("pat.lee@maple-offices.example");
    expect(referredAddress("Write to me at jordan.reyes@maple-offices.example", ["jordan.reyes@maple-offices.example"])).toBeNull();
  });

  it("tells a bounce that will never deliver from a delay", () => {
    expect(bounceKind("550 5.1.1 The email account that you tried to reach does not exist.", "Delivery Status Notification (Failure)")).toBe("permanent");
    expect(bounceKind("Delivery to the following recipient has been delayed. Gmail will retry for 46 more hours.", "Delivery Status Notification (Delay)")).toBe("temporary");
  });
});

describe("the reply address", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("exists only on a deployment with a receiving domain, and only for a real key", () => {
    expect(replyAddressFor("0123456789abcdef0123456789abcdef")).toBeNull();
    vi.stubEnv("SALES_REPLY_DOMAIN", "reply.selestial.test");
    expect(replyAddressFor("0123456789abcdef0123456789abcdef")).toBe("p-0123456789abcdef0123456789abcdef@reply.selestial.test");
    expect(replyAddressFor("not-a-key")).toBeNull();
  });
});
