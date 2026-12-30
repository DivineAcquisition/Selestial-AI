/**
 * @vitest-environment edge-runtime
 *
 * What kept every real HighLevel install from working (read from production on December 30, 2026): an install granted
 * everything but `locations.readonly` was taken for ended access at its first check, so no agent ever saw a message; and
 * HighLevel's new signing key (December 21, 2026) was unknown, so every instant notice was refused. The client here is
 * the real one, answered by a stand-in for HighLevel's server in the shapes of its spec: nothing reaches HighLevel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, install, signed, toBase64 } from "../tests/highlevelHarness";
import { addMember } from "../tests/harness";
import { CUSTOMER_PHONE, flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import { setPermission } from "./lib/compliance/permissions";
import { checkSend } from "./lib/messaging/policy";
import { queueMissedCallReply } from "./lib/messaging/outbox";
import { smsRouteFor } from "./lib/quo/route";
import { highLevelClient, HL_SCOPES, type HighLevelApi, highLevelKeyOverride, HL_WEBHOOK_PUBLIC_KEY, mockHighLevel, parseHighLevelMessage, verifyHighLevel } from "./lib/highlevel/client";

const LOCATION_NUMBER = "+15125550199";
/** Production's grant, less what doesn't matter here: no `locations.readonly`. */
const GRANTED = ["conversations.readonly", "conversations/message.readonly", "conversations/message.write", "contacts.readonly", "contacts.write"];
let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  env.undo();
  undoDispatch();
  vi.restoreAllMocks();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const NO_SCOPE = () => answer(401, { statusCode: 401, message: "The token is not authorized for this scope." });
const ENDED = () => answer(401, { statusCode: 401, message: "Invalid JWT" });
const connection = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("highlevelConnections").collect())[0]);

/** The real client, answered by `fetcher`. */
function real(fetcher: (url: string, init?: RequestInit) => Promise<Response>): HighLevelApi {
  const fake = mockHighLevel.api;
  mockHighLevel.api = null;
  const client = highLevelClient("access-fake", null, fetcher);
  mockHighLevel.api = fake;
  return client;
}

/** HighLevel's server for one sub-account. `answers` replaces a path's usual answer. */
function server(answers: Record<string, () => Response> = {}) {
  const hl = fakeHighLevel({ scopes: GRANTED });
  const state = { answers, messages: [] as Record<string, unknown>[], sent: [] as Record<string, unknown>[] };
  const fetcher = async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    for (const [path, make] of Object.entries(state.answers)) if (pathname.startsWith(path)) return make();
    if (pathname.startsWith("/locations/")) return NO_SCOPE();
    if (pathname === "/conversations/messages/export") {
      const email = searchParams.get("channel") === "Email";
      const [from, to] = [Date.parse(searchParams.get("startDate")!), Date.parse(searchParams.get("endDate")!)];
      const messages = state.messages.filter((m) => (m.messageType === "TYPE_EMAIL") === email && Date.parse(String(m.dateAdded)) >= from && Date.parse(String(m.dateAdded)) <= to);
      return answer(200, { messages, nextCursor: null, total: messages.length });
    }
    if (pathname === "/conversations/messages" && init?.method === "POST") {
      state.sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return answer(201, { conversationId: "CV1", messageId: `sent-${state.sent.length}` });
    }
    if (/^\/conversations\/[^/]+\/messages$/.test(pathname)) return answer(200, { messages: { messages: [], nextPage: false } });
    return answer(404, { message: "Not found" });
  };
  // A client per request: the pause between two requests of one client would wait on the tests' stopped clock.
  mockHighLevel.api = new Proxy({} as HighLevelApi, { get: (_target, name) => real(fetcher)[name as keyof HighLevelApi] });
  return Object.assign(state, { hl });
}

