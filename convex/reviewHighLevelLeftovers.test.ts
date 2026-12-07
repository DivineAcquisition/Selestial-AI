/**
 * @vitest-environment edge-runtime
 *
 * Platform review (P2-096, P2-097, P3-083, P3-084, P3-085, P3-086, P3-087, P4-096): HighLevel. Requests to HighLevel
 * give up inside the token refresh's hold, a text goes to the number Selestial checked, a call's status only moves
 * forward, the daily check runs, the mirror reaches every matched contact and deal, a released STOP doesn't undo a
 * later START, a plan without Care sends no Care text, and the weekly summary says when a week was busier than it
 * counts. Each test failed before its repair. Real backend (convex-test) with the fake HighLevel from
 * tests/highlevelHarness.ts, or a fake fetcher for the client itself: nothing reaches HighLevel, all credentials are fakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, signed, type FakeHighLevel } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, flush, HOUR, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import crons from "./crons";
import { highLevelClient, HighLevelError, HL_SCOPES, mockHighLevel, refreshTokens } from "./lib/highlevel/client";
import { weeklyDigestData } from "./lib/notify/digest";

const MINUTE = 60_000;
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
const clientText = (id: string, body = "Can we move Thursday's clean to Friday?") => hlEvent({ messageId: id, body, from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}` });
let n = 0;
const call = (id: string, fields: Record<string, unknown> = {}) => hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", messageId: id, body: "", from: CUSTOMER_PHONE, to: LOCATION_NUMBER, webhookId: `wh-${id}-${(n += 1)}`, ...fields });
const activeStops = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("suppressions").collect()).filter((r) => r.companyId === s.companyId && r.channel === "sms" && r.address === CUSTOMER_PHONE && r.liftedAt === undefined));
const connectionRow = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("highlevelConnections").collect())[0]);
const QUIET = { agents: ["quality" as const] };

async function connected(setup: Parameters<typeof connectAndActivate>[1] = {}): Promise<{ s: Setup; hl: FakeHighLevel }> {
  const s = await qualitySetup();
  const hl = fakeHighLevel();
  await connectAndActivate(s, setup);
  return { s, hl };
}

/** Whether the promise has settled after the clock moves on, and how. */
async function after<T>(ms: number, promise: Promise<T>): Promise<{ settled: false } | { settled: true; value?: T; error?: unknown }> {
  let outcome: { settled: false } | { settled: true; value?: T; error?: unknown } = { settled: false };
  promise.then(
    (value) => (outcome = { settled: true, value }),
    (error) => (outcome = { settled: true, error }),
  );
  await vi.advanceTimersByTimeAsync(ms);
  return outcome;
}

const never = () => new Promise<Response>(() => undefined);
const APP = { clientId: "client-fake", clientSecret: "secret-fake", installUrl: "https://marketplace.gohighlevel.com/v2/oauth/chooselocation", version: null };

describe("1. a HighLevel request that never answers", () => {
  // P2-096. Before the repair: no request to HighLevel had a timeout. A token refresh holds the refresh for 30 seconds
  // (convex/highlevel.ts REFRESH_LEASE): one still waiting past that let a second worker spend the same refresh token,
  // and HighLevel refusing the spent one ended the connection ("reconnect"). Now every request gives up well inside
  // the hold, as a failure that is tried again, never as a refusal.
  it("a token refresh gives up inside the 30-second hold, as a failure to retry rather than a refusal", async () => {
    const outcome = await after(20_000, refreshTokens(APP as never, "refresh-1", "https://example.convex.site/oauth/highlevel/callback", "Location", never));
    expect(outcome.settled).toBe(true);
    const error = (outcome as { error?: unknown }).error;
    expect(error).toBeInstanceOf(HighLevelError);
    expect((error as HighLevelError).kind).toBe("unavailable");
  });

  it("a read gives up as unavailable, and a send that got no answer is left uncertain", async () => {
    const api = highLevelClient("access-1", null, never);
    const read = await after(20_000, api.location("LOC1"));
    expect(read.settled).toBe(true);
    expect(((read as { error?: unknown }).error as HighLevelError).kind).toBe("unavailable");
    const sent = await after(20_000, api.sendText("CT1", "Hi", CUSTOMER_PHONE));
    expect(sent).toMatchObject({ settled: true, value: { ok: false, kind: "uncertain" } });
  });
});

