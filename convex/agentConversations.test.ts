/**
 * @vitest-environment edge-runtime
 *
 * What the agents and Company Chat are told was said with a client. An agent that is given the wrong end of a
 * conversation, a reply that never went, the team's own note as if it were a message, or nothing of what the client
 * texted in HighLevel answers a real customer wrongly, and nothing else in Selestial would show why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentReads, chatReads, done, type Json } from "../tests/agentReads";
import { careSetup, CUSTOMER_PHONE, DAY } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv } from "../tests/highlevelHarness";
import { addMember, AREA, company, HOUR } from "../tests/harness";
import { JOB_START, qualitySetup } from "../tests/qualityHarness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { AGENT_TOOLS } from "./agents/runtime/registry";
import { quietCustomers } from "./agents/tools/retention";
import type { ToolCtx } from "./agents/runtime/tool";
import { assembleEvidence } from "./lib/quality/evidence";
import { writersAt } from "./lib/clientCare/context";
import { unansweredMessage, view } from "./lib/sales/agentOpportunity";
import { setMockOutage } from "./lib/messaging/provider";

const NUMBER = "+15125550199";
const GATE = "Please use the side gate, the front lock sticks.";

describe("Customer Care", () => {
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

  async function longRequest() {
    const s = await careSetup();
    await s.text("Can you move my visit?");
    const [request] = await s.requests();
    await s.t.run(async (ctx) => {
      for (let i = 1; i <= 30; i += 1) await ctx.db.insert("careEntries", { companyId: s.companyId, requestId: request._id, kind: i % 2 ? "received" : "update", text: `entry ${i}`, actor: { kind: "system" }, at: Date.now() + i * 1000 });
    });
    return { s, request };
  }

  it("reads the newest of a long request, in the order it happened", async () => {
    const { s, request } = await longRequest();
    const read = await agentReads(s, "customer-care", "read_care_request", { requestId: request._id });
    const words = read.conversation.map((row: Json) => row.untrusted ?? row.text);
    expect(words).toHaveLength(20);
    expect(words.at(-1)).toBe("entry 30");
    expect(words[0]).toBe("entry 11");
  });

  it("reads all of a long message, and what they ask at the end of it", async () => {
    const s = await careSetup();
    const story = "We had guests all week and the house is a little busy. ".repeat(40);
    await s.text(`${story}Can you move my visit to Friday?`);
    const [message] = await s.t.run((ctx) => ctx.db.query("careMessages").collect());
    expect(message.text.length).toBeGreaterThan(2000);
    expect(message.text).toMatch(/Can you move my visit to Friday\?$/);
    expect((await s.requests()).map((row) => row.category)).toEqual(["reschedule"]);
  });

  it("checks the client's latest words, not their first, for whether they asked if this is a machine", async () => {
    const { s, request } = await longRequest();
    await s.t.run((ctx) => ctx.db.insert("careEntries", { companyId: s.companyId, requestId: request._id, kind: "received", text: "Am I talking to a robot?", actor: { kind: "system" }, at: Date.now() + 60_000 }));
    const review = (body: string) =>
      s.t.run(async (ctx) => {
        const company = (await ctx.db.get(s.companyId))!;
        const tool = AGENT_TOOLS["customer-care"].find((row) => row.name === "send_client_update")!;
        return tool.review!({ ...ctx, company, run: { companyId: s.companyId, entityKey: "test:1" } as Doc<"agentRuns">, idempotencyKey: "k", now: Date.now() } as unknown as ToolCtx, { requestId: request._id, body });
      });
    // In a conversation already under way an introduction is refused, unless the client has just asked for it.
    expect((await review("I'm Alpha Cleaning's automated assistant. Your visit is Tuesday at 10:00 AM.")).refuse).toBeUndefined();
    await s.t.run((ctx) => ctx.db.insert("careEntries", { companyId: s.companyId, requestId: request._id, kind: "received", text: "Thanks. Tuesday then?", actor: { kind: "system" }, at: Date.now() + 120_000 }));
    expect((await review("I'm Alpha Cleaning's automated assistant. Your visit is Tuesday at 10:00 AM.")).refuse).toContain("already in this conversation");
  });

  it("reads what the client texted in HighLevel, and what never reached them apart from what they were told", async () => {
    const s = await careSetup();
    const hl = fakeHighLevel();
    hl.messages.push({ id: "prior", kind: "sms", direction: "incoming", body: GATE, contactId: "CT1", occurredAt: Date.now() - DAY, from: CUSTOMER_PHONE, to: NUMBER });
    await connectAndActivate(s, { history: "30_days", agents: ["customer-care"] });
    await s.text("When are you coming?");
    const [request] = await s.requests();
    const messageId = await s.t.run((ctx) => lostMessage(ctx as unknown as MutationCtx, s.companyId, s.place.customerId, "We may arrive at 4."));
    expect(messageId).toBeTruthy();
    const read = await agentReads(s, "customer-care", "read_care_request", { requestId: request._id });
    expect(read.saidLately.said.map((row: Json) => row.untrusted ?? row.text)).toEqual(expect.arrayContaining([GATE, "When are you coming?"]));
    expect(read.saidLately.said.filter((row: Json) => row.untrusted === GATE)).toHaveLength(1);
    expect(JSON.stringify(read.saidLately.said)).not.toContain("We may arrive at 4.");
    expect(read.saidLately.neverReachedThem).toEqual([expect.objectContaining({ text: "We may arrive at 4.", why: expect.stringContaining("never had it") })]);
  });

  it("knows a client by their number whatever the size of the company", async () => {
    const s = await careSetup();
    const late = await s.t.run(async (ctx) => {
      for (let i = 0; i < 2100; i += 1) await ctx.db.insert("customers", { companyId: s.companyId, name: `Client ${i}`, kind: "home", status: "active", createdAt: 1 } as never);
      return ctx.db.insert("customers", { companyId: s.companyId, name: "Wendy Late", kind: "home", status: "active", phone: "+15550109999", phoneKey: "+15550109999", email: "wendy@example.com", createdAt: 1 } as never);
    });
    for (const [channel, address] of [["sms", "+15550109999"], ["email", "wendy@example.com"]] as const) {
      const writers = await s.t.run((ctx) => writersAt(ctx as unknown as MutationCtx, s.companyId, channel, address));
      expect(writers.map((row) => row.customer._id)).toEqual([late]);
    }
  });
});

/** A message to this client the texting company refused. */
async function lostMessage(ctx: MutationCtx, companyId: Id<"companies">, customerId: Id<"customers">, body: string, fields: Partial<Doc<"messages">> = {}) {
  return ctx.db.insert("messages", { companyId, customerId, channel: "sms", body, purpose: "customer_message", to: CUSTOMER_PHONE, dedupeKey: `k:${body}`, status: "failed", problem: "The carrier says this number cannot receive texts.", attempts: 1, queuedAt: Date.now(), ...fields } as never);
}