describe("An install without permission to read the sub-account's own details", () => {
  it("connects, and Care answers a client's text through HighLevel", async () => {
    const s = await qualitySetup();
    const hl = server();
    await install(s);
    expect(await connection(s)).toMatchObject({ status: "connected", capabilities: { messages: "available", contacts: "available", send: "available" } });
    expect((await connection(s)).problem).toBeUndefined();
    await s.as.mutation(api.highlevel.activate, { companyId: s.companyId });
    await flush(s.t);
    const text = hlEvent({ messageId: "HL-1", body: "Can we move Thursday's clean to Friday?", from: CUSTOMER_PHONE, to: LOCATION_NUMBER });
    expect((await s.t.fetch("/webhooks/crm", await signed(env.pair, text))).status).toBe(200);
    await flush(s.t);
    expect(hl.sent).toHaveLength(1);
    expect(hl.sent[0]).toMatchObject({ type: "SMS", contactId: "CT1", toNumber: CUSTOMER_PHONE });
    // The number the text came to is now the sub-account's, for held texts and missed calls.
    expect((await connection(s)).locationPhone).toBe(LOCATION_NUMBER);
  });

  it("connects whatever words HighLevel uses to refuse the sub-account's details", async () => {
    const s = await qualitySetup();
    server({ "/locations/": () => answer(403, { message: "Forbidden resource" }) });
    await install(s);
    expect((await connection(s)).status).toBe("connected");
  });

  it("the ten-minute sync brings a text to the agents when no notice came", async () => {
    const s = await qualitySetup();
    const hl = server();
    await connectAndActivate(s);
    hl.messages.push({ id: "EX-1", type: 2, messageType: "TYPE_SMS", locationId: "LOC1", contactId: "CT1", conversationId: "CV1", dateAdded: new Date(Date.now() + 1).toISOString(), body: "Can we move Thursday's clean to Friday?", direction: "inbound", status: "delivered", contentType: "text/plain", from: CUSTOMER_PHONE, to: LOCATION_NUMBER });
    vi.setSystemTime(Date.now() + 60_000);
    await s.t.action(internal.highlevelSync.sync, { connectionId: (await connection(s))._id });
    await flush(s.t);
    expect(hl.sent).toHaveLength(1);
  });

  it("says which permission is missing when messages can't be read, and isn't called ended access", async () => {
    const s = await qualitySetup();
    server({ "/conversations/messages/export": NO_SCOPE });
    await install(s);
    const row = await connection(s);
    expect(row.status).toBe("needs_attention");
    expect(row.problem).toMatch(/didn't allow Selestial to read this sub-account's messages/);
  });

  it("a write that isn't allowed is refused, without ending the connection; ended access still asks for a reconnect", async () => {
    const client = (response: () => Response) => real(async () => response());
    expect(await client(NO_SCOPE).addTags("CT1", ["x"])).toMatchObject({ ok: false, kind: "refused" });
    expect(await client(NO_SCOPE).sendText("CT1", "Hi")).toMatchObject({ ok: false, kind: "refused" });
    expect(await client(ENDED).addTags("CT1", ["x"])).toMatchObject({ ok: false, kind: "unauthorized" });
    expect(await client(ENDED).sendText("CT1", "Hi")).toMatchObject({ ok: false, kind: "unauthorized" });
    await expect(client(ENDED).location("LOC1")).rejects.toMatchObject({ kind: "unauthorized" });
    await expect(client(() => answer(403, { message: "The token does not have access to this location." })).location("LOC1")).rejects.toMatchObject({ kind: "unauthorized" });
  });
});

describe("A contact seen before its client was in Selestial", () => {
  it("is matched on its next message, which reaches Care", async () => {
    const s = await qualitySetup();
    const hl = server();
    await connectAndActivate(s, { agents: ["customer-care"] });
    const phone = "+15125550177";
    const text = (id: string) => hlEvent({ messageId: id, contactId: "CT7", body: "Can we move Thursday's clean to Friday?", from: phone, to: LOCATION_NUMBER });
    const contact = () => s.t.run(async (ctx) => (await ctx.db.query("highlevelContacts").collect()).find((c) => c.contactId === "CT7"));
    await s.t.fetch("/webhooks/crm", await signed(env.pair, text("HL-N1")));
    await flush(s.t);
    expect((await contact())?.state).toBe("review");
    expect(hl.sent).toHaveLength(0);
    // The client is added (or imported) with the number the contact already has.
    await s.t.run((ctx) => ctx.db.patch(s.place.customerId, { phone }));
    await s.t.fetch("/webhooks/crm", await signed(env.pair, text("HL-N2")));
    await flush(s.t);
    expect(await contact()).toMatchObject({ state: "matched", customerId: s.place.customerId });
    expect(hl.sent).toHaveLength(1);
  });
});