describe("2. a call's status seen again", () => {
  // P3-083. Before the repair: a delivery seen again overwrote the call: a late "pending" after "completed" moved the call
  // back and dropped its duration.
  it("never moves an answered call back to pending, and keeps the longer duration", async () => {
    const { s } = await connected(QUIET);
    await post(s, call("HL-C1", { callStatus: "completed", callDuration: 240 }));
    await flush(s.t);
    await post(s, call("HL-C1", { callStatus: "pending", callDuration: 0 }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ callStatus: "completed", callDurationSec: 240 });
    await post(s, call("HL-C1", { callStatus: "completed", callDuration: 30 }));
    await flush(s.t);
    expect(await hlMessage(s, "HL-C1")).toMatchObject({ callStatus: "completed", callDurationSec: 240 });
  });
});

describe("3. the daily check", () => {
  // P3-084. Before the repair: the check ("run after install, on Check again, and daily") was never run daily: a location's
  // new number, name or transcription access was learned only when the Owner pressed Check again.
  it("runs daily for live connections, learns the location's new number, and leaves a passing outage to the sync", async () => {
    const jobs = Object.values((crons as unknown as { crons: Record<string, { name: string; schedule: { type: string } }> }).crons);
    expect(jobs.some((job) => job.name === "highlevel:checkSweep" && job.schedule.type === "daily")).toBe(true);
    const { s, hl } = await connected(QUIET);
    hl.locationPhone = "+15125550123";
    await s.t.mutation(internal.highlevel.checkSweep, {});
    await flush(s.t);
    expect(await connectionRow(s)).toMatchObject({ status: "connected", locationPhone: "+15125550123" });
    hl.down = true;
    await s.t.mutation(internal.highlevel.checkSweep, {});
    await flush(s.t);
    expect((await connectionRow(s)).status).toBe("connected");
  });
});

