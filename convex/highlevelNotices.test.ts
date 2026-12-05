/**
 * @vitest-environment edge-runtime
 *
 * What the people running the company are told at once about HighLevel, and what waits for the weekly summary
 * (lib/notify/fromEvents.ts, lib/notify/compose.ts, lib/notify/digest.ts), against the real backend (convex-test) with a
 * fake HighLevel (tests/highlevelHarness.ts). Mocked: nothing reaches HighLevel, and notices go to the test mail provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, flush, HOUR, qualitySetup } from "../tests/qualityHarness";
import type { Doc } from "./_generated/dataModel";
import { composeNotice } from "./lib/notify/compose";
import { weeklyDigestData } from "./lib/notify/digest";

const LOCATION_NUMBER = "+15125550199";
let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
  // A sending address, so notices are composed in full. Nothing is sent: no provider is called here.
  vi.stubEnv("EMAIL_FROM", "Selestial <team@mail.selestial.io>");
});
afterEach(() => {
  vi.unstubAllEnvs();
  env.undo();
  undoDispatch();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;
const clientText = (id: string, body: string) => hlEvent({ messageId: id, body, from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}` });
/** The notices planned for one event, each composed as it would be sent now: its subject and text, or why it wouldn't go. */
const notices = (s: Setup, event: string) =>
  s.t.run(async (ctx) => {
    const out = [];
    for (const row of (await ctx.db.query("messages").collect()).filter((m) => m.notice?.event === event)) {
      const composed = await composeNotice(ctx, row, Date.now());
      out.push(composed.ok ? { subject: composed.email.subject, text: composed.email.text } : { subject: null, text: composed.problem });
    }
    return out;
  });

async function connected(setup: Parameters<typeof connectAndActivate>[1] = {}) {
  const s = await qualitySetup();
  const hl = fakeHighLevel();
  await connectAndActivate(s, setup);
  // Midday on the company's clock: notices that wait out the night go at once.
  vi.setSystemTime(Date.now() + 6 * HOUR);
  return { s, hl };
}

describe("Notices about HighLevel", () => {
  it("an uninstall in HighLevel tells the Owner once, with what stops and what keeps working", async () => {
    const { s } = await connected();
    expect(await post(s, JSON.stringify({ type: "UNINSTALL", appId: "APP1", locationId: "LOC1", webhookId: "wh-u1" }))).toBe(200);
    await post(s, JSON.stringify({ type: "UNINSTALL", appId: "APP1", locationId: "LOC1", webhookId: "wh-u2" }));
    await flush(s.t);
    const sent = await notices(s, "highlevel_attention");
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("The Selestial app was removed in HighLevel");
    expect(sent[0].text).toMatch(/Your HighLevel inbox and its workflows keep working/);
  });

  it("HighLevel refusing access tells the Owner; a connection fixed before the notice goes sends nothing", async () => {
    const { s } = await connected({ agents: ["quality"] });
    const [connection] = await s.t.run((ctx) => ctx.db.query("highlevelConnections").collect());
    await s.t.run(async (ctx) => {
      const { markReconnect } = await import("./highlevel");
      await markReconnect(ctx, connection._id, "HighLevel ended Selestial's access. Reconnect HighLevel.");
    });
    await flush(s.t);
    expect((await notices(s, "highlevel_attention")).map((m) => m.subject)).toEqual(["HighLevel needs reconnecting"]);

    // A second problem the same day is the same notice, and once HighLevel is connected again it isn't sent.
    await s.t.run(async (ctx) => {
      await ctx.db.patch(connection._id, { status: "connected", problem: undefined });
      const { markReconnect } = await import("./highlevel");
      await markReconnect(ctx, connection._id, "Again.");
    });
    await flush(s.t);
    expect(await notices(s, "highlevel_attention")).toHaveLength(1);
    await s.t.run((ctx) => ctx.db.patch(connection._id, { status: "connected", problem: undefined }));
    expect((await notices(s, "highlevel_attention"))[0]).toMatchObject({ subject: null, text: expect.stringMatching(/connected again/) });
  });

  it("a client asking through HighLevel to cancel or move a visit is told at once; a question about the visit is not", async () => {
    const { s } = await connected();
    await post(s, clientText("HL-1", "Please cancel my cleaning next week."));
    await flush(s.t);
    const cancel = await notices(s, "highlevel_request");
    expect(cancel).toHaveLength(1);
    expect(cancel[0].subject).toBe("A client asked through HighLevel to cancel");
    // What the client wrote stays on the request, never in the email.
    expect(cancel[0].text).not.toMatch(/next week/);

    vi.setSystemTime(Date.now() + 13 * HOUR);
    await post(s, clientText("HL-2", "What time are you coming on Friday?"));
    await flush(s.t);
    expect(await notices(s, "highlevel_request")).toHaveLength(1);
  });

  it("the same request by Selestial's own number isn't a HighLevel notice", async () => {
    const s = await qualitySetup();
    vi.setSystemTime(Date.now() + 6 * HOUR);
    const request = await s.t.run(async (ctx) => {
      const { receive } = await import("./lib/clientCare/intake");
      return receive(ctx, { companyId: s.companyId, channel: "sms", from: CUSTOMER_PHONE, text: "Please cancel my cleaning next week.", receivedAt: Date.now(), providerKey: "telnyx:e1" });
    });
    expect(request.taken).toBe(true);
    await flush(s.t);
    expect(await s.t.run((ctx) => ctx.db.query("careRequests").collect())).toHaveLength(1);
    expect(await notices(s, "highlevel_request")).toHaveLength(0);
  });

  it("the weekly summary counts what came in through HighLevel, and leaves history out", async () => {
    const { s } = await connected({ agents: ["quality"] });
    const weekStart = Date.now() - 2 * HOUR;
    await post(s, clientText("HL-1", "Hi there"));
    await post(s, hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", messageId: "HL-C1", body: "", from: CUSTOMER_PHONE, to: LOCATION_NUMBER, callStatus: "no-answer", webhookId: "wh-c1" }));
    await post(s, hlEvent({ type: "OutboundMessage", direction: "outbound", messageId: "HL-T1", body: "On it.", from: LOCATION_NUMBER, to: CUSTOMER_PHONE, userId: "USER1", webhookId: "wh-t1" }));
    await post(s, hlEvent({ messageId: "HL-X1", body: "Who is this?", from: "+15125557777", to: LOCATION_NUMBER, contactId: "CT-STRANGER", webhookId: "wh-x1" }));
    await flush(s.t);
    const data = await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId)) as Doc<"companies">;
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner") as Doc<"members">;
      return weeklyDigestData(ctx, company, member, weekStart);
    });
    const section = data.sections.find((row) => row.heading === "HighLevel");
    expect(section?.summary).toMatch(/^3 messages and calls came in; agents were handed 1\./);
    expect(section?.summary).toMatch(/Your team answered 1 time in HighLevel\./);
    expect(section?.summary).toMatch(/1 missed call or voicemail got a callback task\./);
    expect(section?.items[0]?.label).toBe("1 contact matches no one yet");

    // A company without HighLevel has no such section.
    const other = await qualitySetup();
    const plain = await other.t.run(async (ctx) => {
      const company = (await ctx.db.get(other.companyId)) as Doc<"companies">;
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === other.companyId) as Doc<"members">;
      return weeklyDigestData(ctx, company, member, weekStart);
    });
    expect(plain.sections.map((row) => row.heading)).not.toContain("HighLevel");
  });
});