describe("A text from a number on no record", () => {
  const STRANGER = "+15125550188";
  const text = (id: string, body = "Hi, how much for a deep clean of a 3 bed house?", fields: Record<string, unknown> = {}) => hlEvent({ messageId: id, contactId: "CT8", conversationId: "CV8", body, from: STRANGER, to: LOCATION_NUMBER, ...fields });
  const send = async (s: Setup, body: string) => {
    await s.t.fetch("/webhooks/crm", await signed(env.pair, body));
    await flush(s.t);
  };
  const deals = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("salesOpportunities").collect()).filter((o) => o.companyId === s.companyId));
  const kept = (s: Setup, id: string) => s.t.run(async (ctx) => (await ctx.db.query("highlevelMessages").collect()).find((m) => m.messageId === id));
  const contact = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("highlevelContacts").collect()).find((c) => c.contactId === "CT8"));

  it("is a new inquiry for Sales, in one conversation, and the contact is theirs from then on", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const before = (await deals(s)).length;
    await send(s, text("HL-U1"));
    expect((await deals(s)).length).toBe(before + 1);
    expect(await kept(s, "HL-U1")).toMatchObject({ processing: "routed" });
    const linked = await contact(s);
    expect(linked?.state).toBe("matched");
    expect(linked?.customerId).toBeDefined();
    await send(s, text("HL-U2", "It's about 1,800 square feet"));
    expect((await deals(s)).length).toBe(before + 1);
    expect(await kept(s, "HL-U2")).toMatchObject({ processing: "routed", customerId: linked?.customerId });
  });

  it("is a client's when HighLevel knows them by a number Selestial has", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    hl.contacts.set("CT8", { phones: [STRANGER, CUSTOMER_PHONE], emails: [] });
    await connectAndActivate(s);
    const before = (await deals(s)).length;
    await send(s, text("HL-U1", "Can we move Thursday's clean to Friday?"));
    expect((await deals(s)).length).toBe(before);
    expect(await contact(s)).toMatchObject({ state: "matched", customerId: s.place.customerId });
    // Their record doesn't have this number, so a person reads it, told who it is.
    const task = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((t) => t.key === `inbound.reply:${STRANGER}`));
    expect(task?.status).toBe("needs_decision");
  });

  it("waits for a person when someone at the company already has the conversation in HighLevel", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    // Texted by the team ten days before HighLevel was turned on: known only from the history.
    hl.messages.push({ id: "HL-OLD", kind: "sms", direction: "outgoing", body: "Hi, it's Sam.", contactId: "CT8", conversationId: "CV8", occurredAt: Date.now() - 10 * 86_400_000, from: LOCATION_NUMBER, to: STRANGER, userId: "U1", source: "app" });
    await connectAndActivate(s, { history: "30_days" });
    expect(await kept(s, "HL-OLD")).toMatchObject({ processing: "context_only" });
    const before = (await deals(s)).length;
    await send(s, text("HL-U1", "Sounds good Sam"));
    expect((await deals(s)).length).toBe(before);
    expect(await kept(s, "HL-U1")).toMatchObject({ processing: "held_for_review" });
  });

  it("waits for a person when Sales may not use HighLevel, or the Owner turned inquiries by text off", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s, { agents: ["customer-care"] });
    const before = (await deals(s)).length;
    await send(s, text("HL-U1"));
    await s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities: false, appointments: false, history: "none", agents: ["sales"] });
    await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      await ctx.db.patch(s.companyId, { sales: { ...company.sales, eligibility: { kinds: ["residential"], textInquiries: false, commercialNeedsWalkthrough: true } } } as never);
    });
    await send(s, text("HL-U2"));
    expect((await deals(s)).length).toBe(before);
    expect(await kept(s, "HL-U2")).toMatchObject({ processing: "held_for_review" });
  });

  it("is read when the phone sent it as RCS", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const before = (await deals(s)).length;
    await send(s, text("HL-R1", undefined, { messageType: "RCS", messageTypeString: "TYPE_RCS" }));
    expect((await deals(s)).length).toBe(before + 1);
  });

  it("a kind that isn't read is named in the logs, without its words", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await send(s, text("HL-F1", "my secret", { messageType: "FB", messageTypeString: "TYPE_FACEBOOK" }));
    const said = warn.mock.calls.flat().join(" ");
    expect(said).toContain("TYPE_FACEBOOK");
    expect(said).not.toContain("my secret");
  });

  it("STOP is honoured and starts nothing", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const before = (await deals(s)).length;
    await send(s, text("HL-U1", "STOP"));
    expect((await deals(s)).length).toBe(before);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("suppressions").collect()).filter((r) => r.address === STRANGER))).toHaveLength(1);
  });
});