describe("Sales", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => {
    setMockOutage(false);
    vi.unstubAllEnvs();
    undo();
  });

  async function inquiry() {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `Hi, how much for a house cleaning? We're in ${AREA}.`);
    await flush(s.t);
    const opportunity = async () => (await s.opportunities())[0];
    const row = await opportunity();
    const say = (direction: "in" | "out" | "note", body: string, message?: Doc<"messages">["status"], at = Date.now() + 1000) =>
      s.t.run(async (ctx) => {
        const messageId = message ? await lostMessage(ctx as unknown as MutationCtx, s.companyId, row.customerId!, body, { status: message, opportunityId: row._id, to: PROSPECT.phone, queuedAt: at }) : undefined;
        return ctx.db.insert("salesMessages", { companyId: s.companyId, opportunityId: row._id, customerId: row.customerId, direction, channel: direction === "note" ? "internal" : "sms", author: direction === "in" ? { kind: "customer" } : { kind: "agent" }, body, messageId, at } as never);
      });
    return { s, row, opportunity, say };
  }

  it("is told what reached the customer, what didn't and why, and which lines are the team's own notes", async () => {
    const { s, row, say } = await inquiry();
    await say("out", "We can do it for $150.", "failed");
    await say("out", "See you Friday.", "held");
    await say("note", "She haggles. Go no lower than $140.");
    const reads = { sales: await agentReads(s, "sales", "read_opportunity", { opportunityId: row._id }), chat: done(await chatReads(s, "owner", "read_sales_opportunity", { opportunityId: row._id })) };
    for (const read of [reads.sales, (reads.chat.opportunity ?? reads.chat) as Json]) {
      const said = JSON.stringify(read.conversation ?? read.recentMessages);
      expect(said).toContain("how much for a house cleaning");
      expect(said).toMatch(/bedrooms/i);
      for (const never of ["$150", "See you Friday", "haggles"]) expect(said).not.toContain(never);
      const unsaid = read.neverReachedThem as Json[];
      expect(unsaid.map((line) => [line.body ?? line.text, line.why])).toEqual([["We can do it for $150.", expect.stringContaining("never had it")], ["See you Friday.", expect.stringContaining("Held")]]);
      expect(JSON.stringify(read.teamNotes)).toContain("haggles");
    }
  });

  it("reads what the customer said outside the inquiry, once", async () => {
    const { s, row } = await inquiry();
    await s.t.run((ctx) => ctx.db.insert("inboundMessages", { companyId: s.companyId, customerId: row.customerId, channel: "sms", from: PROSPECT.phone, kind: "message", body: "My dog bites, please call first.", receivedAt: Date.now() - DAY } as never));
    const read = await agentReads(s, "sales", "read_opportunity", { opportunityId: row._id });
    expect(read.alsoSaid.said).toEqual([expect.objectContaining({ untrusted: "My dog bites, please call first." })]);
  });

  it("introduces itself again when its first message never went, and the inquiry still waits for an answer", async () => {
    const s = await agentSetup({ autonomous: true });
    const from = "+15550100001"; // The carrier refuses every text to it.
    await s.text(from, `Hi, how much for a house cleaning? We're in ${AREA}.`);
    await flush(s.t);
    const [row] = await s.opportunities();
    const sent = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.opportunityId === row._id));
    expect(sent.map((m) => m.status)).toContain("failed");
    expect([row.firstResponseAt, row.lastOutboundAt]).toEqual([undefined, undefined]);
    const waiting = await s.t.run((ctx) => unansweredMessage(ctx as unknown as MutationCtx, row));
    expect(waiting?.body).toContain("how much");
  });

  it("keeps the first answer that did go when a later message fails", async () => {
    const { s, row, opportunity } = await inquiry();
    expect(row.firstResponseAt).toBeDefined();
    vi.setSystemTime(Date.now() + HOUR);
    setMockOutage(true);
    await s.text(PROSPECT.phone, "3 bedrooms and 2 bathrooms");
    for (let i = 0; i < 12; i += 1) {
      vi.advanceTimersByTime(10 * 60_000);
      await flush(s.t);
    }
    const sent = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.opportunityId === row._id));
    expect(sent.map((m) => m.status)).toEqual(["delivered", "failed"]);
    expect(await opportunity()).toMatchObject({ firstResponseAt: row.firstResponseAt, lastOutboundAt: row.lastOutboundAt });
  });

  it("finds the customer's unanswered words behind a note and a message that never went, and not behind one that may still go", async () => {
    const { s, row, say } = await inquiry();
    const waiting = () => s.t.run(async (ctx) => (await unansweredMessage(ctx as unknown as MutationCtx, view((await ctx.db.get(row._id))!)!))?.body ?? null);
    await say("in", "Can you do Saturday?", undefined, Date.now() + 1000);
    await say("note", "Ask Lena about Saturday.", undefined, Date.now() + 2000);
    await say("out", "Yes, Saturday works.", "failed", Date.now() + 3000);
    expect(await waiting()).toBe("Can you do Saturday?");
    for (const status of ["held", "queued", "sending", "unconfirmed", "sent", "delivered"] as const) {
      await s.t.run(async (ctx) => {
        const message = (await ctx.db.query("messages").collect()).find((m) => m.body === "Yes, Saturday works.")!;
        await ctx.db.patch(message._id, { status });
      });
      expect(await waiting(), status).toBeNull();
    }
  });
});

