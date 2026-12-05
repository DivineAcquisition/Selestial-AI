/**
 * @vitest-environment edge-runtime
 *
 * One company's HighLevel from install to uninstall, in one run, against the real backend (convex-test) with a fake
 * HighLevel (tests/highlevelHarness.ts). Each step is tested on its own elsewhere (highlevel*.test.ts); this checks
 * they hold together: what one step leaves behind is what the next one reads. Mocked: nothing reaches HighLevel, no
 * real message is sent, and notices are composed, never sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { fakeHighLevel, highLevelEnv, hlEvent, install, signed } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, flush, HOUR, qualitySetup } from "../tests/qualityHarness";
import { api } from "./_generated/api";
import { composeNotice } from "./lib/notify/compose";

const LOCATION_NUMBER = "+15125550199";
let undoDispatch: () => void;
let env: Awaited<ReturnType<typeof highLevelEnv>>;

beforeEach(async () => {
  undoDispatch = dispatchTestEnv();
  env = await highLevelEnv();
  vi.stubEnv("EMAIL_FROM", "Selestial <team@mail.selestial.io>");
});
afterEach(() => {
  vi.unstubAllEnvs();
  env.undo();
  undoDispatch();
});

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;
const fromClient = (id: string, body: string) => hlEvent({ messageId: id, body, from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}` });
const fromTeam = (id: string, body: string) => hlEvent({ type: "OutboundMessage", direction: "outbound", messageId: id, body, from: LOCATION_NUMBER, to: CUSTOMER_PHONE, userId: "USER1", source: "app", webhookId: `wh-${id}` });
const call = (id: string, fields: Record<string, unknown>) => hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", messageId: id, body: "", from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}`, ...fields });
const toClient = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.to === CUSTOMER_PHONE));
const conversation = (s: Setup) => s.t.run((ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first());
const subjects = (s: Setup, event: string) =>
  s.t.run(async (ctx) => {
    const out: (string | null)[] = [];
    for (const row of (await ctx.db.query("messages").collect()).filter((m) => m.notice?.event === event)) {
      const composed = await composeNotice(ctx, row, Date.now());
      out.push(composed.ok ? composed.email.subject : null);
    }
    return out;
  });

describe("HighLevel from install to uninstall", () => {
  it("connects, is read only once turned on, answers through HighLevel, steps back for a person, and stops cleanly", async () => {
    const s = await qualitySetup();
    const hl = fakeHighLevel();
    vi.setSystemTime(Date.now() + 6 * HOUR);

    // 1. Installed but not turned on: a text is kept for later, and no agent answers.
    await install(s);
    expect(await post(s, fromClient("HL-0", "Hello?"))).toBe(200);
    await flush(s.t);
    expect(await toClient(s)).toHaveLength(0);
    expect(await s.t.run((ctx) => ctx.db.query("careRequests").collect())).toHaveLength(0);

    // 2. The Owner chooses the agents and turns it on. Care answers the next text in the same HighLevel conversation.
    await s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities: false, appointments: false, history: "none", agents: ["sales", "dispatch", "customer-care", "quality", "retention", "recruiter"] });
    await s.as.mutation(api.highlevel.activate, { companyId: s.companyId });
    await flush(s.t);
    await post(s, fromClient("HL-1", "Can we move Thursday's clean to Friday?"));
    await flush(s.t);
    expect(await conversation(s)).toMatchObject({ provider: "highlevel", owner: { kind: "agents" } });
    const first = await toClient(s);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ provider: "highlevel", status: "sent" });
    expect(hl.sent).toHaveLength(1);
    // The Owner and Managers were told at once: the client asked through HighLevel to move a visit.
    expect(await subjects(s, "highlevel_request")).toContain("A client asked through HighLevel to move a visit");

    // 3. A team member answers in HighLevel: the agents step back, and the client's next text gets no agent reply.
    await post(s, fromTeam("HL-T1", "Friday works, I'll confirm the time shortly."));
    await flush(s.t);
    expect((await conversation(s))!.owner.kind).toBe("external");
    await post(s, fromClient("HL-2", "Thanks! Morning if possible."));
    await flush(s.t);
    expect(hl.sent).toHaveLength(1);

    // 4. Handed back to the agents. A missed call becomes a callback task; the team calling back closes it.
    await s.as.mutation(api.smsConversations.returnToAgents, { companyId: s.companyId, conversationId: (await conversation(s))!._id });
    await post(s, call("HL-C1", { callStatus: "no-answer" }));
    await flush(s.t);
    const callback = () => s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((t) => t.key?.startsWith("highlevel.call:")));
    expect((await callback())?.status).toBe("needs_decision");
    await post(s, call("HL-C2", { type: "OutboundMessage", direction: "outbound", from: LOCATION_NUMBER, to: CUSTOMER_PHONE, userId: "USER1", callStatus: "completed", callDuration: 60 }));
    await flush(s.t);
    expect((await callback())?.status).toBe("done");

    // Every send went through HighLevel, was recorded once, and nothing was charged.
    const sentRows = (await toClient(s)).filter((m) => m.status === "sent");
    expect(sentRows.every((m) => m.provider === "highlevel")).toBe(true);
    expect(sentRows).toHaveLength(hl.sent.length);
    expect(await s.t.run((ctx) => ctx.db.query("messagingCharges").collect())).toHaveLength(0);

    // 5. Removed in HighLevel: the tokens are forgotten, the Owner is told once, and later events start nothing.
    await post(s, JSON.stringify({ type: "UNINSTALL", appId: "APP1", locationId: "LOC1", webhookId: "wh-u1" }));
    await flush(s.t);
    expect(await s.t.run((ctx) => ctx.db.query("highlevelCredentials").collect())).toEqual([]);
    expect(await subjects(s, "highlevel_attention")).toEqual(["The Selestial app was removed in HighLevel"]);
    const before = hl.sent.length;
    await post(s, fromClient("HL-3", "Hello again"));
    await flush(s.t);
    expect(hl.sent).toHaveLength(before);
  });
});
