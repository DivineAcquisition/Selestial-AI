/**
 * @vitest-environment edge-runtime
 *
 * A cleaning company's own HighLevel, connected once and shared by its agents (convex/highlevel.ts), against the real
 * backend (convex-test) with a fake HighLevel (tests/highlevelHarness.ts). Mocked: nothing reaches HighLevel, and
 * no live sub-account has been used. The API shapes follow HighLevel's v2 specs as checked on December 3, 2026.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { addMember, company, loseJob, sweepAfter } from "../tests/harness";
import { connectAndActivate, fakeHighLevel, highLevelEnv, hlEvent, install, signed } from "../tests/highlevelHarness";
import { CUSTOMER_PHONE, DAY, flush, JOB_START, qualitySetup } from "../tests/qualityHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { HighLevelError, highLevelRedirect, mockHighLevel } from "./lib/highlevel/client";
import { seal, unseal } from "./lib/recruiter/secrets";

const MINUTE = 60_000;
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

const CHECKLIST = [
  { label: "Clean the shower", state: "done" as const },
  { label: "Wipe kitchen counters", state: "done" as const },
];

type Setup = Awaited<ReturnType<typeof qualitySetup>>;
const connections = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelConnections").collect());
const credentials = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelCredentials").collect());
const hlMessages = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelMessages").collect());
const hlContacts = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelContacts").collect());
const post = async (s: Setup, body: string) => (await s.t.fetch("/webhooks/highlevel", await signed(env.pair, body))).status;

describe("Connecting HighLevel", () => {
  it("installs with a one-time state, seals the tokens, and is connected only after the location answers", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    const { url, back, state } = await install(s);
    const target = new URL(url);
    // HighLevel refuses a redirect URL containing "highlevel".
    expect(target.searchParams.get("redirect_uri")).toBe("https://example.convex.site/oauth/crm/callback");
    expect(target.searchParams.get("scope")).toContain("conversations/message.write");
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toContain("/app/settings/connected-apps/highlevel?highlevel=installed");
    const [connection] = await connections(s);
    expect(connection).toMatchObject({ companyId: s.companyId, locationId: "LOC1", locationName: "Sparkle Cleaning", status: "connected" });
    expect(connection.capabilities).toMatchObject({ messages: "available", contacts: "available", transcripts: "unknown", opportunities: "not_used", appointments: "not_used", send: "available" });
    expect(connection.setup.activatedAt).toBeUndefined();
    const [credential] = await credentials(s);
    expect(credential.sealedRefresh).not.toContain("refresh-");
    expect(credential.sealedAccess).not.toContain("access-");
    // The connection itself carries no token.
    expect(JSON.stringify(connection)).not.toMatch(/access-|refresh-/);
    // A used state opens nothing a second time.
    const again = await s.t.fetch(`/oauth/highlevel/callback?code=x&state=${encodeURIComponent(state)}`, { method: "GET" });
    expect(again.headers.get("location")).toContain("highlevel=expired");
  });

  it("asks for an agency's token when HighLevel refuses an agency install's code as a sub-account's", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.agencyLocations = ["LOC-A"];
    fake.agencyNames = { "LOC-A": "Sparkle North" };
    const answer = mockHighLevel.tokens!;
    const asked: string[] = [];
    mockHighLevel.tokens = (grant, value, userType) => {
      if (grant === "authorization_code") asked.push(userType);
      // HighLevel's answer to a Company code asked for as Location.
      if (grant === "authorization_code" && value === "agency-code" && userType === "Location") throw new HighLevelError("unauthorized", "refused");
      return answer(grant, value, userType);
    };
    const { back } = await install(s, "agency-code");
    expect(asked).toEqual(["Location", "Company"]);
    expect(back.headers.get("location")).toContain("highlevel=installed");
    const [connection] = await connections(s);
    expect(connection).toMatchObject({ companyId: s.companyId, locationId: "LOC-A" });
  });

  it("takes its events at /webhooks/crm and the redirect from HIGHLEVEL_REDIRECT_URI on Selestial's own domain", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s);
    expect((await s.t.fetch("/webhooks/crm", await signed(env.pair, hlEvent({ body: "Hi", from: CUSTOMER_PHONE, messageId: "HL-CRM" })))).status).toBe(200);
    expect((await s.t.fetch("/webhooks/crm", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(401);
    expect(highLevelRedirect({ HIGHLEVEL_REDIRECT_URI: "https://app.selestial.io/oauth/crm/callback", CONVEX_SITE_URL: "https://x.convex.site" })).toBe("https://app.selestial.io/oauth/crm/callback");
    expect(highLevelRedirect({ HIGHLEVEL_REDIRECT_URI: "https://evil.example/elsewhere", CONVEX_SITE_URL: "https://x.convex.site" })).toBe("https://x.convex.site/oauth/crm/callback");
  });

  it("isn't connected when HighLevel won't open the location", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.hideLocation = true;
    await install(s);
    const [connection] = await connections(s);
    expect(connection.status).toBe("needs_attention");
    expect(connection.problem).toMatch(/didn't let Selestial open/);
  });

  it("is not available until the app is configured; an agency install naming no sub-account connects nothing; one location, one company", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.agencyLocations = [];
    const { back } = await install(s, "agency-code");
    expect(back.headers.get("location")).toContain("highlevel=choose_location");
    expect(await connections(s)).toEqual([]);
    await install(s);
    const member = (await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)))!;
    const other = await s.t.run(async (ctx) => ctx.db.insert("companies", { name: "Other", timezone: "America/Chicago", pausedAgents: [], createdBy: "user-other", createdAt: 0 } as never));
    expect(await s.t.mutation(internal.highlevel.installed, { companyId: other, memberId: member._id, locationId: "LOC1", scopes: [], refreshToken: "r", accessToken: "a", accessExpiresAt: Date.now() + DAY })).toBe("location_in_use");
    expect(await s.t.mutation(internal.highlevel.installed, { companyId: s.companyId, memberId: member._id, locationId: "LOC2", scopes: [], refreshToken: "r", accessToken: "a", accessExpiresAt: Date.now() + DAY })).toBe("different_location");
    delete process.env.HIGHLEVEL_CLIENT_ID;
    await expect(s.as.mutation(api.highlevel.start, { companyId: s.companyId })).rejects.toThrow(/isn't available/);
  });

  it("reads nothing before the Owner activates, and only an Owner configures it", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s);
    expect(await post(s, hlEvent({ body: "Hi, can you come Tuesday?", from: CUSTOMER_PHONE, messageId: "HL-0" }))).toBe(200);
    await flush(s.t);
    expect(await hlMessages(s)).toEqual([]);
    const office = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    await expect(office.mutation(api.highlevel.activate, { companyId: s.companyId })).rejects.toThrow();
    await expect(office.mutation(api.highlevel.disconnect, { companyId: s.companyId })).rejects.toThrow();
  });
});

describe("Installs started from HighLevel's Marketplace", () => {
  const fromMarketplace = async (s: Setup, query = "code=the-code") => {
    const back = await s.t.fetch(`/oauth/highlevel/callback?${query}`, { method: "GET" });
    await flush(s.t);
    return back.headers.get("location") ?? "";
  };
  const pending = (s: Setup) => s.t.run(async (ctx) => ctx.db.query("highlevelPendingInstalls").collect());

  it("holds the install sealed until the Owner confirms it for their company; one use", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    const to = await fromMarketplace(s);
    expect(to).toContain("/app/settings/connected-apps/highlevel?highlevel=confirm&claim=");
    const claim = new URL(to, "https://app.test").searchParams.get("claim")!;
    // Nothing is connected for anyone yet, and the held tokens are sealed.
    expect(await connections(s)).toEqual([]);
    const [held] = await pending(s);
    expect(held).toMatchObject({ locationId: "LOC1", locationName: "Sparkle Cleaning" });
    expect(JSON.stringify(held)).not.toMatch(/access-|refresh-/);
    expect(held.claimHash).not.toBe(claim);
    expect(await s.as.query(api.highlevel.pendingInstall, { companyId: s.companyId, claim })).toEqual({ locationName: "Sparkle Cleaning", canConfirm: true, alreadyConnected: false });
    expect(await s.as.query(api.highlevel.pendingInstall, { companyId: s.companyId, claim: "not-it" })).toBeNull();
    // A manager sees it but can't confirm it.
    const manager = await addMember(s.t, s.as, s.companyId, "manager-1", "manager");
    expect(await manager.query(api.highlevel.pendingInstall, { companyId: s.companyId, claim })).toMatchObject({ canConfirm: false });
    await expect(manager.mutation(api.highlevel.claimInstall, { companyId: s.companyId, claim })).rejects.toThrow();
    expect(await s.as.mutation(api.highlevel.claimInstall, { companyId: s.companyId, claim })).toBe("installed");
    await flush(s.t);
    const [connection] = await connections(s);
    expect(connection).toMatchObject({ companyId: s.companyId, locationId: "LOC1", status: "connected" });
    // Connected exactly as an install from Selestial: not turned on until the Owner does.
    expect(connection.setup.activatedAt).toBeUndefined();
    expect(await pending(s)).toEqual([]);
    expect(await s.as.mutation(api.highlevel.claimInstall, { companyId: s.companyId, claim })).toBe("expired");
  });

  it("says plainly when access was declined or no sub-account was named, and holds nothing", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    fake.agencyLocations = [];
    expect(await fromMarketplace(s, "error=access_denied")).toContain("highlevel=declined");
    expect(await fromMarketplace(s, "code=agency-code")).toContain("highlevel=choose_location");
    expect(await fromMarketplace(s, "")).toContain("highlevel=failed");
    expect(await pending(s)).toEqual([]);
  });

  it("an installed sub-account installed again from HighLevel only renews its tokens and stays with its company", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const [before] = await credentials(s);
    const to = await fromMarketplace(s);
    expect(to).toContain("highlevel=reconnected");
    expect(to).not.toContain("claim=");
    expect(await pending(s)).toEqual([]);
    const [connection] = await connections(s);
    expect(connection.companyId).toBe(s.companyId);
    expect(connection.setup.activatedAt).toBeDefined();
    const [after] = await credentials(s);
    expect(after.generation).toBe(before.generation + 1);
  });

  it("expires after an hour, and can't take a company's place on another sub-account", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    const claim = new URL(await fromMarketplace(s), "https://app.test").searchParams.get("claim")!;
    // This company already uses another sub-account: the install is kept for the right company's Owner.
    const member = (await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)))!;
    await s.t.mutation(internal.highlevel.installed, { companyId: s.companyId, memberId: member._id, locationId: "LOC2", scopes: [], refreshToken: "r", accessToken: "a", accessExpiresAt: Date.now() + DAY });
    expect(await s.as.query(api.highlevel.pendingInstall, { companyId: s.companyId, claim })).toMatchObject({ alreadyConnected: true });
    expect(await s.as.mutation(api.highlevel.claimInstall, { companyId: s.companyId, claim })).toBe("different_location");
    expect(await pending(s)).toHaveLength(1);
    await s.t.run(async (ctx) => {
      for (const row of await ctx.db.query("highlevelPendingInstalls").collect()) await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
    });
    expect(await s.as.query(api.highlevel.pendingInstall, { companyId: s.companyId, claim })).toBeNull();
    expect(await s.as.mutation(api.highlevel.claimInstall, { companyId: s.companyId, claim })).toBe("expired");
    expect((await connections(s)).map((c) => c.locationId)).toEqual(["LOC2"]);
  });
});

describe("Tokens", () => {
  it("lets one worker refresh at a time and never stores tokens over a newer generation", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await install(s);
    const [connection] = await connections(s);
    const [credential] = await credentials(s);
    await s.t.run(async (ctx) => ctx.db.patch(credential._id, { accessExpiresAt: Date.now() - 1 }));
    const first = await s.t.mutation(internal.highlevel.claimToken, { connectionId: connection._id });
    const second = await s.t.mutation(internal.highlevel.claimToken, { connectionId: connection._id });
    expect(first.kind).toBe("refresh");
    expect(second.kind).toBe("wait");
    const generation = first.kind === "refresh" ? first.generation : -1;
    const store = { connectionId: connection._id, generation, refreshToken: "refresh-new", accessToken: "access-new", accessExpiresAt: Date.now() + DAY };
    expect(await s.t.mutation(internal.highlevel.storeRotated, store)).toBe(true);
    // A late worker holding the old generation changes nothing.
    expect(await s.t.mutation(internal.highlevel.storeRotated, { ...store, refreshToken: "refresh-stale" })).toBe(false);
    const after = (await credentials(s))[0];
    expect(await unseal(after.sealedRefresh, connection._id)).toBe("refresh-new");
    expect(after.refreshingUntil).toBeUndefined();
    expect((await s.t.mutation(internal.highlevel.claimToken, { connectionId: connection._id })).kind).toBe("access");
  });

  it("an expired lease can be taken over, and a refused refresh asks the Owner to reconnect", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await connectAndActivate(s);
    const [connection] = await connections(s);
    const [credential] = await credentials(s);
    await s.t.run(async (ctx) => ctx.db.patch(credential._id, { accessExpiresAt: Date.now() - 1, refreshingUntil: Date.now() - 1 }));
    expect((await s.t.mutation(internal.highlevel.claimToken, { connectionId: connection._id })).kind).toBe("refresh");
    await s.t.run(async (ctx) => ctx.db.patch(credential._id, { refreshingUntil: undefined }));
    fake.refuse = true;
    await s.t.action(internal.highlevelSync.sync, { connectionId: connection._id });
    const after = (await connections(s))[0];
    expect(after.status).toBe("reconnect_required");
    expect(await credentials(s)).toEqual([]);
  });
});

describe("Messages", () => {
  it("accepts only signed notices, once each, records where a message came from, and Quality reads it against the visit", async () => {
    const s = await qualitySetup();
    await s.trustRequests();
    const jobId = await s.submitted({ checklist: CHECKLIST, after: 3 });
    fakeHighLevel();
    await connectAndActivate(s, { agents: ["quality"] });
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    vi.setSystemTime(JOB_START + DAY);
    const body = hlEvent({ body: "The shower was not cleaned yesterday and it's still dirty.", from: CUSTOMER_PHONE, to: "+15125550199", webhookId: "wh-1", messageId: "HL-M1" });
    expect((await s.t.fetch("/webhooks/highlevel", { method: "POST", headers: { "content-type": "application/json" }, body })).status).toBe(401);
    expect((await s.t.fetch("/webhooks/highlevel", { ...(await signed(env.pair, body)), body: body.replace("dirty", "fine") })).status).toBe(401);
    expect(await post(s, body)).toBe(200);
    expect(await post(s, body)).toBe(200);
    // The same message by another delivery (a sync) is still one message.
    expect(await post(s, body.replace("wh-1", "wh-2"))).toBe(200);
    await flush(s.t);
    const [row] = await hlMessages(s);
    expect(await hlMessages(s)).toHaveLength(1);
    expect(row).toMatchObject({ channel: "sms", direction: "incoming", origin: "contact", historical: false, processing: "routed", customerId: s.place.customerId, contactId: "CT1" });
    const comms = await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect());
    expect(comms).toHaveLength(1);
    expect(comms[0]).toMatchObject({ provider: "highlevel", jobId });
    expect(row.qualityCommId).toBe(comms[0]._id);
    const [qcase] = await s.qcases();
    expect(qcase).toMatchObject({ jobId, origin: "sms" });
  });

  it("tells a HighLevel user's reply and a workflow's send apart, and never guesses", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const out = (fields: Record<string, unknown>) => hlEvent({ type: "OutboundMessage", direction: "outbound", to: CUSTOMER_PHONE, body: "See you Tuesday", ...fields });
    await post(s, out({ messageId: "HL-U", userId: "USER1", source: "app" }));
    await post(s, out({ messageId: "HL-W", source: "workflow" }));
    await post(s, out({ messageId: "HL-X" }));
    await flush(s.t);
    const byId = Object.fromEntries((await hlMessages(s)).map((m) => [m.messageId, m]));
    expect(byId["HL-U"]).toMatchObject({ origin: "highlevel_user", sentByUserId: "USER1", providerSource: "app" });
    expect(byId["HL-W"]).toMatchObject({ origin: "highlevel_automation", providerSource: "workflow" });
    expect(byId["HL-X"].origin).toBe("unknown");
  });

  it("does not read a quoted email history as a new complaint", async () => {
    const s = await qualitySetup();
    await s.submitted({ checklist: CHECKLIST, after: 3 });
    fakeHighLevel();
    await connectAndActivate(s);
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const email = "dana@example.com";
    await s.t.run(async (ctx) => ctx.db.patch(s.place.customerId, { email }));
    const body = hlEvent({ messageType: "Email", messageTypeString: "TYPE_EMAIL", from: email, subject: "Re: Your visit", body: "<p>Thanks, Tuesday works.</p><p>On Mon, Mar 1, 2027 at 9:00 AM Office wrote:</p><blockquote>&gt; The shower was not cleaned and the floor is still dirty.</blockquote>", messageId: "HL-E1" });
    expect(await post(s, body)).toBe(200);
    await flush(s.t);
    const [row] = await hlMessages(s);
    expect(row).toMatchObject({ channel: "email", customerId: s.place.customerId });
    expect(row.body).not.toContain("<p>");
    expect(await s.qcases()).toEqual([]);
  });

  it("fetches a call's transcription when HighLevel finishes it, names no speaker, and refreshes the token once", async () => {
    const s = await qualitySetup();
    await s.submitted({ checklist: CHECKLIST, after: 3 });
    const fake = fakeHighLevel();
    await connectAndActivate(s);
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const call = hlEvent({ messageType: "CALL", messageTypeString: "TYPE_CALL", from: CUSTOMER_PHONE, callDuration: 180, callStatus: "completed", messageId: "HL-C1", body: "" });
    expect(await post(s, call)).toBe(200);
    await flush(s.t);
    expect((await hlMessages(s))[0]).toMatchObject({ channel: "call", callDurationSec: 180, transcript: "waiting" });
    fake.transcriptions.set("HL-C1", [{ channel: 1, start: 0, end: 4, text: "The shower was not cleaned and it is still dirty." }]);
    const before = (await credentials(s))[0];
    await s.t.run(async (ctx) => ctx.db.patch(before._id, { accessExpiresAt: Date.now() - 1 }));
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await s.t.mutation(internal.highlevelSync.sweep, {});
    await flush(s.t);
    expect((await hlMessages(s))[0]).toMatchObject({ transcript: "available", transcriptText: "The shower was not cleaned and it is still dirty." });
    const [comm] = await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect());
    expect(comm.transcript?.status).toBe("completed");
    expect(comm.transcript?.segments.every((seg) => seg.speakerKind === "unknown")).toBe(true);
    expect(fake.refreshes).toBe(1);
    expect((await credentials(s))[0].generation).toBe(before.generation + 1);
  });

  it("catches up on every message from an outage, oldest first, without counting one twice", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await connectAndActivate(s, { agents: ["sales"] });
    fake.pageSize = 10;
    const from = Date.now();
    fake.down = true;
    for (let i = 0; i < 125; i += 1) fake.messages.push({ id: `HL-SMS-${i}`, kind: "sms", direction: "incoming", body: `Text ${i}`, conversationId: `CV-${i}`, contactId: `CT-${i}`, occurredAt: from + (i + 1) * MINUTE, from: `+1512555${String(1000 + i)}`, to: "+15125550199" });
    for (let round = 0; round < 3; round += 1) {
      vi.setSystemTime(Date.now() + 90 * MINUTE);
      await s.t.mutation(internal.highlevelSync.sweep, {});
      await flush(s.t);
    }
    expect((await connections(s))[0]).toMatchObject({ status: "needs_attention" });
    fake.down = false;
    for (let round = 0; round < 4; round += 1) {
      vi.setSystemTime(Date.now() + 10 * MINUTE);
      await s.t.mutation(internal.highlevelSync.sweep, {});
      await flush(s.t);
    }
    const read = (await hlMessages(s)).filter((m) => m.messageId.startsWith("HL-SMS-"));
    expect(read).toHaveLength(125);
    expect((await connections(s))[0].status).toBe("connected");
  });

  it("syncs a company even when 600 earlier connections were never activated", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
      for (let i = 0; i < 600; i += 1) {
        const companyId = await ctx.db.insert("companies", { name: `Company ${i}`, timezone: "America/Chicago", pausedAgents: [], createdBy: `user-${i}`, createdAt: 0 } as never);
        await ctx.db.insert("highlevelConnections", { companyId, locationId: `LOC-OTHER-${i}`, status: "connected", capabilities: { messages: "available", calls: "unknown", transcripts: "unknown", contacts: "available", opportunities: "not_used", appointments: "not_used", webhooks: "unknown", send: "not_used" }, scopes: [], setup: { opportunities: false, appointments: false, history: "none", agents: ["sales"] }, connectedAt: 0, connectedBy: member._id, readFrom: 0, failures: 0 });
      }
    });
    await connectAndActivate(s, { agents: ["sales"] });
    fake.messages.push({ id: "HL-LATE", kind: "sms", direction: "incoming", body: "Missed by the webhook", contactId: "CT-L", occurredAt: Date.now() + MINUTE, from: "+15125559876", to: "+15125550199" });
    vi.setSystemTime(Date.now() + 10 * MINUTE);
    await s.t.mutation(internal.highlevelSync.sweep, {});
    await flush(s.t);
    expect((await hlMessages(s)).map((m) => m.messageId)).toContain("HL-LATE");
  });
});

describe("History", () => {
  it("reads the 30 days before activation as context only: no runs, cases, tasks or messages", async () => {
    const s = await qualitySetup();
    await s.submitted({ checklist: CHECKLIST, after: 3 });
    const fake = fakeHighLevel();
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    const now = Date.now();
    fake.messages.push(
      { id: "HL-H1", kind: "sms", direction: "incoming", body: "The shower was not cleaned and it is still dirty. I want a refund.", contactId: "CT1", occurredAt: now - 3 * DAY, from: CUSTOMER_PHONE, to: "+15125550199" },
      { id: "HL-H2", kind: "sms", direction: "incoming", body: "Please cancel my plan.", contactId: "CT1", occurredAt: now - 10 * DAY, from: CUSTOMER_PHONE, to: "+15125550199" },
      { id: "HL-OLD", kind: "sms", direction: "incoming", body: "Too old to read.", contactId: "CT1", occurredAt: now - 45 * DAY, from: CUSTOMER_PHONE, to: "+15125550199" },
    );
    const runsBefore = (await s.runs()).length;
    const tasksBefore = await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).length);
    const messagesBefore = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).length);
    await connectAndActivate(s, { history: "30_days" });
    await flush(s.t);
    const rows = await hlMessages(s);
    expect(rows.map((r) => r.messageId).sort()).toEqual(["HL-H1", "HL-H2"]);
    expect(rows.every((r) => r.historical && r.processing === "context_only")).toBe(true);
    expect((await connections(s))[0].history).toMatchObject({ state: "done", read: 2 });
    // Quality keeps them as evidence, but nothing is queued, opened or sent.
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).length).toBe(2);
    expect((await s.runs()).length).toBe(runsBefore);
    expect(await s.qcases()).toEqual([]);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).length)).toBe(tasksBefore);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).length)).toBe(messagesBefore);
  });
});

describe("Contacts", () => {
  it("holds an unknown contact for review, learns its other numbers, and keeps a person's decision", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await connectAndActivate(s, { agents: ["customer-care"] });
    // Unknown number, HighLevel knows no more about the contact, and Sales may not take it as a new inquiry: held.
    await post(s, hlEvent({ contactId: "CT-NEW", body: "Do you clean offices?", from: "+15125550001", messageId: "HL-N1" }));
    await flush(s.t);
    let [contact] = await hlContacts(s);
    expect(contact).toMatchObject({ state: "review", contactId: "CT-NEW" });
    expect((await hlMessages(s))[0].processing).toBe("held_for_review");
    expect((await s.as.query(api.highlevelContacts.toReview, { companyId: s.companyId })).map((c) => c.id)).toEqual([contact._id]);
    // The Owner links it to the customer: its held messages are released, and the choice is kept.
    await s.as.mutation(api.highlevelContacts.link, { companyId: s.companyId, contact: contact._id, customerId: s.place.customerId });
    [contact] = await hlContacts(s);
    expect(contact).toMatchObject({ state: "matched", method: "confirmed", customerId: s.place.customerId });
    // Recent, so released straight to the agents through the same router as any text.
    expect((await hlMessages(s))[0]).toMatchObject({ processing: "routed", customerId: s.place.customerId });
    await post(s, hlEvent({ contactId: "CT-NEW", body: "Also Friday?", from: "+15125550002", messageId: "HL-N2" }));
    await flush(s.t);
    expect((await hlContacts(s))[0]).toMatchObject({ state: "matched", method: "confirmed" });

    // A second unknown contact whose HighLevel record has the customer's phone settles without a person.
    fake.contacts.set("CT-ALT", { phones: [CUSTOMER_PHONE], emails: [], name: "Dana" });
    await post(s, hlEvent({ contactId: "CT-ALT", body: "Running late", from: "+15125550003", messageId: "HL-A1" }));
    await flush(s.t);
    const alt = (await hlContacts(s)).find((c) => c.contactId === "CT-ALT")!;
    expect(alt).toMatchObject({ state: "matched", method: "matched_address", customerId: s.place.customerId, name: "Dana" });
    expect((await hlMessages(s)).find((m) => m.messageId === "HL-A1")!.processing).toBe("routed");
  });

  it("a dismissed contact's messages are kept but skipped, and another company's record can't be linked", async () => {
    const s = await qualitySetup();
    // Another company on the same backend, with a customer of its own.
    const other = await company(s.t, "owner-other", "Other Cleaning");
    const otherCustomer = await s.t.run(async (ctx) => ctx.db.insert("customers", { ...(await ctx.db.get(s.place.customerId))!, _id: undefined, _creationTime: undefined, companyId: other.companyId, name: "Someone Else" } as never));
    fakeHighLevel();
    await connectAndActivate(s, { agents: ["customer-care"] });
    await post(s, hlEvent({ contactId: "CT-V", body: "Invoice attached", from: "+15125550004", messageId: "HL-V1" }));
    await flush(s.t);
    const [contact] = await hlContacts(s);
    await expect(s.as.mutation(api.highlevelContacts.link, { companyId: s.companyId, contact: contact._id, customerId: otherCustomer })).rejects.toThrow(/isn't in this company/);
    await expect(other.as.mutation(api.highlevelContacts.dismiss, { companyId: other.companyId, contact: contact._id })).rejects.toThrow(/isn't in this company/);
    await s.as.mutation(api.highlevelContacts.dismiss, { companyId: s.companyId, contact: contact._id });
    expect((await hlContacts(s))[0].state).toBe("dismissed");
    expect((await hlMessages(s))[0].processing).toBe("skipped");
  });
});

describe("Ending and isolation", () => {
  it("an uninstall in HighLevel forgets the tokens at once; Quality's row follows", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0]).toMatchObject({ provider: "highlevel", status: "connected" });
    expect(await post(s, JSON.stringify({ type: "UNINSTALL", appId: "APP1", locationId: "LOC1", webhookId: "wh-u1" }))).toBe(200);
    expect((await connections(s))[0]).toMatchObject({ status: "reconnect_required" });
    expect(await credentials(s)).toEqual([]);
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect()))[0].status).toBe("expired");
  });

  it("a location's events reach only the company that connected it, and another company sees nothing", async () => {
    const s = await qualitySetup();
    const other = await company(s.t, "owner-other", "Other Cleaning");
    fakeHighLevel();
    await connectAndActivate(s, { agents: ["sales"] });
    await post(s, hlEvent({ locationId: "LOC-UNKNOWN", body: "Hello", from: CUSTOMER_PHONE, messageId: "HL-Z" }));
    await post(s, hlEvent({ body: "Hello", from: CUSTOMER_PHONE, messageId: "HL-1" }));
    await flush(s.t);
    const rows = await hlMessages(s);
    expect(rows.map((r) => [r.messageId, r.companyId])).toEqual([["HL-1", s.companyId]]);
    expect((await other.as.query(api.highlevel.overview, { companyId: other.companyId })).connection).toBeNull();
    expect((await other.as.query(api.highlevelContacts.toReview, { companyId: other.companyId }))).toEqual([]);
  });

  it("stopping Quality's reading leaves HighLevel connected for the other agents", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    const [row] = await s.t.run(async (ctx) => ctx.db.query("qualityConnections").collect());
    await s.as.mutation(api.qualityComms.stopReading, { companyId: s.companyId, connectionId: row._id });
    const [connection] = await connections(s);
    expect(connection.status).toBe("connected");
    expect(connection.setup.agents).not.toContain("quality");
    expect(await credentials(s)).toHaveLength(1);
  });
});

describe("Moving Quality's own installs", () => {
  it("moves the connection and re-seals its tokens without a reinstall, once", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    const legacy = await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId)!;
      const id = await ctx.db.insert("qualityConnections", { companyId: s.companyId, provider: "highlevel", externalId: "LOC1", label: "HighLevel", status: "connected", numbers: [], capabilities: { readMessages: "available", readThreads: "not_used", readCallMetadata: "available", readTranscripts: "available", readSummaries: "not_used", recordings: "not_used", webhooks: "available", send: "not_used" }, readFrom: Date.now() - 5 * DAY, connectedBy: member._id, connectedAt: Date.now() - 5 * DAY, failures: 0, syncCursor: Date.now() - MINUTE });
      await ctx.db.insert("qualityCredentials", { companyId: s.companyId, connectionId: id, sealedKey: (await seal("refresh-old", id))!, sealedAccess: (await seal("access-old", id))!, accessExpiresAt: Date.now() + DAY, createdAt: Date.now() });
      return id as Id<"qualityConnections">;
    });
    expect(await s.t.mutation(internal.highlevelMigration.run, {})).toEqual({ moved: 1, moved_reconnect: 0, skipped: 0 });
    const [connection] = await connections(s);
    expect(connection).toMatchObject({ companyId: s.companyId, locationId: "LOC1", status: "connected", migratedFrom: legacy });
    expect(connection.setup).toMatchObject({ agents: ["quality"], history: "none" });
    expect(connection.setup.activatedAt).toBeDefined();
    const [credential] = await credentials(s);
    expect(await unseal(credential.sealedRefresh, connection._id)).toBe("refresh-old");
    expect(await unseal(credential.sealedAccess, connection._id)).toBe("access-old");
    expect(await s.t.run(async (ctx) => ctx.db.query("qualityCredentials").collect())).toEqual([]);
    expect((await s.t.run(async (ctx) => ctx.db.get(legacy)))!.highlevelConnectionId).toBe(connection._id);
    expect(await s.t.mutation(internal.highlevelMigration.run, {})).toEqual({ moved: 0, moved_reconnect: 0, skipped: 1 });
    // It keeps working: a webhook reaches Quality through the shared connection.
    await s.as.mutation(api.quality.saveSettings, { companyId: s.companyId, settings: { readPhonePlatform: true } });
    await post(s, hlEvent({ body: "Thanks!", from: CUSTOMER_PHONE, messageId: "HL-AFTER" }));
    await flush(s.t);
    expect((await s.t.run(async (ctx) => ctx.db.query("qualityComms").collect())).map((c) => c.connectionId)).toEqual([legacy]);
  });
});

describe("The HighLevel card on Settings › Connected apps", () => {
  it("reads ready, then setup incomplete once installed, connected once turned on, and reconnect needed after an uninstall", async () => {
    const s = await qualitySetup();
    fakeHighLevel({ locationName: "Sparkle Austin" });
    const card = async () => (await s.as.query(api.integrations.overview, { companyId: s.companyId })).live.highlevel;
    expect(await card()).toMatchObject({ state: "ready", detail: null, health: "disconnected", notice: null });
    await install(s);
    expect(await card()).toMatchObject({ state: "in_progress", detail: "Setup incomplete" });
    await s.as.mutation(api.highlevel.saveSetup, { companyId: s.companyId, opportunities: false, appointments: false, history: "none", agents: ["customer-care"] });
    await s.as.mutation(api.highlevel.activate, { companyId: s.companyId });
    await flush(s.t);
    expect(await card()).toMatchObject({ state: "connected", detail: "Sparkle Austin", health: "healthy", notice: null });
    await post(s, JSON.stringify({ type: "UNINSTALL", appId: "APP1", locationId: "LOC1", webhookId: "wh-card" }));
    await flush(s.t);
    expect(await card()).toMatchObject({ state: "in_progress", detail: "Reconnect needed", health: "reconnection_required", notice: { title: "HighLevel needs to be reconnected" } });
  });
});

describe("a check of the connection whose job died (convex/stuckWork.ts)", () => {
  it("reads messages again within half an hour of a lost \"Check again\"", async () => {
    const s = await qualitySetup();
    const fake = fakeHighLevel();
    await connectAndActivate(s);
    await s.as.mutation(api.highlevel.recheck, { companyId: s.companyId });
    await loseJob(s.t, "highlevel:check");
    fake.messages.push({ id: "late-1", contactId: "CT1", conversationId: "CV1", kind: "sms", direction: "incoming", body: "Is the gate code still the same?", from: CUSTOMER_PHONE, to: "+15125550199", occurredAt: Date.now() });
    // Every sync passes a connection that is being checked by, so nothing is read while it says so.
    await s.t.mutation(internal.highlevelSync.sweep, {});
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await connections(s))[0].status).toBe("checking");
    expect(await hlMessages(s)).toHaveLength(0);

    await sweepAfter(s.t, 25 * MINUTE);
    expect((await connections(s))[0].status).toBe("connected");
    await s.t.mutation(internal.highlevelSync.sweep, {});
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await hlMessages(s)).filter((m) => m.direction === "incoming").map((m) => m.body)).toEqual(["Is the gate code still the same?"]);
  });

  it("found hours later, or left from before its time was kept, it goes back to reading and says it needs a look", async () => {
    const s = await qualitySetup();
    fakeHighLevel();
    await connectAndActivate(s);
    await s.as.mutation(api.highlevel.recheck, { companyId: s.companyId });
    await loseJob(s.t, "highlevel:check");
    await sweepAfter(s.t, 3 * 60 * MINUTE);
    expect((await connections(s))[0]).toMatchObject({ status: "needs_attention", problem: expect.stringMatching(/Check again/) });

    const [row] = await connections(s);
    await s.t.run((ctx) => ctx.db.patch(row._id, { status: "checking", checkingAt: undefined }));
    await sweepAfter(s.t, MINUTE);
    expect((await connections(s))[0].status).toBe("connected");
  });
});
