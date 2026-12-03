/**
 * @vitest-environment edge-runtime
 *
 * Emails through a company's HighLevel sub-account (lib/highlevel/ingest.ts `routeEmail`, lib/quo/route.ts
 * `highlevelEmailRoute`, lib/highlevel/send.ts), against the real backend (convex-test) with a fake HighLevel
 * (tests/highlevelHarness.ts). Mocked: nothing reaches HighLevel and no real email is sent. The request and response
 * shapes follow HighLevel's v2 specs as checked on December 3, 2026.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed, type FakeHighLevel } from "../tests/highlevelHarness";
import { flush, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import { emailHtml } from "./lib/highlevel/send";
import { checkSend } from "./lib/messaging/policy";

const CLIENT_EMAIL = "pat.client@example.com";
const LOCATION_EMAIL = "hello@sparkle.example";
let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
});
afterEach(() => {
  env.undo();
  undoDispatch();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;
const hlMessage = (s: Setup, messageId: string) => s.t.run(async (ctx) => (await ctx.db.query("highlevelMessages").collect()).find((m) => m.messageId === messageId) ?? null);
const email = (id: string, fields: Record<string, unknown> = {}) =>
  hlEvent({ messageType: "Email", messageTypeString: "TYPE_EMAIL", messageId: id, subject: "Thursday's cleaning", body: "Hi, can you move Thursday's cleaning to Friday?", from: CLIENT_EMAIL, to: LOCATION_EMAIL, conversationId: "CV-mail", webhookId: `wh-${id}`, ...fields });
const teamEmail = (id: string, fields: Record<string, unknown> = {}) => email(id, { type: "OutboundMessage", direction: "outbound", from: LOCATION_EMAIL, to: CLIENT_EMAIL, body: "I'll call you about it.", ...fields });
const agentAsks = (s: Setup, agent: "customer-care" | "retention") => s.t.run((ctx) => checkSend(ctx, { companyId: s.companyId, channel: "email", to: CLIENT_EMAIL, category: "marketing", origin: "agent", agent, now: Date.now() }));
const code = (result: unknown) => (result as { code?: string }).code;
const tasks = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((t) => t.key?.startsWith("highlevel.email:")));

async function connected(setup: Parameters<typeof connectAndActivate>[1] = {}): Promise<{ s: Setup; hl: FakeHighLevel }> {
  const s = await qualitySetup();
  await s.t.run((ctx) => ctx.db.patch(s.place.customerId, { email: CLIENT_EMAIL }));
  await s.as.mutation(api.consent.record, { companyId: s.companyId, recipient: { kind: "customer", id: s.place.customerId }, channel: "email", category: "operational", status: "granted", source: "web_form", evidence: "Booking form." });
  const hl = fakeHighLevel();
  await connectAndActivate(s, setup);
  return { s, hl };
}

describe("Emails through HighLevel", () => {
  it("a client's HighLevel email goes to Care, and Care's answer goes back through HighLevel in the same thread, charged nothing", async () => {
    const { s, hl } = await connected();
    expect(await post(s, email("HL-E1"))).toBe(200);
    await flush(s.t);
    expect(await hlMessage(s, "HL-E1")).toMatchObject({ channel: "email", processing: "routed", routedTo: ["customer-care"], customerId: s.place.customerId });
    const care = await s.t.run((ctx) => ctx.db.query("careMessages").collect());
    expect(care).toHaveLength(1);
    expect(care[0]).toMatchObject({ channel: "email", providerKey: "highlevel:HL-E1" });
    const sent = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.to === CLIENT_EMAIL));
    expect(sent.length).toBeGreaterThan(0);
    for (const m of sent) expect(m).toMatchObject({ channel: "email", provider: "highlevel" });
    expect(hl.emails.length).toBe(sent.filter((m) => m.status === "sent").length);
    expect(hl.emails[0]).toMatchObject({ contactId: "CT1", emailTo: CLIENT_EMAIL, replyMessageId: "HL-E1", subject: "Re: Thursday's cleaning" });
    expect(hl.sent).toHaveLength(0);
    expect(await s.t.run((ctx) => ctx.db.query("messagingCharges").collect())).toHaveLength(0);
    // Recorded once as Selestial's: it pauses no one.
    expect(await hlMessage(s, hl.emails[0].messageId)).toMatchObject({ origin: "selestial", channel: "email", direction: "outgoing", processing: "skipped" });
  });

  it("an out-of-office answer or a no-reply sender is kept and reaches no agent", async () => {
    const { s, hl } = await connected();
    await post(s, email("HL-OOO", { subject: "Automatic reply: Thursday's cleaning", body: "I'm away until Monday." }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-OOO")).toMatchObject({ processing: "skipped", routedTo: [] });
    expect(await s.t.run((ctx) => ctx.db.query("careMessages").collect())).toHaveLength(0);
    expect(hl.emails).toHaveLength(0);
    expect(await tasks(s)).toHaveLength(0);
  });

  it("with no client agent allowed, a person gets one task to answer in HighLevel", async () => {
    const { s, hl } = await connected({ agents: ["quality"] });
    await post(s, email("HL-E1"));
    await post(s, email("HL-E2", { body: "Also, could you bring the vacuum for stairs?" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-E1")).toMatchObject({ processing: "routed", routedTo: [] });
    const open = await tasks(s);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ agent: "customer-care", status: "needs_decision" });
    expect(open[0].openQuestion).toContain("answer there");
    expect(open[0].openQuestion).toContain("vacuum");
    expect(hl.emails).toHaveLength(0);
  });

  it("an applicant's HighLevel email becomes a Recruiter task for a person, as their texts do", async () => {
    const { s, hl } = await connected();
    await s.t.run((ctx) => ctx.db.insert("applicants", { companyId: s.companyId, name: "Sam Rivera", email: "sam.applicant@example.com", createdAt: Date.now() }));
    await post(s, email("HL-A1", { from: "sam.applicant@example.com", subject: "My application", body: "Is the Saturday shift still open?" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-A1")).toMatchObject({ processing: "routed", routedTo: [] });
    const open = await tasks(s);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ agent: "recruiter", title: "Email from Sam Rivera" });
    expect(hl.emails).toHaveLength(0);
  });

  it("a person emailing from HighLevel leaves the email conversation to people; a workflow email doesn't", async () => {
    const { s, hl } = await connected({ agents: ["quality", "retention"] });
    await post(s, email("HL-E1"));
    await flush(s.t);
    await post(s, teamEmail("HL-W1", { source: "workflow" }));
    await flush(s.t);
    expect(code(await agentAsks(s, "retention"))).not.toBe("conversation_owned");

    await post(s, teamEmail("HL-U1", { userId: "USER1", source: "app" }));
    await flush(s.t);
    expect(code(await agentAsks(s, "retention"))).toBe("conversation_owned");
    // Their next email reaches no agent: a person is already answering in HighLevel.
    await post(s, email("HL-E2", { body: "Thanks, talk soon." }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-E2")).toMatchObject({ processing: "skipped" });
    expect(hl.emails).toHaveLength(0);
  });

  it("an agent not allowed to use HighLevel can't email someone whose email came through HighLevel, by any other route", async () => {
    const { s } = await connected({ agents: ["quality"] });
    await post(s, email("HL-E1"));
    await flush(s.t);
    const answer = await agentAsks(s, "retention");
    expect(code(answer)).toBe("sender_not_ready");
    expect(JSON.stringify(answer)).toContain("allowed to use HighLevel");
  });

  it("an email send with no answer is settled from the HighLevel conversation, never resent", async () => {
    const { s, hl } = await connected();
    hl.sendAnswers.push("uncertain");
    await post(s, email("HL-E1"));
    await flush(s.t);
    const row = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((m) => m.to === CLIENT_EMAIL)!);
    expect(row.status).toBe("unconfirmed");
    expect(hl.emails).toHaveLength(1);
    hl.conversation = [{ id: hl.emails[0].messageId, kind: "email", direction: "outgoing", body: "", occurredAt: (row.attemptedAt ?? Date.now()) + 1_000, source: "api" }];
    await s.t.action(internal.highlevelSend.reconcile, { messageId: row._id });
    await flush(s.t);
    expect(await s.t.run((ctx) => ctx.db.get(row._id))).toMatchObject({ status: "sent", providerMessageId: hl.emails[0].messageId });
    expect(hl.emails).toHaveLength(1);
  });
});

describe("Email HTML", () => {
  it("keeps the words as text: markup in them is escaped, line breaks kept", () => {
    expect(emailHtml('Hi <b>Pat</b> & "co"\nSee you')).toBe("<div>Hi &lt;b&gt;Pat&lt;/b&gt; &amp; &quot;co&quot;<br>See you</div>");
  });
});