describe("4. what the mirror reads", () => {
  const STAGES = { new: "S-new", qualifying: "S-qual", quoting: "S-quote" };
  async function ready() {
    const s = await qualitySetup();
    const hl = fakeHighLevel({ scopes: [...HL_SCOPES] });
    await connectAndActivate(s, { agents: ["sales", "dispatch", "quality"] });
    const connectionId = (await connectionRow(s))._id;
    await s.as.mutation(api.highlevelMirror.refreshChoices, { companyId: s.companyId });
    await flush(s.t);
    return { s, hl, connectionId };
  }
  const run = async (s: Setup, connectionId: Id<"highlevelConnections">) => {
    await s.t.action(internal.highlevelMirror.run, { connectionId });
    await flush(s.t);
  };

  // P3-085. Before the repair: the mirror read the connection's first 2,000 HighLevel contacts in any state, so a matched
  // client past them (in HighLevel's id order) was never tagged, and their deals and visits were never written.
  it("a matched client past the first 2,000 HighLevel contacts is still tagged", async () => {
    const { s, hl, connectionId } = await ready();
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 2000; i += 1) await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: `A${String(i).padStart(4, "0")}`, phones: [], emails: [], state: "review", why: "No one in Selestial has this number.", updatedAt: Date.now() });
      await ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT1", phones: [], emails: [], state: "matched", customerId: s.place.customerId, method: "matched_address", updatedAt: Date.now() });
    });
    await s.as.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: false, tags: true });
    await flush(s.t);
    for (let i = 0; i < 6 && !hl.tags.get("CT1"); i += 1) await run(s, connectionId);
    expect([...(hl.tags.get("CT1") ?? [])]).toEqual(["selestial client"]);
  });

  // P3-085. Before the repair: only the 200 most recently updated deals were read: a client's deal updated before 200 busier
  // ones (leads with no HighLevel contact) was never written to the pipeline.
  it("a client's deal behind 200 newer deals is still written to the pipeline", async () => {
    const { s, hl, connectionId } = await ready();
    await s.t.run(async (ctx) => ctx.db.insert("highlevelContacts", { companyId: s.companyId, connectionId, contactId: "CT1", phones: [], emails: [], state: "matched", customerId: s.place.customerId, method: "matched_address", updatedAt: Date.now() }));
    await s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities: true, appointments: false, history: "none", agents: ["sales", "dispatch", "quality"] });
    await s.as.mutation(api.highlevelMirror.saveWrites, { companyId: s.companyId, notes: false, tags: false, pipeline: { id: "PL1", stages: STAGES } });
    await flush(s.t);
    // Between two runs: the client's deal, then 200 leads Sales worked on after it.
    vi.setSystemTime(Date.now() + MINUTE);
    await s.t.run(async (ctx) => {
      const at = Date.now();
      await ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: "Dana Whitfield", segment: "residential", customerId: s.place.customerId, stage: "new", followUps: "on", estimateCents: 18000, createdAt: at, updatedAt: at });
      for (let i = 1; i <= 200; i += 1) await ctx.db.insert("salesOpportunities", { companyId: s.companyId, title: `Lead ${i}`, segment: "residential", stage: "new", followUps: "on", createdAt: at + i * 1000, updatedAt: at + i * 1000 });
    });
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    for (let i = 0; i < 4; i += 1) await run(s, connectionId);
    expect([...hl.opportunities.values()].map((o) => o.name)).toEqual(["Dana Whitfield"]);
  });
});

describe("5. a held STOP released by a person", () => {
  // P3-086. Before the repair: a held STOP released within a day went through the router again and re-applied the STOP,
  // although the person had already texted START since.
  it("isn't applied again when the person texted START since", async () => {
    const { s } = await connected(QUIET);
    await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...mine } = (await ctx.db.get(s.place.customerId))!;
      void _id;
      void _creationTime;
      await ctx.db.insert("customers", { ...mine, name: "Sam Rivera", createdAt: Date.now() });
    });
    expect(await post(s, clientText("HL-STOP", "STOP"))).toBe(200);
    await flush(s.t);
    expect(await hlMessage(s, "HL-STOP")).toMatchObject({ processing: "held_for_review" });
    expect(await activeStops(s)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from: CUSTOMER_PHONE, body: "START", receivedAt: Date.now() });
    await flush(s.t);
    expect(await activeStops(s)).toHaveLength(0);
    vi.setSystemTime(Date.now() + HOUR);
    const contact = await s.t.run(async (ctx) => (await ctx.db.query("highlevelContacts").collect()).find((c) => c.contactId === "CT1")!);
    await s.as.mutation(api.highlevelContacts.link, { companyId: s.companyId, contact: contact._id, customerId: s.place.customerId });
    await flush(s.t);
    expect(await activeStops(s)).toHaveLength(0);
  });
});

describe("6. a missed call on a plan without Care", () => {
  // P3-087. Before the repair: the HighLevel setup's agents were the only gate: on a plan without Care, a client's missed call
  // still sent Care's "we'll call you back" text and the call's record said it was handed to Care.
  it("sends no Care text and doesn't record the call as handed to Care", async () => {
    const { s, hl } = await connected();
    await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "recruiter" }));
    vi.setSystemTime(Date.now() + 6 * HOUR);
    expect(await post(s, call("HL-C1", { callStatus: "no-answer" }))).toBe(200);
    await flush(s.t);
    const row = await hlMessage(s, "HL-C1");
    expect(row).toMatchObject({ processing: "routed" });
    expect(row!.routedTo).not.toContain("customer-care");
    expect(hl.sent).toHaveLength(0);
    const texts = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((m) => m.to === CUSTOMER_PHONE && m.purpose === "missed_call_reply"));
    expect(texts).toHaveLength(0);
  });
});