describe("Company Chat", () => {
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

  async function client() {
    const s = await careSetup();
    const hl = fakeHighLevel();
    hl.messages.push({ id: "prior", kind: "sms", direction: "incoming", body: GATE, contactId: "CT1", occurredAt: Date.now() - DAY, from: CUSTOMER_PHONE, to: NUMBER });
    await connectAndActivate(s, { history: "30_days", agents: ["customer-care"] });
    await s.text("When are you coming?");
    const read = async (role: "owner" | "manager" | "office" = "owner", customerId = s.place.customerId) => done(await chatReads(s, role, "read_client_conversation", { customerId }));
    const words = (data: Json) => (data.said as Json[]).map((row) => row.untrusted ?? row.text) as string[];
    const connection = (fields: Partial<Doc<"highlevelConnections">>) => s.t.run(async (ctx) => ctx.db.patch((await ctx.db.query("highlevelConnections").first())!._id, fields));
    return { s, read, words, connection };
  }

  it("reads a client's own words from HighLevel and Selestial, once each and in order", async () => {
    const { read, words } = await client();
    const said = words(await read());
    expect(said.filter((text) => text === GATE)).toHaveLength(1);
    expect(said.filter((text) => text === "When are you coming?")).toHaveLength(1);
    expect(said.indexOf(GATE)).toBeLessThan(said.indexOf("When are you coming?"));
  });

  it("leaves out a HighLevel that is no longer connected, and says part isn't shown", async () => {
    const { read, words, connection } = await client();
    for (const status of ["disconnected", "reconnect_required"] as const) {
      await connection({ status });
      const data = await read();
      expect(words(data)).not.toContain(GATE);
      expect(data.notAll).toContain("HighLevel is disconnected");
    }
  });

  it("does not hand one client's HighLevel texts to another who shares the number", async () => {
    const { s, read, words } = await client();
    const other = await s.t.run((ctx) => ctx.db.insert("customers", { companyId: s.companyId, name: "Same Number", kind: "home", status: "active", phone: CUSTOMER_PHONE, phoneKey: CUSTOMER_PHONE, createdAt: 1 } as never));
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("highlevelMessages").collect()) await ctx.db.patch(row._id, { customerId: undefined });
    });
    for (const id of [s.place.customerId, other]) {
      const data = await read("owner", id);
      expect(words(data)).not.toContain(GATE);
      expect(data.notAll).toBeDefined();
    }
  });

  it("withholds access codes from every role, and invoices from everyone but the Owner", async () => {
    const { s, read, words } = await client();
    const owner = s.as;
    await addMember(s.t, owner, s.companyId, "office-a", "office");
    await s.t.run(async (ctx) => {
      await lostMessage(ctx as unknown as MutationCtx, s.companyId, s.place.customerId, "You owe $160.00.", { status: "sent", purpose: "invoice_sent" as never, sentAt: Date.now() });
      await ctx.db.insert("inboundMessages", { companyId: s.companyId, customerId: s.place.customerId, channel: "sms", from: CUSTOMER_PHONE, kind: "message", body: "The gate code is 4471#.", receivedAt: Date.now() } as never);
    });
    for (const role of ["owner", "office"] as const) expect(JSON.stringify(await read(role))).not.toContain("4471");
    expect(words(await read("owner"))).toContain("You owe $160.00.");
    expect(words(await read("office"))).not.toContain("You owe $160.00.");
  });

  it("refuses another company's client", async () => {
    const { s } = await client();
    const other = await company(s.t, "owner-b", "Beta Cleaning");
    const stranger = await s.t.run((ctx) => ctx.db.insert("customers", { companyId: other.companyId, name: "Not Yours", kind: "home", status: "active", createdAt: 1 } as never));
    expect(await chatReads(s, "owner", "read_client_conversation", { customerId: stranger })).toMatchObject({ status: "refused" });
  });

  it("says so when it could not look through every cleaner", async () => {
    const s = await careSetup();
    const find = async () => done(await chatReads(s, "owner", "find_records", { kind: "cleaners", query: "Zora" })) as Json & { notAll?: string };
    expect(await find()).not.toHaveProperty("notAll");
    await s.t.run(async (ctx) => {
      const { engagement } = (await ctx.db.query("cleaners").collect()).find((row) => row.companyId === s.companyId && row.status === "ready")!;
      for (let i = 0; i < 1_001; i += 1) await ctx.db.insert("cleaners", { companyId: s.companyId, name: `Cleaner ${i}`, engagement, status: "ready", skills: [], serviceAreas: [], createdAt: 1 });
    });
    expect((await find()).notAll).toContain("this may not be everyone");
  });

  it("finds a client by name past the first thousand", async () => {
    const s = await careSetup();
    await s.t.run(async (ctx) => {
      await ctx.db.insert("customers", { companyId: s.companyId, name: "Zelda Early", kind: "home", status: "active", createdAt: 1 } as never);
      for (let i = 0; i < 1100; i += 1) await ctx.db.insert("customers", { companyId: s.companyId, name: `Client ${i}`, kind: "home", status: "active", createdAt: 1 } as never);
      await ctx.db.insert("customers", { companyId: s.companyId, name: "Wendy Late", kind: "home", status: "active", createdAt: 1 } as never);
    });
    const found = done(await chatReads(s, "owner", "find_records", { kind: "customers", query: "wendy" }));
    expect((found.matches as Json[]).map((row) => row.name)).toEqual(["Wendy Late"]);
  });
});

