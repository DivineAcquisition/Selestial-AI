/**
 * @vitest-environment edge-runtime
 *
 * The harder cases of what was said with one client, each found by a second, separate check of this work: a teammate's own
 * reply, words typed about somebody rather than by them, a phone two people share, a text from before they were on record,
 * a second phone, a second HighLevel, and the same text arriving twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentReads, chatReads, done, type Json } from "../tests/agentReads";
import { careSetup, CUSTOMER_PHONE, DAY } from "../tests/careHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { agentSetup, agentTestEnv, PROSPECT } from "../tests/salesHarness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { assembleEvidence } from "./lib/quality/evidence";
import { view } from "./lib/sales/agentOpportunity";
import { queueSalesMessage } from "./lib/sales/outbox";

const NUMBER = "+15125550199";
const STRANGER = "+15550109911";
const MINUTE = 60_000;

describe("what was said with a client", () => {
  let undo: () => void;
  let env: Awaited<ReturnType<typeof highLevelEnv>>;
  beforeEach(async () => {
    undo = dispatchTestEnv();
    env = await highLevelEnv();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    env.undo();
    undo();
  });

  type Care = Awaited<ReturnType<typeof careSetup>>;
  const read = async (s: Care, customerId: Id<"customers"> = s.place.customerId) => done(await chatReads(s, "owner", "read_client_conversation", { customerId }));
  const words = (data: Json) => (data.said as Json[]).map((row) => `${row.from === "us" ? "us" : "them"}: ${row.untrusted ?? row.text}`);
  const thread = async (s: Care) => (await s.t.run((ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first()))!;
  const reply = async (s: Care, body: string) => {
    await s.as.mutation(api.inbox.send, { companyId: s.companyId, conversationId: (await thread(s))._id, body, clientKey: "a-test-reply-0001" });
    await flush(s.t);
    await flush(s.t);
  };
  const arrives = async (s: Care, fields: Record<string, unknown>) => {
    expect((await s.t.fetch("/webhooks/highlevel", await signed(env.pair, hlEvent(fields)))).status).toBe(200);
    await flush(s.t);
    await flush(s.t);
  };
  async function withHighLevel(agents: ("customer-care" | "dispatch")[] = ["customer-care"]) {
    const s = await careSetup();
    const hl = fakeHighLevel();
    await connectAndActivate(s, { history: "none", agents });
    return { s, hl };
  }

  it.each(["Selestial", "HighLevel"])("has a teammate's own reply from the Inbox in it, sent by %s", async (by) => {
    const s = by === "HighLevel" ? (await withHighLevel()).s : await careSetup();
    if (by === "HighLevel") await arrives(s, { messageId: "ask", body: "Can you come Friday at 9 instead?", from: CUSTOMER_PHONE, to: NUMBER, webhookId: "wh-ask" });
    else await s.text("Can you come Friday at 9 instead?");
    await reply(s, "Yes, Friday at 9 is booked for you.");
    expect(words(await read(s)).filter((line) => line === "us: Yes, Friday at 9 is booked for you.")).toHaveLength(1);
    const [request] = await s.requests();
    expect(JSON.stringify((await agentReads(s, "customer-care", "read_care_request", { requestId: request._id })).saidLately)).toContain("Friday at 9 is booked");
  });

  it("has a reply from before replies were filed under a client, for Chat and for Quality", async () => {
    const s = await careSetup();
    await s.text("The shower was not cleaned.");
    const jobId = await s.visit(Date.now() + DAY);
    await reply(s, "We will redo the shower for free on Friday.");
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("messages").collect()) if (row.purpose === "conversation_reply") await ctx.db.patch(row._id, { customerId: undefined });
    });
    expect(words(await read(s))).toContain("us: We will redo the shower for free on Friday.");
    const evidence = await s.t.run(async (ctx) => assembleEvidence(ctx, (await ctx.db.get(s.companyId))!, (await ctx.db.get(jobId))!, { kind: "agent" } as never));
    expect(JSON.stringify(evidence.sections.find((section) => section.id === "communications"))).toContain("redo the shower");
  });

  it.each(["Selestial", "HighLevel"])("has what they texted before anyone saved them as a client, by %s", async (by) => {
    const s = by === "HighLevel" ? (await withHighLevel()).s : await careSetup();
    const text = "I have two big dogs, please do not open the side gate.";
    if (by === "HighLevel") await arrives(s, { messageId: "first", body: text, from: STRANGER, to: NUMBER, contactId: "CT9", webhookId: "wh-first" });
    else await s.text(text, STRANGER);
    vi.advanceTimersByTime(MINUTE);
    const { customerId } = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Newly Saved", phone: STRANGER, kind: "home" }).then((id) => ({ customerId: id as unknown as Id<"customers"> }));
    expect(words(await read(s, customerId)).filter((line) => line === `them: ${text}`)).toHaveLength(1);
  });

  it("gives neither of two clients who share a phone the other's words, and says part is missing", async () => {
    const s = await careSetup();
    const other = await s.t.run((ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Same Number", kind: "home", status: "active", phone: CUSTOMER_PHONE, phoneKey: CUSTOMER_PHONE, createdAt: 1 } as never));
    await s.text("Please cancel my cleaning, my mother passed away.");
    for (const id of [s.place.customerId, other]) {
      const data = await read(s, id);
      expect(words(data).join()).not.toContain("cancel my cleaning");
      expect(data.notAll).toBeDefined();
    }
  });

  it("has all of a long text by either route, and says so when only its start was kept", async () => {
    const { s } = await withHighLevel(["dispatch"]);
    const long = `Thanks for the clean today. ${"It was lovely and the kitchen looked great. ".repeat(6)}But the front door was left unlocked, please call me.`;
    await arrives(s, { messageId: "long", body: long, from: CUSTOMER_PHONE, to: NUMBER, webhookId: "wh-long" });
    expect(words(await read(s)).join()).toContain("left unlocked");

    const native = await careSetup();
    await native.text(long, STRANGER);
    vi.advanceTimersByTime(MINUTE);
    const id = (await native.as.mutation(api.customers.create, { companyId: native.companyId, name: "Newly Saved", phone: STRANGER, kind: "home" })) as unknown as Id<"customers">;
    const kept = async () => words(await read(native, id)).join();
    expect(await kept()).toContain("left unlocked");
    expect(await kept()).not.toContain("only the start of this text was kept");
    // A text from before whole texts were kept still has its first 200 characters and no more.
    await native.t.run(async (ctx) => {
      for (const row of await ctx.db.query("smsInbound").collect()) await ctx.db.patch(row._id, { body: `${long.slice(0, 199).trimEnd()}…` });
    });
    expect(await kept()).toContain("Thanks for the clean today");
    expect(await kept()).toContain("only the start of this text was kept");
  });

  it("has what was said in the HighLevel connected now, on a thread that began in another", async () => {
    const { s } = await withHighLevel();
    await arrives(s, { messageId: "old", body: "Hello from the old account", from: CUSTOMER_PHONE, to: NUMBER, contactId: "CT1", webhookId: "wh-old" });
    await s.as.mutation(api.highlevel.disconnect, { companyId: s.companyId });
    await flush(s.t);
    vi.advanceTimersByTime(MINUTE);
    fakeHighLevel({ locationId: "LOC2" });
    await connectAndActivate(s, { history: "none", agents: ["customer-care"] });
    await arrives(s, { type: "OutboundMessage", direction: "outbound", locationId: "LOC2", messageId: "new", body: "This is Ana: your Tuesday visit is free of charge.", from: NUMBER, to: CUSTOMER_PHONE, contactId: "NEW9", userId: "U1", webhookId: "wh-new" });
    expect(words(await read(s)).join()).toContain("free of charge");
  });

  it("has what they texted from a second phone HighLevel knows as theirs", async () => {
    const { s, hl } = await withHighLevel();
    hl.contacts.set("CT5", { phones: [CUSTOMER_PHONE, "+15550108888"], emails: [], name: "Dana Whitfield" });
    await arrives(s, { messageId: "first", body: "Hi, it is Dana.", from: CUSTOMER_PHONE, to: NUMBER, contactId: "CT5", webhookId: "wh-1" });
    vi.advanceTimersByTime(MINUTE);
    await arrives(s, { messageId: "second", body: "I am locked out, please ring the bell twice.", from: "+15550108888", to: NUMBER, contactId: "CT5", webhookId: "wh-2" });
    expect(words(await read(s)).filter((line) => line.includes("ring the bell twice"))).toHaveLength(1);
  });

  it("reads a text that came by two routes once, and the same words sent twice as two", async () => {
    const s = await careSetup();
    const hl = fakeHighLevel();
    await s.text("Please bring the steam mop.");
    hl.messages.push({ id: "copy", kind: "sms", direction: "incoming", body: "Please bring the steam mop.", contactId: "CT1", occurredAt: Date.now() + 2000, from: CUSTOMER_PHONE, to: NUMBER });
    vi.advanceTimersByTime(MINUTE);
    await connectAndActivate(s, { history: "30_days", agents: ["customer-care"] });
    vi.advanceTimersByTime(60 * MINUTE);
    await s.text("ok");
    vi.advanceTimersByTime(MINUTE);
    await s.text("ok");
    const said = words(await read(s));
    expect(said.filter((line) => line.startsWith("them: Please bring the steam mop"))).toHaveLength(1);
    expect(said.filter((line) => line === "them: ok")).toHaveLength(2);
  });

  it("withholds a code however it is said", async () => {
    const s = await careSetup();
    await s.text("The code for the side gate is 4471. Alarm: 9920");
    expect(words(await read(s)).join()).not.toMatch(/4471|9920/);
  });
});

describe("what was said in a Sales conversation", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    undo();
  });

  it("is never what a teammate typed about the person", async () => {
    const s = await agentSetup();
    const { opportunityId } = (await s.as.mutation(api.salesInquiries.create, { companyId: s.companyId, name: "Gail Hart", phone: "+15550107171", kind: "residential", inquiry: "Met at the gym. Fussy about floors, do not go under $300.", channel: "sms", clientKey: "a-test-lead-0001" })) as { opportunityId: Id<"salesOpportunities"> };
    await flush(s.t);
    const row = (await s.t.run((ctx) => ctx.db.get(opportunityId)))!;
    const chat = done(await chatReads(s, "owner", "read_client_conversation", { customerId: row.customerId! }));
    expect(JSON.stringify(chat.said)).not.toContain("gym");
    const agent = await agentReads(s, "sales", "read_opportunity", { opportunityId });
    expect(JSON.stringify(agent.conversation)).not.toContain("gym");
    expect(JSON.stringify(agent.teamNotes)).toContain("Written by the team when they added this lead: Met at the gym.");
  });

  it("has no door, gate or alarm code in it, for Sales or for Company Chat", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, "House cleaning please. The gate code is 4471#.");
    await flush(s.t);
    const [row] = await s.opportunities();
    expect(JSON.stringify(await agentReads(s, "sales", "read_opportunity", { opportunityId: row._id }))).not.toContain("4471");
    expect(JSON.stringify(done(await chatReads(s, "owner", "read_sales_opportunity", { opportunityId: row._id })))).not.toContain("4471");
  });

  it("has only the half of a long reply that went, when they wrote before the second half", async () => {
    vi.stubEnv("REPLY_PAUSE_MS", "1000");
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, "Hi, how much for a house cleaning?");
    const step = async (ms: number, times = 1) => {
      for (let i = 0; i < times; i += 1) {
        vi.advanceTimersByTime(ms);
        await s.t.finishInProgressScheduledFunctions();
      }
    };
    await step(200, 40);
    const [row] = await s.opportunities();
    const first = "We can do a standard clean for a three bedroom home and we bring every supply, the vacuum and the mop, so you have nothing to buy.";
    const second = "Your visit is on Friday the fifth at nine in the morning with Lena and Rosa.";
    await s.t.run(async (ctx) =>
      queueSalesMessage(ctx as never, { company: (await ctx.db.get(s.companyId))!, opportunity: view((await ctx.db.get(row._id))!)!, customer: (await ctx.db.get(row.customerId!))!, purpose: "sales_reply", channel: "sms", body: `${first} ${second}`, links: [], dedupeKey: "a-split-reply", actor: { kind: "agent", agent: "sales" } } as never),
    );
    for (let i = 0; i < 40 && !s.textsTo(PROSPECT.phone).some((body) => body.includes("the mop")); i += 1) await step(20);
    vi.advanceTimersByTime(50);
    await s.text(PROSPECT.phone, "Do you have insurance?");
    await step(1100);
    expect(s.textsTo(PROSPECT.phone).join()).not.toContain("Friday the fifth");
    const read = await agentReads(s, "sales", "read_opportunity", { opportunityId: row._id });
    expect(JSON.stringify(read.conversation)).toContain("nothing to buy");
    expect(JSON.stringify(read.conversation)).not.toContain("Friday the fifth");
    expect(JSON.stringify(read.neverReachedThem)).toContain("Friday the fifth");
  });
});
