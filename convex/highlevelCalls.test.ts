/**
 * @vitest-environment edge-runtime
 *
 * Calls through a company's HighLevel phone system (lib/highlevel/ingest.ts `routeCall`), against the real backend
 * (convex-test) with a fake HighLevel (tests/highlevelHarness.ts). Mocked: nothing reaches HighLevel, nothing is sent,
 * and no recording is fetched. Call statuses follow HighLevel's v2 spec as checked on December 3, 2026.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, flush, qualitySetup } from "../tests/qualityHarness";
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

async function connected() {
  const s = await qualitySetup();
  const hl = fakeHighLevel();
  await connectAndActivate(s);
  return { s, hl };
}

describe("Calls through HighLevel", () => {
  it("a client's missed call becomes one callback task for a person; no agent answers it", async () => {
    const { s } = await connected();
    expect(await post(s, call("HL-C1", { callStatus: "no-answer" }))).toBe(200);
    await post(s, call("HL-C2", { callStatus: "busy" }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ channel: "call", processing: "routed", routedTo: [] });
    const open = await tasks(s);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ agent: "customer-care", status: "needs_decision" });
    expect(open[0].title).toMatch(/^Missed call from /);
    expect(await sent(s)).toHaveLength(0);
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

  it("a person calling back from HighLevel and getting through closes the task; a workflow's call doesn't", async () => {
    const { s } = await connected();
    await post(s, call("HL-C1", { callStatus: "no-answer" }));
    await flush(s.t);
    await post(s, callBack("HL-OUT-W", { userId: undefined, source: "workflow" }));
    await flush(s.t);
    expect((await tasks(s))[0].status).toBe("needs_decision");
    await post(s, callBack("HL-OUT-1"));
    await flush(s.t);
    const [task] = await tasks(s);
    expect(task).toMatchObject({ status: "done", outcome: expect.stringContaining("called them back") });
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