describe("Retention's quiet customers", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("looks past one cancelled visit at the ones after it", async () => {
    const s = await careSetup();
    const now = Date.now();
    const visit = (startsAt: number, status: "completed" | "cancelled" | "scheduled") =>
      s.t.run((ctx) => ctx.db.insert("jobs", { companyId: s.companyId, customerId: s.place.customerId, propertyId: s.place.propertyId, startsAt, endsAt: startsAt + 2 * HOUR, status, serviceType: "Standard", scope: "Clean", requiredSkills: [], createdAt: now } as never));
    for (const days of [60, 53, 46, 39]) await visit(now - days * DAY, "completed");
    const quiet = () => s.t.run(async (ctx) => (await quietCustomers({ ...ctx, company: (await ctx.db.get(s.companyId))!, now } as unknown as ToolCtx)) as unknown);
    const names = (found: unknown) => (((found as Json).customers ?? found) as Json[]).map((row) => row.customerId);
    await visit(now + 2 * DAY, "cancelled");
    expect(names(await quiet())).toEqual([s.place.customerId]);
    await visit(now + 9 * DAY, "scheduled");
    expect(names(await quiet())).toEqual([]);
  });
});

describe("Quality", () => {
  let undo: () => void;
  beforeEach(() => {
    vi.useFakeTimers({ now: JOB_START - 2 * DAY });
    undo = dispatchTestEnv();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    undo();
    vi.useRealTimers();
  });

  async function visit() {
    const s = await qualitySetup();
    const jobId = await s.submitted({ cleaners: ["Lena"] });
    const customerId = s.place.customerId;
    const said = async () =>
      s.t.run(async (ctx) => {
        const evidence = await assembleEvidence(ctx, (await ctx.db.get(s.companyId))!, (await ctx.db.get(jobId))!, { kind: "agent" });
        return evidence.sections.find((section) => section.id === "communications")!;
      });
    return { s, jobId, customerId, said };
  }

  it("reads what was said last with Sales, says more is on record, and marks what never reached the customer", async () => {
    const { s, customerId, said } = await visit();
    await s.t.run(async (ctx) => {
      const at = JOB_START - 20 * DAY;
      const opportunityId = await ctx.db.insert("salesOpportunities", { companyId: s.companyId, customerId, title: "Dana", segment: "residential", stage: "won", followUps: "on", createdAt: at, updatedAt: at });
      const say = (direction: "in" | "out" | "note", body: string, i: number, messageId?: Id<"messages">) =>
        ctx.db.insert("salesMessages", { companyId: s.companyId, opportunityId, customerId, direction, channel: direction === "note" ? "internal" : "sms", author: direction === "in" ? { kind: "customer" } : { kind: "agent" }, body, messageId, at: at + i * HOUR } as never);
      for (let i = 0; i < 70; i += 1) await say(i % 2 ? "out" : "in", `line ${i}`, i);
      await say("note", "She haggles.", 70);
      await say("in", "Last thing: please do inside the oven. The gate code is 4821.", 71);
      await say("out", "The oven is not included.", 72, await lostMessage(ctx as unknown as MutationCtx, s.companyId, customerId, "The oven is not included.", { opportunityId }));
    });
    const section = await said();
    const sales = section.items.filter((item) => item.source?.table === "salesMessages");
    expect(sales).toHaveLength(12);
    expect(sales[0].detail).toBe('"line 60"');
    expect(sales.at(-2)).toMatchObject({ label: "Customer, in the Sales conversation", detail: expect.stringContaining("please do inside the oven") });
    expect(sales.at(-2)!.detail).not.toContain("4821");
    expect(sales.at(-1)).toMatchObject({ label: "Written to the customer, not delivered", detail: expect.stringContaining("they never had it") });
    expect(JSON.stringify(section)).not.toContain("haggles");
    expect(section.gaps).toContainEqual({ state: "not_shown", what: "Only the latest 12 messages of the Sales conversation are here. The rest are in the Inbox." });
  });

  it("reads this crew's texts whatever the other crews wrote, and the office's replies to the customer", async () => {
    const { s, customerId, said } = await visit();
    await s.t.run(async (ctx) => {
      const text = (cleanerId: Id<"cleaners">, excerpt: string, at: number) => ctx.db.insert("replyReadings", { companyId: s.companyId, cleanerId, excerpt, receivedAt: at, status: "unclear" });
      for (let i = 0; i < 260; i += 1) await text(s.cleaners.Rosa, `another visit ${i}`, JOB_START - DAY + i * 1000);
      await text(s.cleaners.Lena, "The vacuum broke, I did the stairs by hand", JOB_START + HOUR);
      const reply = (body: string, status: string, purpose = "conversation_reply") => lostMessage(ctx as unknown as MutationCtx, s.companyId, customerId, body, { status, purpose, queuedAt: JOB_START + 3 * HOUR, problem: undefined } as never);
      await reply("We can come back on Friday.", "delivered");
      await reply("Or Saturday at no charge.", "failed");
      await reply("Your invoice is ready", "delivered", "invoice_sent");
    });
    const words = (await said()).items.map((item) => `${item.label}: ${item.detail}`);
    expect(words.filter((line) => line.startsWith("From the crew"))).toEqual([expect.stringContaining("The vacuum broke")]);
    expect(words).toContain('Company, to the customer: "We can come back on Friday."');
    expect(words).toContainEqual(expect.stringMatching(/^Written to the customer, not delivered: "Or Saturday at no charge\."/));
    expect(words.join()).not.toContain("invoice is ready");
  });
});