describe("Texting people through the sub-account's own number", () => {
  const MAIN = "+15125550150";
  const SECOND = "+15125550151";
  const NEW_CLIENT = "+15125550166";
  /** A client with permission for work texts, whom HighLevel and Selestial have never texted. */
  const newClient = (s: Setup) => s.t.run((ctx) => ctx.db.patch(s.place.customerId, { phone: NEW_CLIENT }));
  const ownNumber = (s: Setup, status: "approved" | "not_started" | "suspended") =>
    s.t.run(async (ctx) => {
      const row = (await ctx.db.query("complianceProfiles").collect()).find((p) => p.companyId === s.companyId)!;
      await ctx.db.patch(row._id, { messaging: { ...row.messaging, registration: { ...row.messaging.registration, status }, ...(status === "not_started" ? { smsNumber: undefined } : {}) } } as never);
    });
  const route = (s: Setup, to = NEW_CLIENT) => s.t.run((ctx) => smsRouteFor(ctx, s.companyId, to));
  async function ready(setup: Parameters<typeof connectAndActivate>[1] = {}) {
    // Mid-morning where the client is: outside the hours no text may go.
    vi.setSystemTime(Date.now() + 8 * 3_600_000);
    const s = await qualitySetup();
    const hl = fakeHighLevel({ scopes: [...HL_SCOPES, "phonenumbers.read"] });
    hl.numbers = [{ number: MAIN, name: "Main line", main: true }, { number: SECOND, main: false }];
    await connectAndActivate(s, setup);
    await newClient(s);
    return { s, hl };
  }
  const agentText = async (s: Setup) => {
    const message = await s.t.run((ctx) => queueMissedCallReply(ctx, { companyId: s.companyId, to: NEW_CLIENT, body: "Sorry we missed your call.", agent: "customer-care", recipient: { kind: "customer", id: s.place.customerId }, dedupeKey: "t-1" }));
    await flush(s.t);
    return s.t.run((ctx) => ctx.db.get(message._id));
  };

  it("with no Selestial number, an agent's first text goes from HighLevel's main number, adding the client once", async () => {
    const { s, hl } = await ready();
    await ownNumber(s, "not_started");
    expect(await route(s)).toMatchObject({ kind: "highlevel", contactId: null, sender: MAIN });
    const sent = await agentText(s);
    expect(sent?.problem).toBeUndefined();
    expect(sent).toMatchObject({ status: "sent", provider: "highlevel" });
    expect(hl.added).toEqual([{ phone: NEW_CLIENT, name: expect.any(String) }]);
    expect(hl.sent).toMatchObject([{ contactId: "NEW-1" }]);
    expect(hl.sentNumbers).toEqual([{ to: NEW_CLIENT, from: MAIN }]);
    const conversation = await s.t.run(async (ctx) => (await ctx.db.query("smsConversations").collect()).find((c) => c.address === NEW_CLIENT));
    expect(conversation).toMatchObject({ provider: "highlevel", sender: MAIN, highlevelContactId: "NEW-1" });
  });

  it("someone HighLevel already has isn't added again", async () => {
    const { s, hl } = await ready();
    await ownNumber(s, "not_started");
    hl.known.set(NEW_CLIENT, "CT-OLD");
    await agentText(s);
    expect(hl.added).toEqual([]);
    expect(hl.sent).toMatchObject([{ contactId: "CT-OLD" }]);
  });

  it("the company's own approved number stays first until the Owner chooses HighLevel, and picks the number", async () => {
    const { s } = await ready();
    await ownNumber(s, "approved");
    expect((await route(s)).kind).toBe("native");
    await s.as.mutation(api.highlevel.setTexting, { companyId: s.companyId, newTexts: true, textFrom: SECOND });
    expect(await route(s)).toMatchObject({ kind: "highlevel", sender: SECOND });
    await expect(s.as.mutation(api.highlevel.setTexting, { companyId: s.companyId, newTexts: true, textFrom: "+15125559999" })).rejects.toThrow(/Choose a number/);
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    await expect(manager.mutation(api.highlevel.setTexting, { companyId: s.companyId, newTexts: false })).rejects.toThrow();
  });

  it("isn't a way around a registration the carriers suspended", async () => {
    const { s } = await ready();
    await ownNumber(s, "suspended");
    expect((await route(s)).kind).toBe("native");
  });

  it("an agent the Owner didn't allow, or someone with no permission on record, still gets no text", async () => {
    const { s, hl } = await ready({ agents: ["quality"] });
    await ownNumber(s, "not_started");
    expect(await agentText(s)).toMatchObject({ status: "not_sent" });
    expect(hl.sent).toEqual([]);
    expect(hl.added).toEqual([]);
  });
});

