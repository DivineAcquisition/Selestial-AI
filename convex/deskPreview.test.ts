/**
 * @vitest-environment edge-runtime
 *
 * What the Approvals desk shows (convex/lib/deskPreview.ts): the prepared record itself, only this company's, and only to
 * someone who may decide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, dispatchCleaner, dispatchJob, dispatchPlace, HOUR, JOB_START, NOW, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";

const fake = <T extends TableNames>(table: T) => `00000000000000000000099999${table}` as Id<T>;

async function setup() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const place = await dispatchPlace(as, companyId);
  const customerId = await t.run(async (ctx) => (await ctx.db.query("customers").take(10)).find((row) => row.companyId === companyId)!._id);
  const ask = (proposal: Doc<"approvals">["proposal"], over: Partial<Doc<"approvals">> = {}) =>
    t.run((ctx) => ctx.db.insert("approvals", { companyId, agent: "sales", action: "sales.reply_and_quote", summary: "Reply to Dana", reason: "Dana asked.", status: "pending", decideBy: NOW + 2 * HOUR, createdAt: NOW, proposal, ...over }));
  const reply = (over: Partial<Doc<"salesActions">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("salesActions", { companyId, opportunityId: fake("salesOpportunities"), customerId, kind: "reply", status: "awaiting_approval", channel: "sms", body: "Hi Dana! Yes, we do. Your quote: {link}", summary: "Reply", reason: "Dana asked.", evidence: [], permission: "sales.reply_and_quote", level: "propose", basis: { revision: 1 }, writtenBy: "test", createdAt: NOW, updatedAt: NOW, ...over } as never),
    );
  const shown = async () => (await as.query(api.overview.decisions, { companyId, asOf: NOW })).map((row) => row.shows);
  return { t, as, companyId, place, customerId, ask, reply, shown };
}

describe("what a decision shows", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the visit Dispatch would offer, with the cleaner, the time and the pay", async () => {
    const s = await setup();
    await dispatchCleaner(s.as, s.companyId, "Rosa");
    await dispatchJob(s.as, s.companyId, s.place);
    const [item] = await s.shown();
    expect(item).toMatchObject({ kind: "visit", cleaner: "Rosa", customer: "Dana Whitfield", startsAt: JOB_START });
    expect(item?.kind === "visit" && item.payCents).toBeGreaterThan(0);
  });

  it("the text Sales would send, as written, with the customer's own last message", async () => {
    const s = await setup();
    await s.ask({ kind: "sales_action", actionId: await s.reply() });
    expect(await s.shown()).toEqual([{ kind: "message", channel: "text", to: "Dana Whitfield", subject: null, body: "Hi Dana! Yes, we do. Your quote: [link]", asked: null }]);
    await s.t.run(async (ctx) => {
      const base = { companyId: s.companyId, customerId: s.customerId, channel: "sms" as const, from: "+15125550100", kind: "message" as const };
      await ctx.db.insert("inboundMessages", { ...base, body: "Hello?", receivedAt: NOW - 2 * HOUR });
      await ctx.db.insert("inboundMessages", { ...base, body: " Do you do inside the fridge? ", receivedAt: NOW - HOUR });
    });
    expect((await s.shown())[0]).toMatchObject({ asked: "Do you do inside the fridge?" });
  });

  it("an offer's own terms, and nothing for a proposal with no picture", async () => {
    const s = await setup();
    const offerId = await s.t.run((ctx) =>
      ctx.db.insert("hiringOffers", { companyId: s.companyId, applicationId: fake("applications"), needId: fake("hiringNeeds"), terms: { role: "Cleaner", engagement: "contractor", pay: { kind: "hourly", hourlyCents: 2500 }, startConditions: "", expectations: "" }, status: "awaiting_approval", agreement: { status: "not_started" }, createdAt: NOW }),
    );
    await s.ask({ kind: "send_hiring_offer", offerId }, { decideBy: NOW + HOUR });
    await s.ask(undefined, { decideBy: NOW + 3 * HOUR });
    expect(await s.shown()).toEqual([{ kind: "offer", who: "An applicant", role: "Cleaner", pay: "$25.00 an hour", engagement: "contractor" }, null]);
  });

  it("never another company's record, and nothing to someone who can't decide", async () => {
    const s = await setup();
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    await s.ask({ kind: "sales_action", actionId: await s.reply({ companyId: other.companyId, body: "Beta's words" }) });
    await s.ask({ kind: "sales_action", actionId: await s.reply() });
    expect(await s.shown()).toEqual([null, expect.objectContaining({ body: "Hi Dana! Yes, we do. Your quote: [link]" })]);
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    expect(JSON.stringify(await office.query(api.overview.decisions, { companyId: s.companyId, asOf: NOW }))).not.toContain("Hi Dana!");
  });
});
