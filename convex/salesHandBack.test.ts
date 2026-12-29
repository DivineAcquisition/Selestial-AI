/**
 * A person takes a lead and hands it back. The reminders that stopped meanwhile carry on where they were, a reminder that
 * already went is not sent again, and when the last has gone a person is told. Before, a lead handed back was never
 * reminded again, and its page could say a reminder was planned.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, HOUR } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";

const DAY = 24 * HOUR;
/** A Monday at 11 AM in Chicago, clear of quiet hours whenever a reminder comes due. */
const MONDAY = Date.UTC(2027, 2, 1, 17);

describe("a lead a person took and handed back", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    vi.setSystemTime(MONDAY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    undo();
  });

  async function lead(words: string) {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, words, "evt-1");
    await flush(s.t);
    const [{ _id: opportunityId }] = await s.opportunities();
    const turn = async () => {
      await s.as.mutation(api.salesInquiries.takeOver, { companyId: s.companyId, opportunityId });
      vi.setSystemTime(Date.now() + 10 * 60_000);
      await s.as.mutation(api.salesInquiries.handBack, { companyId: s.companyId, opportunityId });
      await flush(s.t);
    };
    const days = async (count: number) => {
      for (let i = 0; i < count; i += 1) {
        vi.setSystemTime(Date.now() + DAY);
        await s.t.mutation(internal.salesAgent.sweep, {});
        await flush(s.t);
      }
    };
    const reminders = async () => (await s.followUps()).filter((row) => row.status === "sent").map((row) => row.attempt);
    const waiting = async () => (await s.followUps()).filter((row) => row.status === "scheduled").length;
    return { s, turn, days, reminders, waiting, next: async () => (await s.opportunities())[0] };
  }

  it("still gets the reminders about its quote, and then goes to a person", async () => {
    const { turn, days, reminders, waiting, next } = await lead(`House cleaning please, 3 bed 2 bath, ${AREA}`);
    expect((await next()).milestone).toBe("quote_sent");
    await turn();
    expect(await waiting()).toBe(1);
    expect(await next()).toMatchObject({ nextBy: "customer" });
    await days(2);
    expect(await reminders()).toEqual([1]);
    // Taken and handed back again after the first reminder: the second follows, not the first again.
    await turn();
    expect(await waiting()).toBe(1);
    await days(11);
    expect(await reminders()).toEqual([1, 2, 3]);
    expect(await next()).toMatchObject({ nextBy: "owner" });
    // Nothing is left to send: handing it back once more says so instead of going quiet.
    await turn();
    expect(await waiting()).toBe(0);
    expect(await next()).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("every reminder has gone") });
  }, 30_000);

  it("still gets the reminder about missing details its page says is planned", async () => {
    const { turn, days, reminders, waiting, next } = await lead("Hi, how much for a house cleaning in 78701?");
    await turn();
    expect((await next()).nextAction).toContain("a reminder is planned");
    expect(await waiting()).toBe(1);
    await days(8);
    expect(await reminders()).toEqual([1, 2]);
  }, 30_000);

  // Found by salesLeadsFuzz seed 2036: "ask Sales to work on it" left the customer's yes unread and said it was waiting for them.
  it("reads the customer's unanswered words when a person asks Sales to work on it", async () => {
    const s = await agentSetup({});
    await s.reviewed();
    const pending = async () => (await s.t.run((ctx) => ctx.db.query("approvals").collect())).filter((a) => a.status === "pending");
    const decide = async (decision: "approved" | "skipped") => { const [first] = await pending(); await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: first!._id, decision }); await flush(s.t); };
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-1");
    await flush(s.t);
    await decide("approved");
    vi.setSystemTime(Date.now() + HOUR);
    await s.text(PROSPECT.phone, "Yes, sounds good", "evt-2");
    await flush(s.t);
    await decide("skipped");
    const [{ _id: opportunityId }] = await s.opportunities();
    await s.as.mutation(api.salesInquiries.work, { companyId: s.companyId, opportunityId });
    await flush(s.t);
    expect(await pending()).toHaveLength(1);
    expect((await s.actions()).at(-1)).toMatchObject({ status: "awaiting_approval", summary: expect.stringContaining("to the quote page to accept") });
  }, 30_000);
});