describe("7. which number a text goes to", () => {
  // P2-097. Before the repair: a text through HighLevel named only the contact, so HighLevel chose the number: for a contact
  // whose main phone isn't the number in the conversation, not the number Selestial checked consent and STOP for.
  it("names the number Selestial checked as toNumber", async () => {
    const { s, hl } = await connected(QUIET);
    hl.contacts.set("CT1", { phones: ["+15550108888", CUSTOMER_PHONE], emails: [] });
    const asked: unknown[][] = [];
    const fake = mockHighLevel.api!;
    const original = fake.sendText.bind(fake);
    fake.sendText = (...args: Parameters<typeof original>) => {
      asked.push(args);
      return original(...args);
    };
    await post(s, clientText("HL-IN1"));
    await flush(s.t);
    const conversation = await s.t.run(async (ctx) => ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", CUSTOMER_PHONE)).first());
    await s.as.mutation(api.smsConversations.reply, { companyId: s.companyId, conversationId: conversation!._id, body: "Friday at 9 works.", clientKey: "key-review-hl-7" });
    await flush(s.t);
    expect(hl.sent).toHaveLength(1);
    expect(asked).toEqual([["CT1", "Friday at 9 works.", CUSTOMER_PHONE]]);
  });

  it("puts toNumber in the request, beside the contact, with no sender chosen", async () => {
    const bodies: Record<string, unknown>[] = [];
    const recording = async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ messageId: "M1", conversationId: "CV1" }), { status: 200 });
    };
    const sent = await highLevelClient("access-1", null, recording).sendText("CT1", "Hi", CUSTOMER_PHONE);
    expect(sent).toMatchObject({ ok: true, messageId: "M1" });
    expect(bodies).toEqual([{ type: "SMS", contactId: "CT1", message: "Hi", toNumber: CUSTOMER_PHONE }]);
  });
  it("asks for the message export with ISO 8601 dates, as HighLevel requires", async () => {
    const urls: string[] = [];
    const recording = async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ messages: [], nextCursor: null }), { status: 200 });
    };
    await highLevelClient("access-1", null, recording).exportMessages("LOC1", { from: Date.UTC(2026, 11, 1), to: Date.UTC(2026, 11, 7, 12) });
    const query = new URL(urls[0]).searchParams;
    expect(query.get("startDate")).toBe("2026-12-01T00:00:00.000Z");
    expect(query.get("endDate")).toBe("2026-12-07T12:00:00.000Z");
  });
});

describe("8. the weekly summary", () => {
  // P4-096. Before the repair: the summary read at most 5,000 of the week's HighLevel messages and stated what it
  // counted as the week's totals ("5000 messages and calls came in"), with nothing to say the week was busier.
  it("on a week past what it counts, says the counts are a floor rather than stating them as the week's totals", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s, { agents: ["quality"] });
    vi.setSystemTime(Date.now() + 6 * HOUR);
    const weekStart = Date.now() - 100 * HOUR;
    const [connection] = await s.t.run((ctx) => ctx.db.query("highlevelConnections").collect());
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 5200; i += 1) {
        await ctx.db.insert("highlevelMessages", { companyId: s.companyId, connectionId: connection._id, locationId: connection.locationId, messageId: `BUSY-${i}`, channel: "sms", direction: "incoming", origin: "contact", occurredAt: weekStart + i * 60_000, ingestedAt: weekStart + i * 60_000, counterpart: "+15125550100", body: "Hi", transcript: "not_applicable", historical: false, processing: "received", routedTo: [] });
      }
    });
    const data = await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId)) as Doc<"companies">;
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner") as Doc<"members">;
      return weeklyDigestData(ctx, company, member, weekStart);
    });
    const section = data.sections.find((row) => row.heading === "HighLevel");
    expect(section?.summary).toMatch(/^5,000 or more messages and calls came in/);
  }, 60_000);
});
