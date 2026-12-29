/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runEveryCron } from "../tests/everyCron";
import { company, dispatchCleaner, readyMessaging, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { blankSpec, type Spec } from "./lib/services/spec";

vi.setConfig({ testTimeout: 90_000 });

type As = Awaited<ReturnType<typeof company>>["as"];
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2027, 2, 1, 15, 0);
const notice = { required: false, note: "" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

const HEADER = "J-ID,Display Name,Company Name,First Name,Last Name,Client Type,Main Phone #s,E-mails,Service Street 1,Service Street 2,Service City,Service State,Service Zip code,Do Not Contact,Do Not Text";
const file = (...rows: string[]) => `${HEADER}\n${rows.join("\n")}\n`;

function homeSpec(): Spec {
  return { ...blankSpec("residential"), name: "Standard clean", summary: "A full clean.", included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }], pricing: { method: "fixed", amountCents: 15000, laborMinutes: 120 } };
}

async function publish(as: As, companyId: Id<"companies">, spec: Spec) {
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  return serviceId;
}

async function upload(t: T, as: As, companyId: Id<"companies">, name: string, csv: string) {
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([csv], { type: "text/csv" })));
  await as.mutation(api.migration.addFile, { companyId, storageId, name });
  await settle(t);
}

async function begun() {
  const t = start();
  const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
  const serviceId = await publish(as, companyId, homeSpec());
  await as.mutation(api.migration.open, { companyId });
  await as.mutation(api.migration.save, { companyId, revision: 1, source: "jobber", wants: ["customers", "recurring", "bookings"] });
  return { t, as, companyId, serviceId };
}

async function confirmAndImport(t: T, as: As, companyId: Id<"companies">, serviceId: Id<"services">) {
  let view = (await as.query(api.migration.view, { companyId }))!;
  for (const row of view.files) await as.mutation(api.migration.setMapping, { companyId, fileId: row.id, mapping: row.mapping, confirm: true });
  await settle(t);
  view = (await as.query(api.migration.view, { companyId }))!;
  for (const service of view.migration.serviceNames) await as.mutation(api.migration.mapService, { companyId, name: service.name, serviceId });
  await settle(t);
  const revision = (await as.query(api.migration.view, { companyId }))!.migration.revision;
  await as.mutation(api.migration.save, { companyId, revision, timezoneConfirmed: true });
  await settle(t);
  await as.mutation(api.migration.startImport, { companyId });
  await settle(t);
}

const suppressed = (t: T) => t.run(async (ctx) => (await ctx.db.query("suppressions").collect()).map((row) => `${row.channel} ${row.address}`).sort());

