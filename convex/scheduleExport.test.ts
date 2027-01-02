/**
 * @vitest-environment edge-runtime
 *
 * The two weeks of visits as a Google Sheet, from Settings › Connected apps and from Chat. Every visit in the window is in
 * it or nothing is queued, a second ask is the same job, and a schedule that changed is a new sheet. A long one goes into
 * several, and whoever asked is emailed all of them once every one is made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, drainScheduled, NOW, refusal, start, startWithLimits, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { mockEmailOutbox } from "./lib/email/provider";
import { SCOPE } from "./lib/google/features";
import { MAX_EXPORT_VISITS, MAX_SHEET_VISITS, queueScheduleExport } from "./lib/google/schedule";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let t: T;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  t = start();
});
afterEach(async () => {
  await drainScheduled(t);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  mockEmailOutbox.length = 0;
});

/** A company with Drive connected and a folder chosen, and `visits` in the next two weeks. */
async function setup(visits: number, timezone = "America/Chicago") {
  const { as, companyId } = await company(t, "owner", "Alpha");
  const made = await t.run(async (ctx) => {
    await ctx.db.patch(companyId, { timezone });
    const member = (await ctx.db.query("members").collect()).find((m) => m.companyId === companyId)!;
    const customerId = await ctx.db.insert("customers", { companyId, name: "Dana Cole", kind: "home", status: "active", createdAt: NOW });
    const propertyId = await ctx.db.insert("properties", { companyId, customerId, address: { line1: "1 Test Street", city: "Austin", region: "TX", postalCode: "78701" }, kind: "home", status: "active", createdAt: NOW });
    const connectionId = await ctx.db.insert("googleConnections", { companyId, feature: "drive", googleSub: "google-sub-1", email: "owner@alpha.test", status: "connected", grantedScopes: [SCOPE.driveFile], connectedBy: member._id, connectedAt: NOW });
    const folderId = await ctx.db.insert("googleResources", { companyId, connectionId, kind: "drive_output", externalId: "folder-1", label: "Selestial", purpose: "reports", access: "verified", addedBy: member._id, createdAt: NOW });
    return { memberId: member._id, customerId, propertyId, connectionId, folderId };
  });
  const visit = (startsAt: number, serviceType = "Standard clean") =>
    t.run((ctx) => ctx.db.insert("jobs", { companyId, customerId: made.customerId, propertyId: made.propertyId, serviceType, scope: "Whole home", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: NOW }));
  for (let from = 0; from < visits; from += 500)
    await t.run(async (ctx) => {
      for (let i = from; i < Math.min(from + 500, visits); i += 1)
        await ctx.db.insert("jobs", { companyId, customerId: made.customerId, propertyId: made.propertyId, serviceType: `Visit ${i}`, scope: "Whole home", requiredSkills: [], startsAt: NOW + HOUR + i * 60_000, endsAt: NOW + 3 * HOUR + i * 60_000, status: "scheduled", createdAt: NOW });
    });
  const ask = () =>
    t.run(async (ctx) => queueScheduleExport(ctx, { company: (await ctx.db.get(companyId))!, connectionId: made.connectionId, folderId: made.folderId, memberId: made.memberId }));
  const sheets = () => t.run(async (ctx) => (await ctx.db.query("googleJobs").collect()).filter((j) => j.kind === "sheet_export"));
  const rows = async (i = 0) => (JSON.parse((await sheets())[i].payload) as { rows: (string | number)[][] }).rows.slice(1);
  return { as, companyId, memberId: made.memberId, customerId: made.customerId, visit, ask, sheets, rows };
}

it.each([500, 501, 650])("has every one of %i visits in it, each once", async (count) => {
  const s = await setup(count);
  expect(await s.ask()).toMatchObject({ visits: count });
  const names = (await s.rows()).map((row) => row[3]);
  expect(names).toHaveLength(count);
  expect(new Set(names).size).toBe(count);
  expect(names.at(-1)).toBe(`Visit ${count - 1}`);
});

