/**
 * @vitest-environment edge-runtime
 *
 * Checks a person is waiting on, whose job died (convex/stuckWork.ts): an uploaded agreement, a file for support, a search
 * for a phone number, a Housecall Pro key, clients being read, and Quality's reading of calls. Each is tried again within the
 * hour or ends with what to press. Google Sheets, the card form, a company's own Stripe and HighLevel have theirs beside
 * their other tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, loseJob, NOW, start, sweepAfter } from "../tests/harness";
import { api } from "./_generated/api";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SOON = 25 * MINUTE;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("These tests must use mocked providers; live network is disabled."); }));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("an agreement someone uploaded", () => {
  async function uploaded() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["RECURRING RESIDENTIAL CLEANING AGREEMENT\nThis cleaning agreement is between the company and the customer."], { type: "text/plain" })));
    const fileId = await as.mutation(api.agreementFiles.register, { companyId, storageId, name: "recurring.txt" });
    await loseJob(t, "agreementFiles:inspect");
    return { t, as, companyId, fileId, storageId, status: () => as.query(api.agreementFiles.status, { companyId, fileId }) };
  }

  it("is read within half an hour", async () => {
    const s = await uploaded();
    await sweepAfter(s.t, SOON);
    expect(await s.status()).toMatchObject({ ready: true, extraction: { state: "read" } });
  });

  it("found hours later isn't kept unread: the person is told to upload it again", async () => {
    const s = await uploaded();
    await sweepAfter(s.t, 3 * HOUR);
    expect(await s.status()).toMatchObject({ ready: false, extraction: { state: "rejected", note: expect.stringMatching(/Upload it again/) } });
    expect(await s.t.run((ctx) => ctx.storage.get(s.storageId))).toBeNull();
  });

  it("whose stored file is gone still ends, and fifty of them don't hold up the next person's", async () => {
    const s = await uploaded();
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.get(s.fileId))!;
      await ctx.storage.delete(row.storageId);
      const { _id, _creationTime, ...rest } = row;
      void [_id, _creationTime];
      for (let i = 1; i < 50; i += 1) await ctx.db.insert("agreementFiles", rest);
    });
    vi.advanceTimersByTime(1000);
    const storageId = await s.t.run((ctx) => ctx.storage.store(new Blob(["CLEANING AGREEMENT\nThis agreement is between the company and the customer."], { type: "text/plain" })));
    const next = await s.as.mutation(api.agreementFiles.register, { companyId: s.companyId, storageId, name: "next.txt" });
    await loseJob(s.t, "agreementFiles:inspect");
    for (let i = 0; i < 5; i += 1) await sweepAfter(s.t, SOON);
    const states = await s.t.run(async (ctx) => (await ctx.db.query("agreementFiles").collect()).map((row) => row.extraction.state));
    expect(states).not.toContain("pending");
    expect((await s.t.run((ctx) => ctx.db.get(next)))!.extraction.state).toBe("read");
  });
});

describe("a file for a support request", () => {
  async function added() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["What I saw on the screen."], { type: "text/plain" })));
    const id = await as.mutation(api.supportRequests.addAttachment, { companyId, storageId, name: "notes.txt" });
    await loseJob(t, "supportRequests:inspect");
    return { t, state: async () => (await as.query(api.supportRequests.attachmentStates, { companyId, ids: [id] }))[0] };
  }

  it("can be sent within half an hour", async () => {
    const s = await added();
    expect(await s.state()).toMatchObject({ state: "checking" });
    await sweepAfter(s.t, SOON);
    expect(await s.state()).toMatchObject({ state: "ready" });
  });

  it("found hours later says to add it again", async () => {
    const s = await added();
    await sweepAfter(s.t, 3 * HOUR);
    expect(await s.state()).toMatchObject({ state: "rejected", why: expect.stringMatching(/Add it again/) });
  });
});

it("a search for a phone number ends, with what to do", async () => {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const searchId = await as.mutation(api.texting.searchNumbersFor, { companyId, areaCode: "512" });
  await loseJob(t, "texting:runSearch");
  await sweepAfter(t, 5 * MINUTE);
  expect(await as.query(api.texting.search, { companyId, searchId })).toMatchObject({ status: "pending" });
  await sweepAfter(t, 10 * MINUTE);
  expect(await as.query(api.texting.search, { companyId, searchId })).toMatchObject({ status: "failed", problem: expect.stringMatching(/Search again/) });
});

describe("another system", () => {
  async function connecting(table: "key" | "read") {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const ids = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!._id;
      const connectionId = await ctx.db.insert("connectorConnections", { companyId, system: "housecall_pro", status: table === "key" ? "checking" : "connected", connectedBy: member, connectedAt: Date.now() });
      const readId = table === "read" ? await ctx.db.insert("connectorReads", { companyId, connectionId, system: "housecall_pro", status: "reading", rows: [], visits: 0, truncated: false, requestedBy: member, startedAt: Date.now() }) : null;
      return { connectionId, readId };
    });
    return { t, ...ids };
  }

  it("a key nobody finished checking asks for it again", async () => {
    const s = await connecting("key");
    await sweepAfter(s.t, 3 * HOUR);
    expect(await s.t.run((ctx) => ctx.db.get(s.connectionId))).toMatchObject({ status: "expired", problem: expect.stringMatching(/Paste it again/) });
  });

  it("a read of clients that stopped says so", async () => {
    const s = await connecting("read");
    await sweepAfter(s.t, SOON);
    expect(await s.t.run((ctx) => ctx.db.get(s.readId!))).toMatchObject({ status: "failed", problem: expect.stringMatching(/Try again/) });
  });
});

it("Quality's reading of calls goes back to reading after its check died", async () => {
  const t = start();
  const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const id = await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").first())!._id;
    return ctx.db.insert("qualityConnections", { companyId, provider: "quo", label: "Quo", status: "checking", checkingAt: Date.now(), numbers: [], capabilities: { readMessages: "unknown", readThreads: "not_used", readCallMetadata: "unknown", readTranscripts: "unknown", readSummaries: "unknown", recordings: "not_used", webhooks: "unknown", send: "not_used" }, failures: 0, readFrom: Date.now(), connectedBy: member, connectedAt: Date.now() });
  });
  await sweepAfter(t, 3 * HOUR);
  // "error" is synced again every ten minutes; "checking" never was (convex/qualityComms.ts sweep).
  expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ status: "error", problem: expect.stringMatching(/Check again/) });
});

describe("a file added to Knowledge", () => {
  async function added() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId, { plan: "operate" }));
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["We bring every supply except ladders."], { type: "text/plain" })));
    const { sourceId } = await as.mutation(api.knowledgeSources.addUpload, { companyId, storageId, name: "supplies.txt", keepOriginal: true });
    return { t, sourceId, source: () => t.run(async (ctx) => (await ctx.db.get(sourceId))!) };
  }

  it("whose reading never began is read", async () => {
    const s = await added();
    await loseJob(s.t, "knowledgeSources:extract");
    await sweepAfter(s.t, 65 * MINUTE);
    expect((await s.source()).status).toBe("ready");
  });

  it("whose reading stopped part way is released the same hour, not the next day", async () => {
    const s = await added();
    await loseJob(s.t, "knowledgeSources:extract");
    await s.t.run((ctx) => ctx.db.patch(s.sourceId, { status: "processing", updatedAt: Date.now() }));
    await sweepAfter(s.t, SOON);
    expect((await s.source()).status).toBe("processing");
    await sweepAfter(s.t, 40 * MINUTE);
    expect(await s.source()).toMatchObject({ status: "failed", statusNote: expect.stringMatching(/stopped before it finished/) });
  });

  it("is released that soon with 200 Drive files still waiting their turn in front of it", async () => {
    const s = await added();
    await loseJob(s.t, "knowledgeSources:extract");
    const waiting = await s.t.run(async (ctx) => {
      const { _id, _creationTime, storageId, ...row } = (await ctx.db.get(s.sourceId))!;
      void [_id, _creationTime, storageId];
      const ids = [];
      for (let i = 0; i < 200; i += 1) ids.push(await ctx.db.insert("knowledgeSources", { ...row, kind: "drive", key: `drive:${i}`, status: "processing", updatedAt: Date.now() - MINUTE }));
      await ctx.db.patch(s.sourceId, { status: "processing", updatedAt: Date.now() });
      return ids;
    });
    await sweepAfter(s.t, 65 * MINUTE);
    expect((await s.source()).status).toBe("failed");
    expect((await s.t.run((ctx) => ctx.db.get(waiting[0]!)))!.status).toBe("processing");
  });
});

describe("a push to a phone", () => {
  it("nobody finished sending ends after every healthy try would have, and the notice stays in the app", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const noticeId = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      return ctx.db.insert("mobileNotices", { companyId, audience: { kind: "member", memberId: member._id }, audienceId: member._id, kind: "coverage_gap", title: "A visit needs cover", body: "Open Selestial to see it.", target: { kind: "schedule" }, dedupeKey: "gap", createdAt: NOW, push: { state: "queued", attempts: 1 } });
    });
    const push = () => t.run(async (ctx) => (await ctx.db.get(noticeId))!.push);
    // Its own last try may still be to come.
    await sweepAfter(t, 40 * MINUTE);
    expect(await push()).toEqual({ state: "queued", attempts: 1 });
    await sweepAfter(t, 30 * MINUTE);
    expect(await push()).toEqual({ state: "failed", attempts: 1, lastError: "Sending it stopped part way." });
  });
});

it("what waited in a restored backup is left alone while the restore is being checked, and then ends without asking anyone", async () => {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["RECURRING RESIDENTIAL CLEANING AGREEMENT"], { type: "text/plain" })));
  const fileId = await as.mutation(api.agreementFiles.register, { companyId, storageId, name: "recurring.txt" });
  await loseJob(t, "agreementFiles:inspect");
  const ids = await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").first())!._id;
    const capabilities = { readMessages: "unknown", readThreads: "not_used", readCallMetadata: "unknown", readTranscripts: "unknown", readSummaries: "unknown", recordings: "not_used", webhooks: "unknown", send: "not_used" } as const;
    return {
      key: await ctx.db.insert("connectorConnections", { companyId, system: "housecall_pro", status: "checking", connectedBy: member, connectedAt: NOW }),
      calls: await ctx.db.insert("qualityConnections", { companyId, provider: "quo", label: "Quo", status: "checking", checkingAt: NOW, numbers: [], capabilities, failures: 0, readFrom: NOW, connectedBy: member, connectedAt: NOW }),
      lockdown: await ctx.db.insert("lockdowns", { reason: "Restored from the 03:00 backup", startedAt: NOW }),
    };
  });
  const states = () => t.run(async (ctx) => [(await ctx.db.get(fileId))!.extraction.state, (await ctx.db.get(ids.key))!.status, (await ctx.db.get(ids.calls))!.status]);
  await sweepAfter(t, SOON);
  expect(await states()).toEqual(["pending", "checking", "checking"]);
  await t.run((ctx) => ctx.db.patch(ids.lockdown, { releasedAt: Date.now() }));
  // Young enough to be asked again, were it not for the restore. Any request would throw here.
  await sweepAfter(t, MINUTE);
  expect(await states()).toEqual(["rejected", "expired", "error"]);
  expect(fetch).not.toHaveBeenCalled();
});