describe("Reliability: migration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
    // Providers a scheduled job would call answer nothing useful here.
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
    vi.useRealTimers();
  });

  it("keeps a documented text opt-out on a number written with an extension", async () => {
    const { t, as, companyId, serviceId } = await begun();
    await upload(t, as, companyId, "clients.csv", file("201,Pat Lee,,Pat,Lee,Residential,(512) 555-0141 ext. 4,pat@example.com,12 Elm St,,Austin,TX,78701,,Yes", "202,Kim Doe,,Kim,Doe,Residential,1-512-555-0142 x12,kim@example.com,14 Elm St,,Austin,TX,78701,,Yes"));
    await confirmAndImport(t, as, companyId, serviceId);
    const clients = await t.run((ctx) => ctx.db.query("customers").collect());
    // The very numbers Selestial would text them at.
    expect(clients.map((row) => row.phoneKey).sort()).toEqual(["+15125550141", "+15125550142"]);
    expect(await suppressed(t)).toEqual(["sms +15125550141", "sms +15125550142"]);
  });

  it("keeps a documented opt-out from a duplicate row the owner chose to leave out", async () => {
    const { t, as, companyId, serviceId } = await begun();
    await upload(t, as, companyId, "clients.csv", file("301,Pat Lee,,Pat,Lee,Residential,512-555-0141,pat@example.com,12 Elm St,,Austin,TX,78701,,", "302,Pat Lee,,Pat,Lee,Residential,512-555-0141,pat@example.com,12 Elm St,,Austin,TX,78701,Yes,"));
    const rows = (await as.query(api.migration.rows, { companyId, kind: "customers", filter: "duplicate", offset: 0, limit: 100 })).rows;
    expect(rows).toHaveLength(1);
    await as.mutation(api.migration.decide, { companyId, rowIds: [rows[0].id], choice: "skip" });
    await settle(t);
    await confirmAndImport(t, as, companyId, serviceId);
    expect(await t.run(async (ctx) => (await ctx.db.query("customers").collect()).length)).toBe(1);
    expect(await suppressed(t)).toEqual(["email pat@example.com", "sms +15125550141"]);
  });

  it("finishes an interrupted undo however many other companies ever opened a migration", async () => {
    const { t, as, companyId, serviceId } = await begun();
    await upload(t, as, companyId, "clients.csv", file("201,Pat Lee,,Pat,Lee,Residential,512-555-0141,pat@example.com,12 Elm St,,Austin,TX,78701,,"));
    await confirmAndImport(t, as, companyId, serviceId);
    // Five hundred companies that opened a migration before this one.
    const mine = await t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.query("migrations").first())!;
      await ctx.db.delete(_id);
      void _creationTime;
      for (let i = 0; i < 500; i += 1) {
        const other = await ctx.db.insert("companies", { name: `Company ${i}`, timezone: "America/Chicago", pausedAgents: [], createdBy: `u${i}`, createdAt: 0 } as never);
        await ctx.db.insert("migrations", { ...row, companyId: other as Id<"companies"> });
      }
      const id = await ctx.db.insert("migrations", row);
      for (const table of ["migrationLinks", "migrationRows", "migrationFiles"] as const) for (const item of await ctx.db.query(table).collect()) await ctx.db.patch(item._id, { migrationId: id } as never);
      return id;
    });
    await as.mutation(api.migration.undo, { companyId, confirm: true, kinds: ["customers"] });
    // The step that was scheduled never ran (a deploy).
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    vi.setSystemTime(Date.now() + HOUR);
    await t.mutation(internal.migration.sweep, {});
    await settle(t);
    expect((await t.run((ctx) => ctx.db.get(mine)))!.undo).toMatchObject({ status: "done", undone: 1 });
  });

  it("sends nothing and starts nothing about held visits, plans and team while every scheduled job runs past their day", async () => {
    const { t, as, companyId, serviceId } = await begun();
    await readyMessaging(t, companyId, "Alpha Cleaning");
    await upload(t, as, companyId, "clients.csv", file("101,Dana Whitfield,,Dana,Whitfield,Residential,512-555-0101,dana@example.com,12 Elm St,,Austin,TX,78701,,", "102,Sam Ray,,Sam,Ray,Residential,512-555-0102,sam@example.com,14 Elm St,,Austin,TX,78701,,"));
    await upload(t, as, companyId, "recurring.csv", "Recurring ID,Customer ID,Service,Frequency,Next Visit,Start Time,Duration,Price,Status\nR1,101,Standard Clean,Weekly,2027-03-05,9:00 AM,2 hours,$140.00,Active\n");
    await upload(t, as, companyId, "bookings.csv", "Booking ID,Customer ID,Service,Date,Start Time,End Time,Price,Status,Recurring ID\nB1,102,Standard Clean,2027-03-02,9:00 AM,11:00 AM,$140.00,Scheduled,\nB2,102,Standard Clean,2027-03-04,9:00 AM,11:00 AM,$140.00,Scheduled,\n");
    await confirmAndImport(t, as, companyId, serviceId);
    const before = await t.run(async (ctx) => ({ jobs: (await ctx.db.query("jobs").collect()).length, held: (await ctx.db.query("jobs").collect()).filter((j) => j.migration?.held).length }));
    expect(before).toEqual({ jobs: 2, held: 2 });
    // The first visit already has a crew the old system confirmed, someone Selestial may text about work.
    const cleanerId = await dispatchCleaner(as, companyId, "Rosa");
    let ownId: Id<"jobs"> | null = null;
    await t.run(async (ctx) => {
      const [visit] = await ctx.db.query("jobs").collect();
      await ctx.db.patch(cleanerId, { phone: "+15125550177" });
      // The same visit an hour later, never held: what the jobs do about it shows they were working.
      const { _id, _creationTime, migration, ...open } = visit;
      void [_id, _creationTime, migration];
      ownId = await ctx.db.insert("jobs", { ...open, startsAt: visit.startsAt + 3 * HOUR, endsAt: visit.endsAt + 3 * HOUR });
      await ctx.db.insert("assignments", { companyId, jobId: ownId, cleanerId, status: "accepted", scope: "Clean", payCents: 5000, offeredAt: NOW, respondBy: NOW, respondedAt: NOW, jobStartsAt: visit.startsAt + 3 * HOUR });
      await ctx.db.insert("assignments", { companyId, jobId: visit._id, cleanerId, status: "accepted", scope: "Clean", payCents: 5000, offeredAt: NOW, respondBy: NOW, respondedAt: NOW, jobStartsAt: visit.startsAt, imported: { source: "instant_shine", ref: "c1", payLocked: true, acceptedAt: NOW } });
    });
    let failed: { name: string; why: string }[] = [];
    for (const step of [2 * HOUR, 20 * HOUR, 4 * HOUR, 3 * HOUR, DAY, 2 * DAY, 3 * DAY]) {
      vi.advanceTimersByTime(step);
      failed = (await runEveryCron(t)).failed;
    }
    expect(failed).toEqual([]);
    const after = await t.run(async (ctx) => {
      const held = (await ctx.db.query("jobs").collect()).filter((job) => job._id !== ownId);
      const ids = new Set<string>(held.map((job) => job._id));
      const about = (row: { jobId?: string; about?: { table: string; id: string } }) => ids.has(row.jobId ?? "") || ids.has(row.about?.id ?? "");
      const messages = (await ctx.db.query("messages").collect()).filter((row) => row.purpose !== "member_notice");
      return {
        jobs: held.map((job) => [job.status, job.migration?.held]),
        sent: messages.filter(about).map((row) => row.purpose),
        toCustomers: messages.filter((row) => row.customerId && !about(row) && row.jobId !== ownId).map((row) => row.purpose),
        alerts: (await ctx.db.query("events").collect()).filter((row) => row.type === "assignment.no_check_in_alerted").map((row) => (row.subject?.id === ownId || (row.data as { jobId?: string } | undefined)?.jobId === ownId ? "own" : "held")),
        offers: (await ctx.db.query("assignments").collect()).filter((row) => about(row) && !row.imported).length,
        coverage: (await ctx.db.query("coverageRequests").collect()).filter(about).length,
        tasks: (await ctx.db.query("tasks").collect()).filter(about).map((row) => row.title),
        invoices: (await ctx.db.query("invoices").collect()).length,
        plans: (await ctx.db.query("servicePlans").collect()).map((plan) => [plan.state, plan.migration?.held]),
      };
    });
    // Nobody checked in to either: staff heard about the live visit, and nothing about the held one.
    expect(after).toMatchObject({ alerts: ["own"], jobs: [["scheduled", true], ["scheduled", true]], sent: [], toCustomers: [], offers: 0, coverage: 0, tasks: [], invoices: 0, plans: [["setup", true]] });
  });
});
