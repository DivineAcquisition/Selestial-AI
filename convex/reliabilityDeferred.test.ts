/**
 * A customer who asks for more time. Sales checks back once, on that date, whatever happens in between; when they write
 * sooner they are answered like anybody else; and nobody is left waiting on a date that has gone.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AREA, HOUR } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";

const DAY = 24 * HOUR;
/** A Monday at 11 AM in Chicago. */
const MONDAY = Date.UTC(2027, 2, 1, 17);
const ALL = `House cleaning please, 3 bed 2 bath, ${AREA}`;
const PRICE_ONLY = `Hi, how much for a house cleaning in ${AREA}?`;

describe("a customer who asked for more time", () => {
  let undo: () => void;
  beforeEach(() => { undo = agentTestEnv(); vi.setSystemTime(MONDAY); });
  afterEach(() => { vi.unstubAllEnvs(); undo(); });

  /** A lead that wrote `first`, was answered, and an hour later asked for time. */
  async function lead(first: string, wait = "next month maybe") {
    const s = await agentSetup({ autonomous: true, cleaners: 2 });
    let event = 0;
    const say = async (words: string) => { vi.setSystemTime(Date.now() + HOUR); const at = Date.now(); await s.text(PROSPECT.phone, words, `evt-${(event += 1)}`); await flush(s.t); return at; };
    await say(first);
    const [{ _id: opportunityId }] = await s.opportunities();
    const id = { companyId: s.companyId, opportunityId };
    const asked = await say(wait);
    const row = async () => (await s.t.run((ctx) => ctx.db.get(opportunityId)))!;
    const days = async (count: number) => {
      for (let i = 0; i < count; i += 1) {
        vi.setSystemTime(Date.now() + DAY);
        await s.t.mutation(internal.salesAgent.sweep, {});
        await flush(s.t);
      }
    };
    const planned = async () => (await s.followUps()).filter((f) => f.status === "scheduled");
    const texts = () => s.textsTo(PROSPECT.phone);
    const checkedBack = () => texts().filter((body) => /asked us to check back/.test(body)).length;
    expect(await row()).toMatchObject({ milestone: "deferred", nextBy: "sales" });
    expect(await planned()).toHaveLength(1);
    return { s, id, say, asked, row, days, planned, texts, checkedBack };
  }

  it.each([["Thanks"], ["ok"], ["Great, thank you!"]])("is still checked on once, on the date, after a \"%s\"", async (thanks) => {
    const { say, asked, row, days, planned, texts, checkedBack } = await lead(ALL);
    const before = texts().length;
    await say(thanks);
    expect(texts()).toHaveLength(before);
    expect(await planned()).toMatchObject([{ purpose: "deferred", dueAt: asked + 30 * DAY }]);
    expect(await row()).toMatchObject({ milestone: "deferred", nextBy: "sales", nextActionAt: asked + 30 * DAY });
    await days(29);
    expect(checkedBack()).toBe(0);
    await days(6);
    expect(checkedBack()).toBe(1);
    await days(30);
    expect(checkedBack()).toBe(1);
    expect(await row()).toMatchObject({ nextBy: "owner" });
  }, 60_000);

  // Before the repair each of these got no answer, and nobody at the company was told they had written.
  it("is sent to their quote again when they are ready sooner", async () => {
    const { say, row, texts } = await lead(ALL);
    const before = texts().length;
    await say("ok, let's go ahead");
    expect(texts().slice(before)).toEqual([expect.stringContaining("/c/quote/")]);
    expect(await row()).toMatchObject({ milestone: "quote_sent", nextBy: "customer" });
    expect((await row()).deferredUntil).toBeUndefined();
  }, 60_000);

  it("gets the price once they send what it needs", async () => {
    const { say, row, texts } = await lead(PRICE_ONLY);
    const before = texts().length;
    await say("3 bedrooms and 2 bathrooms");
    expect(texts().slice(before)).toEqual([expect.stringContaining("$185")]);
    expect(await row()).toMatchObject({ milestone: "quote_sent", nextBy: "customer" });
  }, 60_000);

  it("is answered when they ask the price again", async () => {
    const { say, row, texts } = await lead(PRICE_ONLY);
    const before = texts().length;
    await say("How much is it?");
    expect(texts()).toHaveLength(before + 1);
    expect((await row()).milestone).not.toBe("deferred");
  }, 60_000);

  it.each([["ok, I'm ready to go ahead now", PRICE_ONLY], ["My sister might want it too, talk to you then", ALL]])("is given to a person when Sales has no answer for \"%s\"", async (words, first) => {
    const { s, say, row, texts } = await lead(first);
    const before = texts().length;
    await say(words);
    const answered = texts().length > before;
    if (!answered) {
      expect(await row()).toMatchObject({ nextBy: "owner" });
      expect((await s.actions()).filter((a) => a.kind === "escalation").at(-1)?.evidence).toEqual([expect.objectContaining({ detail: words })]);
    }
    if (first === ALL) expect(answered).toBe(false);
  }, 60_000);

  it("keeps the new date when they name another one", async () => {
    const { say, row, planned } = await lead(ALL);
    await say("actually reach out in June");
    const until = (await row()).deferredUntil!;
    expect(new Date(until).toISOString().slice(0, 7)).toBe("2027-06");
    expect(await planned()).toMatchObject([{ purpose: "requested_date", dueAt: until }]);
  }, 60_000);

  it("is checked on at the date they gave when a person took the conversation and handed it back", async () => {
    const { s, id, asked, days, planned, checkedBack } = await lead(ALL);
    await s.as.mutation(api.salesInquiries.takeOver, id);
    await days(10);
    await s.as.mutation(api.salesInquiries.handBack, id);
    await flush(s.t);
    // A month from when they said it, not from when it was handed back.
    expect(await planned()).toMatchObject([{ dueAt: asked + 30 * DAY }]);
    await days(25);
    expect(checkedBack()).toBe(1);
  }, 60_000);

  it.each([["", false], ["Thanks", true]])("goes to a person, and is not written to, when the date passed while a person had it (%s)", async (words, says) => {
    const { s, id, say, days, planned, texts, row } = await lead(ALL);
    await s.as.mutation(api.salesInquiries.takeOver, id);
    if (says) await say(words);
    await days(40);
    const before = texts().length;
    await s.as.mutation(api.salesInquiries.handBack, id);
    await flush(s.t);
    expect(texts()).toHaveLength(before);
    expect(await planned()).toEqual([]);
    expect(await row()).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("The date to check back with") });
  }, 60_000);

  it("is not promised a check-in by Sales while the person who set the date has the conversation", async () => {
    const { s, id, say, planned, row, days, checkedBack } = await lead(ALL);
    await say("ok, let's go ahead");
    await s.as.mutation(api.salesInquiries.takeOver, id);
    const until = Date.now() + 20 * DAY;
    await s.as.mutation(api.salesInquiries.move, { ...id, to: "deferred", deferredUntil: until });
    expect(await planned()).toEqual([]);
    expect(await row()).toMatchObject({ nextBy: "owner", nextActionAt: until });
    await days(2);
    await s.as.mutation(api.salesInquiries.handBack, id);
    await flush(s.t);
    expect(await planned()).toMatchObject([{ dueAt: until }]);
    expect(await row()).toMatchObject({ nextBy: "sales" });
    await days(20);
    expect(checkedBack()).toBe(1);
  }, 60_000);

  // What the repair cannot plan again by itself: leads whose check-in was already lost before it.
  it("is brought to a person when their check-in was lost, however many newer leads there are", async () => {
    const { s, id, row, days } = await lead(ALL);
    await s.t.run(async (ctx) => {
      const [lost] = (await ctx.db.query("salesFollowUps").collect()).filter((f) => f.status === "scheduled");
      await ctx.db.patch(lost!._id, { status: "stopped", stopReason: "The customer replied.", doneAt: Date.now() });
      const { _id, _creationTime, dedupeKey, replyKey, quoteId, ...copy } = (await ctx.db.get(id.opportunityId))!;
      void [_id, _creationTime, dedupeKey, replyKey, quoteId];
      for (let i = 0; i < 220; i += 1) await ctx.db.insert("salesOpportunities", { ...copy, milestone: "quote_sent", deferredUntil: undefined, nextBy: "customer", nextActionAt: Date.now() + 90 * DAY, updatedAt: Date.now() + 60 * DAY + i });
    });
    vi.setSystemTime(Date.now() + 28 * DAY);
    await days(1);
    expect(await row()).toMatchObject({ nextBy: "sales" });
    await days(2);
    expect(await row()).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("The date to check back with") });
  }, 60_000);
});