it("holds two weeks of the largest company it is built for, every visit another client's, in one call", async () => {
  t = startWithLimits();
  const s = await setup(0);
  const visits = 3_200;
  for (let from = 0; from < visits; from += 400)
    await t.run(async (ctx) => {
      const property = (await ctx.db.query("properties").first())!;
      for (let i = from; i < from + 400; i += 1) {
        const customerId = await ctx.db.insert("customers", { companyId: s.companyId, name: `Client ${i}`, kind: "home", status: "active", createdAt: NOW });
        await ctx.db.insert("jobs", { companyId: s.companyId, customerId, propertyId: property._id, serviceType: "Standard clean", scope: "Whole home", requiredSkills: [], startsAt: NOW + HOUR + i * 300_000, endsAt: NOW + 3 * HOUR + i * 300_000, status: "scheduled", createdAt: NOW });
      }
    });
  expect(await s.as.mutation(api.googleDrive.exportSchedule, { companyId: s.companyId })).toMatchObject({ visits });
  const clients = (await s.rows()).map((row) => row[5]);
  expect([clients.length, new Set(clients).size, clients.at(-1)]).toEqual([visits, visits, `Client ${visits - 1}`]);
});

it("refuses more than one export holds, and queues nothing", async () => {
  const s = await setup(MAX_EXPORT_VISITS + 1);
  await expect(s.ask()).rejects.toThrow(/Nothing was exported/);
  expect(await s.sheets()).toEqual([]);
});

it("is one job when asked twice, and a new one when a visit moved or was cancelled", async () => {
  const s = await setup(2);
  const moved = await s.visit(NOW + 3 * DAY);
  const first = await s.ask();
  expect(await s.ask()).toMatchObject({ jobId: first.jobId });
  await t.run((ctx) => ctx.db.patch(moved, { startsAt: NOW + 4 * DAY, endsAt: NOW + 4 * DAY + HOUR }));
  await s.ask();
  await t.run((ctx) => ctx.db.patch(moved, { status: "cancelled" }));
  await s.ask();
  expect(await s.sheets()).toHaveLength(3);
});

it("one that failed can be asked for again, as the same job", async () => {
  const s = await setup(2);
  const { jobId } = await s.ask();
  await t.run((ctx) => ctx.db.patch(jobId, { status: "failed" }));
  expect(await s.ask()).toMatchObject({ jobId });
  expect(await s.sheets()).toEqual([expect.objectContaining({ status: "queued" })]);
});

it("dates each visit on the company's own calendar, and takes the window's edges once", async () => {
  const s = await setup(0, "Pacific/Auckland");
  const now = Date.now() + DAY;
  await s.visit(now - 1, "Just started");
  await s.visit(now, "First");
  await s.visit(now + 14 * DAY - 1, "Last");
  await s.visit(now + 14 * DAY, "After");
  vi.setSystemTime(now);
  await s.ask();
  const rows = await s.rows();
  expect(rows.map((row) => row[3])).toEqual(["First", "Last"]);
  expect(rows[0][0]).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(now));
});

it("the button in Settings says why an export was refused", async () => {
  const over = await setup(MAX_EXPORT_VISITS + 1);
  expect(await refusal(over.as.mutation(api.googleDrive.exportSchedule, { companyId: over.companyId }))).toMatch(/more than one export holds\. Nothing was exported/);
});

it("the button in Settings queues the same sheet", async () => {
  const s = await setup(3);
  expect(await s.as.mutation(api.googleDrive.exportSchedule, { companyId: s.companyId })).toMatchObject({ visits: 3, repeated: false });
  expect(await s.rows()).toHaveLength(3);
});