describe("The Inbox shows what happens in HighLevel", () => {
  const STRANGER = "+15125550144";
  const send = async (s: Setup, fields: Record<string, unknown>) => {
    await s.t.fetch("/webhooks/crm", await signed(env.pair, hlEvent({ contactId: "CT9", conversationId: "CV9", ...fields })));
    await flush(s.t);
  };
  const inbox = async (s: Setup) => {
    const { rows } = await s.as.query(api.inbox.overview, { companyId: s.companyId });
    const row = rows.find((r) => r.address === STRANGER)!;
    return { row, thread: (await s.as.query(api.inbox.thread, { companyId: s.companyId, conversationId: row.conversationId }))! };
  };

  it("shows the team's texts, calls, and a text waiting for a person; and a person's reply goes to someone on no record", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    await connectAndActivate(s, { agents: ["customer-care"] });
    await send(s, { type: "OutboundMessage", direction: "outbound", messageId: "R1", body: "Hi, it's Sam from Sparkle.", from: LOCATION_NUMBER, to: STRANGER, userId: "U1", source: "app" });
    await send(s, { messageType: "CALL", messageTypeString: "TYPE_CALL", messageId: "R2", body: "", from: STRANGER, to: LOCATION_NUMBER, status: "no-answer", callStatus: "no-answer" });
    await send(s, { messageId: "R3", body: "Sorry, just called you back", from: STRANGER, to: LOCATION_NUMBER });
    const { row, thread } = await inbox(s);
    expect(thread.items.map((i) => (i.kind === "text" ? [i.direction, i.body, i.by] : []))).toEqual([
      ["out", "Hi, it's Sam from Sparkle.", "Your team, in HighLevel"],
      ["in", "Missed call", null],
      ["in", "Sorry, just called you back", null],
    ]);
    expect(row.preview).toMatchObject({ direction: "in", text: "Sorry, just called you back" });
    const { status } = await s.as.mutation(api.inbox.send, { companyId: s.companyId, conversationId: row.conversationId, body: "No problem, are you free at 3?", clientKey: "client-key-1" });
    expect(["queued", "sent"]).toContain(status);
    await flush(s.t);
    expect(hl.sent).toMatchObject([{ contactId: "CT9", body: "No problem, are you free at 3?" }]);
    // Shown once, as the person's own, whoever else reports it.
    expect((await inbox(s)).thread.items.filter((i) => i.body === "No problem, are you free at 3?")).toHaveLength(1);
  });

  it("a stranger's first text waits in Needs review; after STOP nobody can text them", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    await connectAndActivate(s, { agents: ["customer-care"] });
    await send(s, { messageId: "R4", body: "Is this the cleaning company?", from: STRANGER, to: LOCATION_NUMBER });
    const { row } = await inbox(s);
    expect(row.owner).toBe("review");
    expect(row.views).toContain("needs_you");
    await send(s, { messageId: "R5", body: "STOP", from: STRANGER, to: LOCATION_NUMBER });
    expect(await s.as.mutation(api.inbox.send, { companyId: s.companyId, conversationId: row.conversationId, body: "Hello?", clientKey: "client-key-2" })).toMatchObject({ status: "not_sent" });
    expect(hl.sent).toEqual([]);
  });

  it("an agent never texts someone on no record, though a person may", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    await send(s, { type: "OutboundMessage", direction: "outbound", messageId: "R6", body: "Hi!", from: LOCATION_NUMBER, to: STRANGER, source: "workflow" });
    const ask = (origin: "agent" | "manual") => s.t.run((ctx) => checkSend(ctx, { companyId: s.companyId, channel: "sms", to: STRANGER, category: "operational", origin, ...(origin === "agent" ? { agent: "sales" as const } : {}), now: Date.now() }));
    expect((await ask("agent")).ok).toBe(false);
    // And not out of the blue: with no conversation, a person can't either.
    expect((await ask("manual")).ok).toBe(false);
  });
});

