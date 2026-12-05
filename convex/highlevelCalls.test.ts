/**
 * @vitest-environment edge-runtime
 *
 * Calls through a company's HighLevel phone system (lib/highlevel/ingest.ts `routeCall`), against the real backend
 * (convex-test) with a fake HighLevel (tests/highlevelHarness.ts). Mocked: nothing reaches HighLevel, nothing is sent,
 * and no recording is fetched. Call statuses follow HighLevel's v2 spec as checked on December 3, 2026.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, flush, HOUR, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";

const LOCATION_NUMBER = "+15125550199";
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
const tasks = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((t) => t.key?.startsWith("highlevel.call:")));
const sent = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.to === CUSTOMER_PHONE));
let n = 0;
const call = (id: string, fields: Record<string, unknown> = {}) => hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", messageId: id, body: "", from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}-${(n += 1)}`, ...fields });
const callBack = (id: string, fields: Record<string, unknown> = {}) => call(id, { type: "OutboundMessage", direction: "outbound", from: LOCATION_NUMBER, to: CUSTOMER_PHONE, userId: "USER1", callStatus: "completed", callDuration: 90, ...fields });

async function connected(setup: Parameters<typeof connectAndActivate>[1] = {}) {
  const s = await qualitySetup();
  const hl = fakeHighLevel();
  await connectAndActivate(s, setup);
  return { s, hl };
}

describe("Calls through HighLevel", () => {
  it("a client's missed call becomes one callback task, and Care texts once through HighLevel that the team will call back", async () => {
    const { s, hl } = await connected();
    // Midday on the company's clock: outside quiet hours.
    vi.setSystemTime(Date.now() + 6 * HOUR);
    expect(await post(s, call("HL-C1", { callStatus: "no-answer" }))).toBe(200);
    await post(s, call("HL-C2", { callStatus: "busy" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ channel: "call", processing: "routed" });
    const open = await tasks(s);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ agent: "customer-care", status: "needs_decision" });
    expect(open[0].title).toMatch(/^Missed call from /);
    // One text for the two missed calls, through HighLevel, recorded once and charged nothing.
    const texts = await sent(s);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ purpose: "missed_call_reply", provider: "highlevel", status: "sent" });
    expect(hl.sent).toHaveLength(1);
    expect(hl.sent[0].body).toMatch(/sorry we missed your call\. Someone from .+ will call you back\./);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ routedTo: ["customer-care"] });
    expect(await s.t.run((ctx) => ctx.db.query("messagingCharges").collect())).toHaveLength(0);
  });

  it("no text back when Care may not use HighLevel, or when the client's texts go through another number", async () => {
    const { s, hl } = await connected({ agents: ["quality"] });
    await post(s, call("HL-C1", { callStatus: "no-answer" }));
    await flush(s.t);
    expect(await tasks(s)).toHaveLength(1);
    expect(hl.sent).toHaveLength(0);

    const other = await connected();
    await other.s.t.run((ctx) => ctx.db.insert("smsConversations", { companyId: other.s.companyId, address: CUSTOMER_PHONE, provider: "native", sender: "+15125550100", owner: { kind: "agents" }, ownerReason: "New conversation.", ownerChangedAt: Date.now(), createdAt: Date.now() }));
    await post(other.s, call("HL-C9", { callStatus: "no-answer" }));
    await flush(other.s.t);
    expect(await tasks(other.s)).toHaveLength(1);
    expect(other.hl.sent).toHaveLength(0);
  });

  it("a call is routed only once HighLevel gives its outcome: pending first, then no-answer", async () => {
    const { s } = await connected();
    await post(s, call("HL-C1", { callStatus: "pending" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ processing: "received" });
    expect(await tasks(s)).toHaveLength(0);
    await post(s, call("HL-C1", { callStatus: "no-answer" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ processing: "routed", callStatus: "no-answer" });
    expect(await tasks(s)).toHaveLength(1);
  });

  it("an answered call opens nothing: a person already spoke with them; it stays as context", async () => {
    const { s } = await connected();
    await post(s, call("HL-C1", { callStatus: "completed", callDuration: 240 }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ processing: "skipped", transcript: "waiting" });
    expect(await tasks(s)).toHaveLength(0);
    expect(await sent(s)).toHaveLength(0);
  });

  it("a voicemail opens a callback task, and HighLevel's own transcription is added to it as an excerpt", async () => {
    const { s, hl } = await connected();
    await post(s, call("HL-V1", { callStatus: "voicemail", callDuration: 25 }));
    await flush(s.t);
    const [task] = await tasks(s);
    expect(task.title).toMatch(/^Voicemail from /);
    expect(task.openQuestion).toContain("Listen to it in HighLevel");
    const connection = (await s.t.run((ctx) => ctx.db.query("highlevelConnections").collect()))[0];
    await s.t.mutation(internal.highlevelSync.syncApply, { connectionId: connection._id, messages: [], transcripts: [{ messageId: "HL-V1", sentences: [{ channel: 1, start: 0, end: 4, text: "Hi, it's about Friday's cleaning, please call me back." }] }] });
    const [after] = await tasks(s);
    expect(after._id).toBe(task._id);
    expect(after.openQuestion).toContain("Friday's cleaning");
    // Only HighLevel's transcription was read: nothing else was asked of HighLevel for it.
    expect(hl.asked).not.toContain("HL-V1");
  });

  it("a person calling back from HighLevel and getting through closes the task and drops a text still waiting; a workflow's call doesn't", async () => {
    const { s, hl } = await connected();
    // Early morning on the company's clock: the text back waits for the end of quiet hours.
    await post(s, call("HL-C1", { callStatus: "no-answer" }));
    await flush(s.t);
    expect((await sent(s))[0]).toMatchObject({ purpose: "missed_call_reply", status: "held" });
    await post(s, callBack("HL-OUT-W", { userId: undefined, source: "workflow" }));
    await flush(s.t);
    expect((await tasks(s))[0].status).toBe("needs_decision");
    await post(s, callBack("HL-OUT-1"));
    await flush(s.t);
    const [task] = await tasks(s);
    expect(task).toMatchObject({ status: "done", outcome: expect.stringContaining("called them back") });
    expect((await sent(s))[0]).toMatchObject({ status: "not_sent", problem: expect.stringContaining("called them back first") });
    expect(hl.sent).toHaveLength(0);
  });

  it("a team member's connected call pauses the agents in that conversation; a workflow's call doesn't", async () => {
    const { s } = await connected();
    const conversation = () => s.t.run((ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first());
    await post(s, callBack("HL-OUT-W", { userId: undefined, source: "workflow" }));
    await flush(s.t);
    expect((await conversation())?.owner.kind ?? "agents").toBe("agents");
    await post(s, callBack("HL-OUT-1"));
    await flush(s.t);
    expect(await conversation()).toMatchObject({ owner: { kind: "external" }, ownerReason: expect.stringContaining("HighLevel") });
    // A call that didn't connect pauses no one.
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation())!._id });
    await post(s, callBack("HL-OUT-2", { callStatus: "no-answer", callDuration: 0 }));
    await flush(s.t);
    expect((await conversation())!.owner.kind).toBe("agents");
  });

  it("an applicant's missed call is Recruiter's task; an unknown number's waits for review", async () => {
    const { s } = await connected();
    const applicant = "+15125550123";
    // Applicants' numbers are kept without the "+" (lib/compliance/recipients.ts).
    await s.t.run((ctx) => ctx.db.insert("applicants", { companyId: s.companyId, name: "Sam Rivera", phone: applicant.slice(1), createdAt: Date.now() }));
    await post(s, call("HL-A1", { from: applicant, contactId: "CT7", callStatus: "no-answer" }));
    await post(s, call("HL-U1", { from: "+15125550147", contactId: "CT9", callStatus: "no-answer" }));
    await flush(s.t);
    const open = await tasks(s);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ agent: "recruiter", title: "Missed call from Sam Rivera" });
    expect(await hlMessage(s, "HL-U1")).toMatchObject({ processing: "held_for_review" });
    // A person's decision releases a recent missed call to the callback task.
    const [contact] = await s.t.run(async (ctx) => (await ctx.db.query("highlevelContacts").collect()).filter((c) => c.contactId === "CT9"));
    await s.as.mutation(api.highlevelContacts.link, { companyId: s.companyId, contact: contact._id, customerId: s.place.customerId });
    await flush(s.t);
    expect(await hlMessage(s, "HL-U1")).toMatchObject({ processing: "routed" });
    expect(await tasks(s)).toHaveLength(2);
  });
});
