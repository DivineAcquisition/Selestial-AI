/**
 * @vitest-environment edge-runtime
 *
 * More work whose job died (convex/stuckWork.ts): what a company's people were left looking at, with nothing to press.
 * A test loses the job the way production does: it was scheduled, and it never ran.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, setup } from "../tests/dispatchHarness";
import { company, loseJob, NOW, start, sweepAfter, TEST_LINK_SECRET, type T } from "../tests/harness";
import { teach } from "../tests/knowledgeHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";
import { mockWriter } from "./lib/inbox/assist";
import { setKnowledgeModelForTests } from "./lib/knowledge/model";
import { setWebsiteFetchForTests } from "./setupWebsite";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("These tests must use mocked providers; live network is disabled."); }));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  vi.stubEnv("APP_ORIGIN", "https://app.selestial.test");
  vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
  mockEmailOutbox.length = 0;
});
afterEach(() => {
  setWebsiteFetchForTests(null);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("an invitation to the team whose email job died", () => {
  async function invited() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { invitationId } = await as.mutation(api.invitations.create, { companyId, email: "pat@example.com", name: "Pat", role: "office" });
    await loseJob(t, "invitations:deliver");
    return { t, as, companyId, delivery: async () => (await t.run((ctx) => ctx.db.get(invitationId)))!.delivery, sent: () => mockEmailOutbox.filter((row) => row.to === "pat@example.com") };
  }

  it("goes out within half an hour, once", async () => {
    const s = await invited();
    await sweepAfter(s.t, 25 * MINUTE);
    expect(s.sent()).toHaveLength(1);
    expect(await s.delivery()).toMatchObject({ state: "sent" });
    await sweepAfter(s.t, 25 * MINUTE);
    expect(s.sent()).toHaveLength(1);
  });

  it("found a day later is not sent late: the Owner is told to send it again", async () => {
    const s = await invited();
    await sweepAfter(s.t, 25 * HOUR);
    expect(s.sent()).toHaveLength(0);
    expect(await s.delivery()).toMatchObject({ state: "failed", problem: expect.stringMatching(/Send it again/) });
  });
});

describe("a file brought into an import whose reader died", () => {
  const CSV = "First Name,Last Name,Email\nPat,Lee,pat@example.com\nSam,Roe,sam@example.com\n";
  async function added() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await as.mutation(api.migration.open, { companyId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([CSV], { type: "text/csv" })));
    const fileId = await as.mutation(api.migration.addFile, { companyId, storageId, name: "clients.csv" });
    await loseJob(t, "migration:readFile");
    const rows = () => t.run((ctx) => ctx.db.query("migrationRows").collect());
    return { t, as, companyId, fileId, rows, file: async () => (await t.run((ctx) => ctx.db.get(fileId)))! };
  }

  it("is read within half an hour, each row once", async () => {
    const s = await added();
    await sweepAfter(s.t, 25 * MINUTE);
    expect(await s.file()).toMatchObject({ status: "ready", rowCount: 2 });
    expect(await s.rows()).toHaveLength(2);
  });

  it("that can't be read ends, keeps no half-read rows, and can be removed", async () => {
    const s = await added();
    const { migrationId } = await s.file();
    await s.t.run((ctx) => ctx.db.insert("migrationRows", { companyId: s.companyId, migrationId, fileId: s.fileId, kind: "other", index: 0, cells: ["Pat"], values: {}, edits: {}, state: "ready", problems: [], notes: [], matches: [] }));
    await sweepAfter(s.t, 2 * HOUR);
    expect(await s.file()).toMatchObject({ status: "failed", problem: expect.stringMatching(/upload it again/) });
    expect(await s.rows()).toEqual([]);
    await s.as.mutation(api.migration.removeFile, { companyId: s.companyId, fileId: s.fileId });
    expect(await s.file()).toMatchObject({ status: "removed" });
  });
});

describe("a website read during setup whose job died", () => {
  it("ends within half an hour, so the Owner can read the same site again", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const { readId } = await as.mutation(api.setupWebsite.start, { companyId, url: "mapleandpine.com" });
    await loseJob(t, "setupWebsite:run");
    expect(await as.mutation(api.setupWebsite.start, { companyId, url: "mapleandpine.com" })).toMatchObject({ readId, already: true });
    await sweepAfter(t, 25 * MINUTE);
    expect(await as.query(api.setupWebsite.status, { companyId })).toMatchObject({ status: "failed", problem: expect.stringMatching(/Try again/) });
    expect(await as.mutation(api.setupWebsite.start, { companyId, url: "mapleandpine.com" })).toMatchObject({ already: false });
  });
});

describe("an approved sending domain the email service never heard about", () => {
  async function approved(t: T) {
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    // What a new company starts by itself is done first, so the clock moves only when the test says.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const at = Date.now();
    const domainId = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      return ctx.db.insert("emailDomains", { companyId, domain: "alphaclean.example", status: "creating", authorityConfirmedAt: at, requestedBy: member._id, requestedAt: at, decidedAt: at, updatedAt: at });
    });
    return { as, companyId, row: async (id: Id<"emailDomains"> = domainId) => (await t.run((ctx) => ctx.db.get(id)))! };
  }

  it("is asked for again after its own tries would have ended, and the answer ends it", async () => {
    const t = start();
    const s = await approved(t);
    await sweepAfter(t, HOUR);
    expect((await s.row()).status).toBe("creating");
    await sweepAfter(t, 90 * MINUTE);
    expect((await s.row()).status).not.toBe("creating");
  });

  it("days later is closed, so the Owner can ask again", async () => {
    const t = start();
    const s = await approved(t);
    await sweepAfter(t, 48 * HOUR);
    expect(await s.row()).toMatchObject({ status: "failed", problem: expect.stringMatching(/ask again/) });
  });
});

describe("writing help in the Inbox whose job died", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    vi.stubEnv("INBOX_AI_MODEL", "mock");
    mockWriter.seen.length = 0;
    mockWriter.answer = () => ({ ok: true, text: "We'll confirm the time shortly." });
  });
  afterEach(() => {
    mockWriter.seen.length = 0;
    mockWriter.answer = null;
    undo();
  });

  async function asked() {
    const s = await setup(["Lena"]);
    await s.t.mutation(internal.inbound.telnyx, { eventId: "in-1", to: s.smsNumber, from: s.phone.Lena, body: "When are you coming?", receivedAt: Date.now() });
    await flush(s.t);
    const conversationId = await s.t.run(async (ctx) => (await ctx.db.query("smsConversations").withIndex("by_company_address", (q) => q.eq("companyId", s.companyId).eq("address", s.phone.Lena)).first())!._id);
    const args = { companyId: s.companyId, conversationId };
    const ask = () => s.as.mutation(api.inbox.assist, { ...args, kind: "suggest" });
    return { ...s, ask, assists: async () => (await s.as.query(api.inbox.thread, args))!.assists, costs: () => s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.task === "inbox_reply_assist").map((row) => [row.state, row.charged ?? 0])) };
  }

  it("says it stopped, free, and asking again is one new answer and one charge", async () => {
    const s = await asked();
    await s.ask();
    await loseJob(s.t, "inbox:runAssist");
    await sweepAfter(s.t, 6 * MINUTE);
    expect(await s.assists()).toEqual([expect.objectContaining({ state: "failed", problem: expect.stringMatching(/nothing was charged. Ask again/) })]);
    expect(await s.costs()).toEqual([["failed", 0]]);
    await s.ask();
    await flush(s.t);
    expect((await s.assists()).map((row) => row.state)).toEqual(["done", "failed"]);
    // Looking again changes nothing.
    await sweepAfter(s.t, 25 * MINUTE);
    expect((await s.assists()).map((row) => row.state)).toEqual(["done", "failed"]);
    expect(await s.costs()).toEqual([["failed", 0], ["completed", 1]]);
  });

  it("is closed when billing gave the credit back first", async () => {
    const s = await asked();
    await s.ask();
    await loseJob(s.t, "inbox:runAssist");
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await s.t.mutation(internal.billing.sweep, {});
    await sweepAfter(s.t, 0);
    expect(await s.assists()).toEqual([expect.objectContaining({ state: "failed" })]);
    expect(await s.costs()).toEqual([["canceled", 0]]);
  });

  it("an answer that arrives after that is not shown, not charged, and leaves the new one alone", async () => {
    const s = await asked();
    const late = await s.ask();
    await loseJob(s.t, "inbox:runAssist");
    const { executionId } = (await s.t.run((ctx) => ctx.db.get(late)))!;
    expect(await s.t.action(internal.billing.reserve, { executionId: executionId! })).toBe(true);
    await sweepAfter(s.t, 6 * MINUTE);
    await s.ask();
    await flush(s.t);
    await s.t.mutation(internal.inbox.finishAssist, { assistId: late, outcome: { ok: true, text: "Too late." }, charged: true });
    await s.t.action(internal.inbox.runAssist, { assistId: late });
    await flush(s.t);
    expect((await s.assists()).map((row) => [row.state, row.text])).toEqual([["done", "We'll confirm the time shortly."], ["failed", null]]);
    expect(await s.costs()).toEqual([["failed", 0], ["completed", 1]]);
  });

  it("is left alone while it may still be working", async () => {
    const s = await asked();
    await s.ask();
    await loseJob(s.t, "inbox:runAssist");
    const found = () => s.t.mutation(internal.stuckWork.look, { pass: "writing" });
    vi.setSystemTime(Date.now() + 4 * MINUTE);
    expect(await found()).toBe(0);
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    expect(await found()).toBe(1);
  });
});

describe("a question on Test what Selestial knows whose job died", () => {
  const ANSWER = { ok: true as const, preview: { answer: "Within a two-hour window [K1].", cited: ["K1"], unsure: false }, usage: { inputTokens: 900, outputTokens: 80 }, model: { provider: "anthropic" as const, model: "test-model", rates: { inputPerMTok: 3, outputPerMTok: 15 } } };
  beforeEach(() => setKnowledgeModelForTests({ preview: async () => ANSWER }));
  afterEach(() => setKnowledgeModelForTests(null));

  async function asked() {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await teach(as, companyId, { collection: "policies", title: "Arrival window", body: "We arrive within a two-hour window and text when the crew is on the way." });
    const ask = async () => (await as.mutation(api.knowledgePreview.ask, { companyId, question: "When do you arrive?", reader: "chat" })) as { ok: true; previewId: Id<"knowledgePreviews"> };
    const { previewId } = await ask();
    await loseJob(t, "knowledgePreview:answer");
    const executionId = (await t.run((ctx) => ctx.db.get(previewId)))!.executionId!;
    return { t, as, companyId, ask, previewId, executionId, items: async () => (await as.query(api.knowledgePreview.list, { companyId })).items, costs: () => t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).map((row) => [row.state, row.charged ?? 0])) };
  }
  const late = (s: Awaited<ReturnType<typeof asked>>) => s.t.mutation(internal.knowledgePreview.answered, { previewId: s.previewId, answer: "Late.", cited: [], unsure: false, model: "test-model", usage: { inputTokens: 1, outputTokens: 1 } });

  it("says it stopped, free, can be asked again and removed, and a late answer changes nothing", async () => {
    const s = await asked();
    expect(await s.t.action(internal.billing.reserve, { executionId: s.executionId })).toBe(true);
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    await s.t.mutation(internal.billing.sweep, {});
    await sweepAfter(s.t, 0);
    await sweepAfter(s.t, 0);
    expect(await s.items()).toEqual([expect.objectContaining({ status: "failed", charged: 0, note: expect.stringMatching(/nothing was charged. Ask again/) })]);
    await s.ask();
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    await late(s);
    expect((await s.items()).map((row) => [row.status, row.charged])).toEqual([["answered", 1], ["failed", 0]]);
    expect(await s.costs()).toEqual([["expired", 0], ["completed", 1]]);
    await s.as.mutation(api.knowledgePreview.remove, { companyId: s.companyId, previewId: s.previewId });
    expect(await s.items()).toHaveLength(1);
  });

  it("is closed when billing canceled it before any credit was held", async () => {
    const s = await asked();
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await s.t.mutation(internal.billing.sweep, {});
    await sweepAfter(s.t, 0);
    expect(await s.items()).toEqual([expect.objectContaining({ status: "failed", charged: 0 })]);
    expect(await s.costs()).toEqual([["canceled", 0]]);
  });

  it("an answer that comes after its credit went back, but before this looked, is shown as free", async () => {
    const s = await asked();
    await s.t.action(internal.billing.reserve, { executionId: s.executionId });
    vi.setSystemTime(Date.now() + 16 * MINUTE);
    await s.t.mutation(internal.billing.sweep, {});
    await late(s);
    expect(await s.items()).toEqual([expect.objectContaining({ status: "answered", charged: 0 })]);
    expect(await s.costs()).toEqual([["expired", 0]]);
  });
});