describe("Answering a client with no permission on record", () => {
  /** An imported client: on record, with nobody's word that they agreed to texts. */
  async function imported() {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    await connectAndActivate(s);
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("contactPermissions").collect()) if (row.recipient.kind === "customer") await ctx.db.delete(row._id);
    });
    return { s, hl };
  }
  const texts = async (s: Setup, body: string, id: string) => {
    await s.t.fetch("/webhooks/crm", await signed(env.pair, hlEvent({ messageId: id, body, from: CUSTOMER_PHONE, to: LOCATION_NUMBER })));
    await flush(s.t);
  };
  type Ask = { origin?: "agent" | "manual" | "follow_up"; agent?: "customer-care" | "sales" | "retention"; category?: "operational" | "marketing"; now?: number };
  const ask = (s: Setup, { origin = "agent", agent = "customer-care", category = "operational", now = Date.now() }: Ask = {}) =>
    s.t.run((ctx) => checkSend(ctx, { companyId: s.companyId, channel: "sms", to: CUSTOMER_PHONE, category, origin, ...(origin === "manual" ? {} : { agent }), recipient: { kind: "customer", id: s.place.customerId }, now }));

  it("Care answers once they text, and nothing is recorded as permission", async () => {
    const { s, hl } = await imported();
    expect(await ask(s)).toMatchObject({ ok: false, code: "no_permission" });
    await texts(s, "Can we move Thursday's clean to Friday?", "P1");
    expect(hl.sent).toHaveLength(1);
    expect((await ask(s, { origin: "manual" })).ok).toBe(true);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("contactPermissions").collect()).filter((r) => r.recipient.kind === "customer"))).toEqual([]);
  });

  it("covers only the answer: not marketing, follow-ups, another agent's message, or two weeks later", async () => {
    const { s } = await imported();
    await texts(s, "Can we move Thursday's clean to Friday?", "P2");
    expect(await ask(s, { category: "marketing" })).toMatchObject({ ok: false, code: "no_permission" });
    expect(await ask(s, { origin: "follow_up", agent: "sales" })).toMatchObject({ ok: false, code: "no_permission" });
    expect(await ask(s, { agent: "retention" })).toMatchObject({ ok: false, code: "no_permission" });
    expect(await ask(s, { now: Date.now() + 15 * 86_400_000 })).toMatchObject({ ok: false, code: "no_permission" });
  });

  it("never overrides a choice they made: a withdrawal or a STOP", async () => {
    const { s, hl } = await imported();
    await s.t.run((ctx) => setPermission(ctx, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "sms", category: "operational", status: "withdrawn", source: "verbal", evidence: "Asked for calls only.", recordedBy: { kind: "system" }, at: Date.now(), actor: { kind: "system" } }));
    await texts(s, "Can we move Thursday's clean to Friday?", "P3");
    expect(hl.sent).toEqual([]);
    expect(await ask(s)).toMatchObject({ ok: false, code: "no_permission" });
    await texts(s, "STOP", "P4");
    expect(await ask(s)).toMatchObject({ ok: false, code: "suppressed" });
  });
});

describe("Check again on a connection that asks for a reconnect", () => {
  it("connects one whose authorization still works, and refuses one whose tokens are gone", async () => {
    const s = await qualitySetup();
    const hl = server({ "/": ENDED });
    await install(s);
    expect((await connection(s)).status).toBe("reconnect_required");
    expect((await s.as.query(api.highlevel.overview, { companyId: s.companyId })).connection).toMatchObject({ canRecheck: true });
    // Still refused: it asks for the reconnect again.
    await s.as.mutation(api.highlevel.recheck, { companyId: s.companyId });
    await flush(s.t);
    expect((await connection(s)).status).toBe("reconnect_required");
    hl.answers = {};
    await s.as.mutation(api.highlevel.recheck, { companyId: s.companyId });
    await flush(s.t);
    expect((await connection(s)).status).toBe("connected");
    await s.t.fetch("/webhooks/crm", await signed(env.pair, JSON.stringify({ type: "UNINSTALL", locationId: "LOC1", webhookId: "wh-un" })));
    await flush(s.t);
    expect((await s.as.query(api.highlevel.overview, { companyId: s.companyId })).connection).toMatchObject({ status: "reconnect_required", canRecheck: false });
    await expect(s.as.mutation(api.highlevel.recheck, { companyId: s.companyId })).rejects.toThrow(/Reconnect HighLevel first/);
  });
});

