/**
 * @vitest-environment edge-runtime
 *
 * The two weeks of visits as a Google Sheet, from Settings › Connected apps and from Chat. Every visit in the window is in
 * it or nothing is queued, a second ask is the same job, and a schedule that changed is a new sheet.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { company, drainScheduled, NOW, refusal, start, startWithLimits, type T } from "../tests/harness";
import { api } from "./_generated/api";
import { SCOPE } from "./lib/google/features";
import { MAX_EXPORT_VISITS, queueScheduleExport } from "./lib/google/schedule";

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
  return { as, companyId, visit, ask, sheets, rows };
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
