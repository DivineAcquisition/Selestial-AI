/**
 * @vitest-environment edge-runtime
 *
 * An owner who answers a lead themselves is never talked over. On December 28, 2026 every Sales text was read as a
 * standard notice, so it went out after the owner had answered from their phone, and leftover drafts stayed waiting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeQuo, QUO_NUMBER } from "../tests/fakeQuo";
import { agentSetup, agentTestEnv, flush } from "../tests/salesHarness";
import { api } from "./_generated/api";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)));
const LEAD = "+15125557001";
describe("Sales and a person in the same text conversation", () => {
  let quo: ReturnType<typeof fakeQuo>;
  let undo: () => void;
  beforeEach(() => { undo = agentTestEnv(); vi.stubEnv("MAILBOX_TOKEN_KEY", KEY); vi.stubEnv("CONVEX_SITE_URL", "https://deployment.convex.site.test"); quo = fakeQuo(); vi.stubGlobal("fetch", quo.fetcher); });
  afterEach(() => { undo(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  async function setup(autonomous: boolean) {
    const s = await agentSetup({});
    if (autonomous) await s.autonomous(); else await s.reviewed();
    const { t, as, companyId } = s;
    await as.mutation(api.quo.connect, { companyId, apiKey: quo.state.key }); await flush(t);
    await as.mutation(api.quo.selectNumbers, { companyId, numberIds: [QUO_NUMBER.id] }); await flush(t);
    await as.mutation(api.quo.sendTest, { companyId, to: "+15125559999", fromNumberId: QUO_NUMBER.id, ownNumber: true }); await flush(t);
    const got = await quo.event("message.received", quo.incoming(QUO_NUMBER.id, "+15125559999", "Got it")); await t.fetch(got.path, got.init); await flush(t);
    await as.mutation(api.quo.setAgents, { companyId, agents: ["sales"] }); await as.mutation(api.quo.setUseForNew, { companyId, use: true });
    const lead = async (text: string) => { vi.advanceTimersByTime(60_000); const e = await quo.event("message.received", quo.incoming(QUO_NUMBER.id, LEAD, text)); expect((await t.fetch(e.path, e.init)).status).toBe(200); await flush(t); };
    const human = async (text: string) => { vi.advanceTimersByTime(30_000); const e = await quo.event("message.delivered", quo.humanSends(QUO_NUMBER.id, LEAD, text)); await t.fetch(e.path, e.init); await flush(t); };
    const owner = () => t.run(async (ctx) => (await ctx.db.query("smsConversations").collect()).find((c) => c.address === LEAD)?.owner.kind);
    const approvals = () => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((a) => a.status === "pending"));
    const conversation = () => t.run(async (ctx) => (await ctx.db.query("smsConversations").collect()).find((c) => c.address === LEAD)!);
    const sales = () => quo.messages.filter((m) => m.to.includes(LEAD) && m.userId !== "UShuman02").length;
    return { s, lead, human, owner, approvals, conversation, sales };
  }
  it("sends nothing after the owner answers from the Quo app, and tells the owner when the lead writes again", async () => {
    const { s, lead, human, owner, sales } = await setup(true);
    await lead("Hi, I need a house cleaning quote");
    expect(sales()).toBe(1);
    await human("Hey, this is Dana the owner. When works?");
    expect(await owner()).toBe("external");
    await lead("Friday morning, 3 bed 2 bath in 78701");
    expect(sales()).toBe(1);
    // Nothing by email instead, no draft left behind, no reminder planned.
    expect((await s.actions()).filter((row) => row.status === "prepared" || row.status === "awaiting_approval")).toHaveLength(0);
    expect((await s.followUps()).filter((row) => row.status === "scheduled")).toHaveLength(0);
    const [opportunity] = await s.opportunities();
    expect(opportunity).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("Sales isn't answering") });
  });

  it("withdraws the draft waiting for approval once the owner has answered", async () => {
    const { lead, human, approvals, sales } = await setup(false);
    await lead("Hi, I need a house cleaning quote");
    expect(await approvals()).toHaveLength(1);
    await human("Hey, this is Dana the owner. When works?");
    expect(await approvals()).toHaveLength(0);
    expect(sales()).toBe(0);
  });

  it("refuses a draft from before this release that is approved after the owner answered", async () => {
    const { s, lead, human, approvals, sales } = await setup(false);
    await lead("Hi, I need a house cleaning quote");
    const [approval] = await approvals();
    const before = await s.actions();
    await human("Hey, this is Dana the owner. When works?");
    // As production holds it now: the owner answered, and the draft is still waiting.
    await s.t.run(async (ctx) => {
      await ctx.db.patch(approval._id, { status: "pending", decidedAt: undefined, note: undefined });
      for (const row of before) await ctx.db.patch(row._id, { status: row.status, approvalId: row.approvalId });
    });
    await s.as.mutation(api.approvals.decide, { companyId: s.companyId, approvalId: approval._id, decision: "approved" });
    await flush(s.t);
    expect(sales()).toBe(0);
    expect((await s.t.run((ctx) => ctx.db.get(approval._id)))!.carriedOut).toMatchObject({ ok: false });
  });

  it("sends nothing while someone has it from the Inbox, and withdraws what was waiting", async () => {
    const { s, lead, approvals, conversation, sales } = await setup(false);
    await lead("Hi, I need a house cleaning quote");
    expect(await approvals()).toHaveLength(1);
    await s.as.mutation(api.smsConversations.takeOver, { companyId: s.companyId, conversationId: (await conversation())._id });
    await flush(s.t);
    await lead("3 bed 2 bath in 78701");
    expect(await approvals()).toHaveLength(0);
    expect(sales()).toBe(0);
  });

  it("answers the lead's waiting text once the conversation is returned to the agents", async () => {
    const { s, lead, human, conversation, sales } = await setup(true);
    await lead("Hi, I need a house cleaning quote");
    await human("Hey, this is Dana the owner. When works?");
    await lead("3 bed 2 bath in 78701");
    expect(sales()).toBe(1);
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation())._id });
    await flush(s.t);
    expect(sales()).toBe(2);
  });

  it("does not answer again a text the owner already answered by phone when the conversation is returned", async () => {
    const { s, lead, human, conversation, sales } = await setup(true);
    await lead("Hi, I need a house cleaning quote");
    await lead("3 bed 2 bath in 78701");
    const sent = sales();
    await human("Got it, see you Friday");
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation())._id });
    await flush(s.t);
    expect(sales()).toBe(sent);
  });

  // Before the repair a returned lead kept "Someone at your company is texting with ..." for good, and nothing was planned.
  it("carries on with the quote's reminders once the conversation is returned to the agents", async () => {
    const { s, lead, human, conversation, sales } = await setup(true);
    await lead("House cleaning please, 3 bed 2 bath in 78701");
    const sent = sales();
    await human("Hi, it's Dana. Any questions, just ask me.");
    const planned = async () => (await s.followUps()).filter((row) => row.status === "scheduled").map((row) => row.purpose);
    expect(await planned()).toEqual([]);
    expect((await s.opportunities())[0]).toMatchObject({ milestone: "quote_sent", nextAction: expect.stringContaining("Sales waits until the conversation is returned") });
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation())._id });
    await flush(s.t);
    expect(sales()).toBe(sent);
    expect(await planned()).toEqual(["quote"]);
    expect((await s.opportunities())[0]).toMatchObject({ nextBy: "customer", nextAction: expect.stringContaining("accept, decline or ask about the quote") });
  });

  it("asks a person what is next when they answered details Sales never read", async () => {
    const { s, lead, human, conversation, sales } = await setup(true);
    await lead("Hi, I need a house cleaning quote");
    await human("Hey, this is Dana the owner. When works?");
    await lead("3 bed 2 bath in 78701");
    const sent = sales();
    await human("Great, I'll send you a price tonight");
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation())._id });
    await flush(s.t);
    expect(sales()).toBe(sent);
    expect((await s.opportunities())[0]).toMatchObject({ nextBy: "owner", nextAction: expect.stringContaining("You answered") });
  });

  it("checks back on the date a lead asked for once the conversation is returned to the agents", async () => {
    const { s, lead, human, conversation } = await setup(true);
    await lead("House cleaning please, 3 bed 2 bath in 78701");
    await lead("next month maybe");
    await human("No problem, talk then!");
    expect((await s.followUps()).filter((row) => row.status === "scheduled")).toEqual([]);
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation())._id });
    await flush(s.t);
    const [opportunity] = await s.opportunities();
    expect(opportunity).toMatchObject({ milestone: "deferred", nextBy: "sales" });
    const [planned, ...more] = (await s.followUps()).filter((row) => row.status === "scheduled");
    expect(more).toEqual([]);
    expect(planned).toMatchObject({ purpose: "deferred" });
    // On that date, or the end of that night's quiet hours.
    expect(planned!.dueAt - opportunity!.deferredUntil!).toBeGreaterThanOrEqual(0);
    expect(planned!.dueAt - opportunity!.deferredUntil!).toBeLessThan(12 * 60 * 60_000);
  });
});
