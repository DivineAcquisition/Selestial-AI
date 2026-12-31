/**
 * @vitest-environment edge-runtime
 *
 * More work whose job died (convex/stuckWork.ts): what a company's people were left looking at, with nothing to press.
 * A test loses the job the way production does: it was scheduled, and it never ran.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, loseJob, NOW, start, sweepAfter, TEST_LINK_SECRET, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";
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
