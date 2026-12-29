/**
 * What a customer writes once a quote is out or accepted always gets an answer or reaches a person, the reminders carry on
 * after Sales has answered, and a detail the office corrects changes the price the customer holds.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, HOUR } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT, quoteLink } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import { isAcknowledgement } from "./lib/sales/decide";

const DAY = 24 * HOUR;
const MONDAY = Date.UTC(2027, 2, 1, 17);
type Address = { line1: string; city: string; region: string; postalCode: string };

describe("a customer with a quote", () => {
  let undo: () => void;
  beforeEach(() => { undo = agentTestEnv(); vi.setSystemTime(MONDAY); });
  afterEach(() => undo());

  async function quoted(options: { asksFirst?: boolean } = {}) {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-1");
    await flush(s.t);
    if (options.asksFirst) await s.reviewed();
    const [{ _id: opportunityId }] = await s.opportunities();
    const token = quoteLink(PROSPECT.phone);
    let n = 1;
    return {
      ...s, opportunityId, token,
      says: async (words: string) => { await s.text(PROSPECT.phone, words, `evt-${(n += 1)}`); await flush(s.t); },
      accepts: async (extra: { startsAt?: number; address?: Address; access?: string } = {}) => {
        const view = (await s.t.query(api.quotePage.view, { token }))!;
        const answer = await s.t.mutation(api.quotePage.accept, { token, hash: view.quote.hash!, name: "Maria Lopez", ...extra });
        await flush(s.t);
        return answer;
      },
      days: async (count: number) => { for (let i = 0; i < count; i += 1) { vi.setSystemTime(Date.now() + DAY); await s.t.mutation(internal.salesAgent.sweep, {}); await flush(s.t); } },
      lead: async () => (await s.opportunities())[0],
      waiting: async () => (await s.followUps()).filter((row) => row.status === "scheduled"),
      escalations: async () => (await s.actions()).filter((row) => row.kind === "escalation" && row.status === "awaiting_approval"),
    };
  }

  it("asks after accepting: a person is asked to answer, and the message isn't dropped", async () => {
    const c = await quoted();
    await c.accepts();
    expect(await c.lead()).toMatchObject({ milestone: "booking_requested", nextBy: "customer" });
    await c.says("Do you bring your own supplies?");
    expect(await c.lead()).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("wrote about their booking") });
    expect((await c.escalations())[0].evidence).toEqual([expect.objectContaining({ detail: "Do you bring your own supplies?" })]);
  }, 30_000);

  it("asks to wait after accepting: a person is told, and nothing is booked meanwhile", async () => {
    const c = await quoted();
    await c.accepts();
    await c.says("Not right now, maybe later");
    expect(await c.lead()).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("asks to wait") });
    expect((await c.lead()).bookingId).toBeUndefined();
  }, 30_000);

  it("says thanks after accepting: nobody is bothered, and the reminder about the details stays planned", async () => {
    const c = await quoted();
    await c.accepts();
    await c.says("Thanks!");
    expect(await c.lead()).toMatchObject({ nextBy: "customer" });
    expect(await c.escalations()).toEqual([]);
    expect(await c.waiting()).toHaveLength(1);
  }, 30_000);

  it.each([
    "I haven't found someone yet, still interested",
    "Not interested in the deep clean, just the standard one",
    "Never mind the garage, just do the house",
    "Is that too much?",
    "Yes but can you do it for $100",
  ])("never closes the lead, and asks a person to answer, for \"%s\"", async (words) => {
    const c = await quoted();
    await c.says(words);
    expect((await c.lead()).stage).not.toBe("lost");
    expect((await c.lead()).nextBy).toBe("owner");
    expect(await c.escalations()).toHaveLength(1);
  }, 30_000);

  it("reads \"that's not too expensive, let's book it\" as a yes", async () => {
    const c = await quoted();
    await c.says("That's not too expensive, let's book it");
    expect((await c.lead()).stage).not.toBe("lost");
    expect((await c.lead()).nextBy).toBe("customer");
  }, 30_000);

  it.each(["Don't text me, call me instead", "Please don't message me after 9pm", "I don't text much, can you email me?"])("stops writing but keeps the lead open for a person, for \"%s\"", async (words) => {
    const c = await quoted();
    const before = c.textsTo(PROSPECT.phone).length;
    await c.says(words);
    expect((await c.lead()).stage).not.toBe("lost");
    expect((await c.lead()).nextBy).toBe("owner");
    expect((await c.lead()).nextAction).toContain("asked to be reached another way");
    await c.days(12);
    expect(c.textsTo(PROSPECT.phone)).toHaveLength(before);
  }, 60_000);

  it.each(["No thanks", "Too expensive for us, no thanks", "Not interested, but thanks", "We went with another company", "Stop texting me", "Take me off your list please"])("still closes the lead for \"%s\"", async (words) => {
    const c = await quoted();
    await c.says(words);
    expect((await c.lead()).stage).toBe("lost");
  }, 30_000);

  it("asks once what is behind \"too expensive\", offers no discount, and gives the answer to a person", async () => {
    const c = await quoted();
    const before = c.textsTo(PROSPECT.phone).length;
    await c.says("Too expensive for us");
    expect(c.textsTo(PROSPECT.phone).slice(before)).toEqual(["Totally fair, thanks for telling me. Is it more than you planned to spend, or are you comparing a couple of quotes?"]);
    expect((await c.lead()).stage).not.toBe("lost");
    // Nobody is asked twice, whatever they say next.
    await c.says("budget mostly, it's too expensive");
    expect(c.textsTo(PROSPECT.phone)).toHaveLength(before + 1);
    expect(await c.lead()).toMatchObject({ nextBy: "owner" });
    expect((await c.escalations())[0].evidence).toEqual([expect.objectContaining({ detail: "budget mostly, it's too expensive" })]);
  }, 30_000);

  it("is given room while still deciding, and the reminders still go", async () => {
    const c = await quoted();
    const before = c.textsTo(PROSPECT.phone).length;
    await c.says("give me till the weekend, need to talk to my wife");
    expect(c.textsTo(PROSPECT.phone).slice(before)).toEqual(["No rush at all. Is there anything I can clear up, like what's included or the timing?"]);
    expect(await c.waiting()).toMatchObject([{ purpose: "quote" }]);
    expect(await c.escalations()).toEqual([]);
  }, 30_000);

  it("says yes by text and gets busy: after being pointed to the page, the reminders still go", async () => {
    const c = await quoted();
    const before = c.textsTo(PROSPECT.phone).length;
    await c.says("Yes, sounds good");
    expect(c.textsTo(PROSPECT.phone).at(-1)).toContain("accept it here so the price and the work are on record");
    expect(await c.waiting()).toMatchObject([{ purpose: "quote" }]);
    await c.days(13);
    // The pointer to the page, then all three reminders; then it is a person's.
    expect(c.textsTo(PROSPECT.phone).length).toBe(before + 4);
    expect(await c.lead()).toMatchObject({ nextBy: "owner" });
  }, 30_000);

  it("is told the booking steps once a person approves them, and is reminded like anyone else", async () => {
    const c = await quoted({ asksFirst: true });
    await c.accepts();
    const [approval] = await c.t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending"));
    await c.as.mutation(api.approvals.decide, { companyId: c.companyId, approvalId: approval._id, decision: "approved" });
    await flush(c.t);
    expect(await c.waiting()).toMatchObject([{ purpose: "missing_info" }]);
  }, 30_000);

  it("gets a new quote when the office corrects the home, and the old price can't be accepted", async () => {
    const c = await quoted();
    const old = (await c.t.query(api.quotePage.view, { token: c.token }))!;
    await c.as.mutation(api.salesInquiries.setDetails, { companyId: c.companyId, opportunityId: c.opportunityId, facts: [{ key: "bedrooms", value: 4 }] });
    await flush(c.t);
    // $120 + 3 more bedrooms at $20 + 1 more bathroom at $25.
    expect(c.textsTo(PROSPECT.phone).at(-1)).toContain("$205.00");
    expect(await c.t.mutation(api.quotePage.accept, { token: c.token, hash: old.quote.hash!, name: "Maria Lopez" })).toMatchObject({ status: "withdrawn" });
    // Handing the lead over and back with nothing corrected sends no third quote.
    const sent = c.textsTo(PROSPECT.phone).length;
    await c.as.mutation(api.salesInquiries.takeOver, { companyId: c.companyId, opportunityId: c.opportunityId });
    await c.as.mutation(api.salesInquiries.handBack, { companyId: c.companyId, opportunityId: c.opportunityId });
    await flush(c.t);
    expect(c.textsTo(PROSPECT.phone)).toHaveLength(sent);
  }, 30_000);

  it("asked for later and stays quiet after the one check-in: the lead goes to a person", async () => {
    const c = await quoted();
    await c.says("Not right now, maybe later");
    const sent = c.textsTo(PROSPECT.phone).length;
    await c.days(33);
    expect(c.textsTo(PROSPECT.phone)).toHaveLength(sent + 1);
    expect(await c.waiting()).toEqual([]);
    expect(await c.lead()).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("has not answered after 1 reminder") });
  }, 30_000);

  it("tells a thanks from a message", () => {
    for (const words of ["Thanks", "ok!", "Thank you so much", "Great, thanks", "yes", "Sounds good."]) expect(isAcknowledgement(words), words).toBe(true);
    for (const words of ["ok but can you do Friday", "Thanks, the gate code changed", "4", "", "yes and I have a dog"]) expect(isAcknowledgement(words), words).toBe(false);
  });
});