describe("HighLevel's signing keys", () => {
  const BODY = JSON.stringify({ type: "InboundMessage" });
  const sign = async (pair: CryptoKeyPair) => toBase64(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(BODY))));
  const spki = async (pair: CryptoKeyPair) => toBase64(new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)));
  const pair = async () => (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;

  it("holds the key HighLevel signs with since December 21, 2026, in a form that can be read", async () => {
    expect(HL_WEBHOOK_PUBLIC_KEY).toBe("MCowBQYDK2VwAyEAzhX2Zu2n99HuGVhwjXS13e9gkypdaI/p6YN8XLpFLOY=");
    const bytes = Uint8Array.from(atob(HL_WEBHOOK_PUBLIC_KEY), (c) => c.charCodeAt(0));
    await expect(crypto.subtle.importKey("spki", bytes, { name: "Ed25519" }, false, ["verify"])).resolves.toBeDefined();
  });

  it("takes up a later key by its id, asked for once", async () => {
    const next = await pair();
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      asked.push(url);
      return answer(200, { algorithm: "Ed25519", publicKey: `-----BEGIN PUBLIC KEY-----\n${await spki(next)}\n-----END PUBLIC KEY-----\n` });
    };
    const signature = await sign(next);
    expect(await verifyHighLevel(BODY, signature, "abcdefgh12345678", fetcher)).toBe(true);
    expect(await verifyHighLevel(BODY, signature, "abcdefgh12345678", fetcher)).toBe(true);
    expect(asked).toEqual(["https://services.leadconnectorhq.com/marketplace/webhook/verification-key/abcdefgh12345678"]);
    expect(await verifyHighLevel(`${BODY} `, signature, "abcdefgh12345678", fetcher)).toBe(false);
  });

  it("refuses a forged signature, an unknown or malformed key id, and a lookup that fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const stranger = await sign(await pair());
    const asked = vi.fn(async () => answer(404, {}));
    expect(await verifyHighLevel(BODY, stranger, null, asked)).toBe(false);
    expect(await verifyHighLevel(BODY, stranger, "../../evil", asked)).toBe(false);
    expect(asked).not.toHaveBeenCalled();
    expect(await verifyHighLevel(BODY, stranger, "unknown-kid-0001", asked)).toBe(false);
    expect(await verifyHighLevel(BODY, stranger, "unknown-kid-0002", async () => Promise.reject(new Error("down")))).toBe(false);
    expect(highLevelKeyOverride.spkiBase64).not.toBeNull();
  });
});

describe("Messages as HighLevel's API gives them", () => {
  it("reads an email's people and subject, and a call's outcome, from meta", () => {
    const base = { locationId: "LOC1", contactId: "CT1", conversationId: "CV1", dateAdded: "2026-12-30T16:00:00.000Z", direction: "inbound" };
    expect(parseHighLevelMessage({ ...base, id: "E1", messageType: "TYPE_EMAIL", body: "<p>Hello</p>", meta: { email: { from: "Pat Lee <pat@example.com>", to: ["office@example.com"], subject: "Thursday" } } })).toMatchObject({ kind: "email", from: "pat@example.com", to: "office@example.com", subject: "Thursday", body: "Hello" });
    expect(parseHighLevelMessage({ ...base, id: "C1", messageType: "TYPE_CALL", from: CUSTOMER_PHONE, to: LOCATION_NUMBER, status: "completed", meta: { call: { duration: 120, status: "completed" } } })).toMatchObject({ kind: "call", callDuration: 120, callStatus: "completed" });
    // A voicemail notice says so only in `status`.
    expect(parseHighLevelMessage({ ...base, messageId: "C2", messageType: "CALL", status: "voicemail" })).toMatchObject({ callStatus: "voicemail" });
    expect(parseHighLevelMessage({ ...base, id: "S1", messageType: "TYPE_SMS", body: "Hi", status: "delivered" })).not.toHaveProperty("callStatus");
  });
});