describe("a schedule too long for one sheet", () => {
  type Payload = { title: string; visits: { startsAt: number; endsAt: number; service: string; status: string; customerId: string }[] };
  const payloads = async (s: Awaited<ReturnType<typeof setup>>) => (await s.sheets()).map((job) => JSON.parse(job.payload) as Payload);
  /** Google answered for one sheet: made, or refused for good. */
  const ends = async (jobId: Id<"googleJobs">, outcome: "done" | "failed") => {
    await t.run((ctx) => ctx.db.patch(jobId, { status: "running" }));
    await t.mutation(internal.googleWork.finish, { jobId, outcome, ...(outcome === "done" ? { result: JSON.stringify({ webViewLink: `https://docs.google.test/${jobId}` }) } : { error: "The reports folder is no longer authorized." }) });
  };
  const notices = () => t.run(async (ctx) => (await ctx.db.query("memberNotices").collect()).map((n) => n.headline));
  const emails = async () => {
    await drainScheduled(t);
    return mockEmailOutbox.filter((row) => row.result === "accepted");
  };
  /** The same few visits, made long enough that one sheet can't carry them. */
  const wordy = async () => {
    vi.stubEnv("EMAIL_PROVIDER", "mock");
    const s = await setup(0);
    for (let i = 0; i < 3; i += 1) await s.visit(NOW + (i + 1) * DAY, `Visit ${i} ${"x".repeat(450_000)}`);
    return s;
  };

  it("goes into several with every visit in exactly one of them, in order, from one moment", async () => {
    t = startWithLimits();
    const s = await setup(MAX_EXPORT_VISITS);
    expect(await s.ask()).toMatchObject({ visits: MAX_EXPORT_VISITS, sheets: 3, repeated: false });
    const parts = await payloads(s);
    expect(parts.map((part) => [part.title.slice(-8), part.visits.length])).toEqual([1, 2, 3].map((n) => [`(${n} of 3)`, MAX_SHEET_VISITS]));
    expect(parts.flatMap((part) => part.visits.map((visit) => visit.service))).toEqual(Array.from({ length: MAX_EXPORT_VISITS }, (_, i) => `Visit ${i}`));
    expect(await s.ask()).toMatchObject({ repeated: true });
    expect(await s.sheets()).toHaveLength(3);
    const rows = await t.query(internal.googleDrive.scheduleSheet, { companyId: s.companyId, visits: parts[2].visits });
    expect(rows).toHaveLength(MAX_SHEET_VISITS + 1);
    expect([rows[0][5], rows[1][3], rows[1][5]]).toEqual(["Customer", `Visit ${2 * MAX_SHEET_VISITS}`, "Dana Cole"]);
  });

  it("names no client of another company", async () => {
    const s = await setup(0);
    const other = await company(t, "someone", "Beta");
    const visits = [{ startsAt: NOW, endsAt: NOW + HOUR, service: "Standard clean", status: "scheduled", customerId: s.customerId }];
    expect((await t.query(internal.googleDrive.scheduleSheet, { companyId: other.companyId, visits }))[1][5]).toBe("");
  });

  it("emails whoever asked once, with every sheet, when the last one is made", async () => {
    const s = await wordy();
    expect(await s.ask()).toMatchObject({ sheets: 3 });
    const jobs = await s.sheets();
    await ends(jobs[2]._id, "done");
    await ends(jobs[0]._id, "done");
    expect(await emails()).toEqual([]);
    await ends(jobs[1]._id, "done");
    const [email, ...more] = await emails();
    expect(more).toEqual([]);
    const member = await t.run((ctx) => ctx.db.get(s.memberId));
    expect(email.to).toBe(member!.email);
    const links = jobs.map((job) => `https://docs.google.test/${job._id}`);
    expect(links.map((link) => email.text.includes(link) && email.html.includes(link))).toEqual([true, true, true]);
    expect(await notices()).toEqual(["Your schedule export is ready"]);
  });

  it("says so when one can't be made, and a second ask finishes the set", async () => {
    const s = await wordy();
    await s.ask();
    const jobs = await s.sheets();
    await ends(jobs[0]._id, "done");
    await ends(jobs[1]._id, "failed");
    await ends(jobs[2]._id, "done");
    expect(await emails()).toEqual([]);
    expect(await notices()).toEqual(["Part of your schedule export wasn't made"]);
    expect(await s.ask()).toMatchObject({ jobId: jobs[1]._id, repeated: false });
    expect((await s.sheets()).map((job) => job.status)).toEqual(["done", "queued", "done"]);
    await ends(jobs[1]._id, "done");
    expect(await emails()).toHaveLength(1);
  });

  it("emails nobody who has left the company since", async () => {
    const s = await wordy();
    await s.ask();
    await t.run((ctx) => ctx.db.patch(s.memberId, { status: "removed" }));
    for (const job of await s.sheets()) await ends(job._id, "done");
    expect(await emails()).toEqual([]);
  });
});
