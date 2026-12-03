/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-065 to P2-067, P3-052, P3-053, P4-083): imports and the cleaner schedule. Every visit of a
 * recurring job is imported, a failed client update changes nothing, an imported appointment is paired only at its
 * own home, time away wins over an added available date, pausing a cleaner finds all their visits however busy the
 * company is, and a cleaner's text is read against today's visit. Each test failed before its repair. Mock providers only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, PHONES, setup } from "../tests/dispatchHarness";
import { company, HOUR, JOB_START, NOW, readyCleaner, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { blankSpec, type Spec } from "./lib/services/spec";

const DAY = 24 * HOUR;
const notice = { required: false, note: "" };
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
type As = Awaited<ReturnType<typeof company>>["as"];

function homeSpec(): Spec {
  return {
    ...blankSpec("residential"),
    name: "Standard clean",
    summary: "A full clean.",
    included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }],
    pricing: { method: "fixed", amountCents: 15000, laborMinutes: 120 },
  };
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
  const fileId = await as.mutation(api.migration.addFile, { companyId, storageId, name });
  await settle(t);
  return fileId;
}

async function confirmAll(t: T, as: As, companyId: Id<"companies">) {
  const view = (await as.query(api.migration.view, { companyId }))!;
  for (const file of view.files) await as.mutation(api.migration.setMapping, { companyId, fileId: file.id, mapping: file.mapping, confirm: true });
  await settle(t);
  const revision = (await as.query(api.migration.view, { companyId }))!.migration.revision;
  await as.mutation(api.migration.save, { companyId, revision, timezoneConfirmed: true });
  await settle(t);
}

async function importNow(t: T, as: As, companyId: Id<"companies">) {
  await as.mutation(api.migration.startImport, { companyId });
  await settle(t);
}

const rowsOf = async (as: As, companyId: Id<"companies">, kind: "customers" | "recurring" | "bookings") => (await as.query(api.migration.rows, { companyId, kind, filter: "all", offset: 0, limit: 100 })).rows;

describe("Migration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // Before the repair: both rows carry the old system's job number, which the mapping reads as the visit's id; the second
  // visit is "linked" to the first ("Imported before; not copied again.") and never created. One visit of two.
  it("imports every upcoming visit of a recurring job, even when the visits share the old system's job number", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-jobno", "Job Number Cleaning");
    await publish(as, companyId, homeSpec());
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "spreadsheet" });
    await upload(t, as, companyId, "clients.csv", "Customer ID,First Name,Last Name,Email,Street,City,State,Zip\nA1,Ann,Lee,ann@example.com,1 Oak St,Austin,TX,78701\n");
    await upload(t, as, companyId, "visits.csv", "Job #,Customer ID,Service,Date,Start Time,End Time,Price\n55,A1,Standard clean,2027-03-03,9:00 AM,11:00 AM,$150\n55,A1,Standard clean,2027-03-10,9:00 AM,11:00 AM,$150\n");
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    const jobs = await t.run((ctx) => ctx.db.query("jobs").collect());
    expect(jobs.map((job) => new Date(job.startsAt).toISOString().slice(0, 10)).sort()).toEqual(["2027-03-03", "2027-03-10"]);
  });

  // Before the repair: the notes are appended to the client and saved before the row's phone fails its check; the row is
  // reported "failed", but the client was changed anyway (and a retry appends the notes a second time).
  it("leaves an existing client untouched when updating it from an import row fails", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-partial", "Partial Cleaning");
    const created = await as.mutation(api.clients.create, { companyId, type: "person", name: "Sam Existing", kind: "home", contact: { name: "Sam Existing", email: "sam@example.com" }, addAnyway: true });
    if (!created.created) throw new Error("setup: client not created");
    const customerId = created.customerId;
    const before = (await t.run((ctx) => ctx.db.get(customerId)))!;
    await as.mutation(api.migration.open, { companyId });
    await as.mutation(api.migration.save, { companyId, revision: 1, source: "spreadsheet" });
    await upload(t, as, companyId, "clients.csv", "Customer ID,First Name,Last Name,Email,Phone,Notes\nA9,Sam,Existing,sam@example.com,512-555-0199 ext 22 (cell - please text before calling),Gate code 4411\n");
    const [sam] = await rowsOf(as, companyId, "customers");
    expect(sam.state).toBe("duplicate");
    await as.mutation(api.migration.decide, { companyId, rowIds: [sam.id], choice: "update_fields", fields: ["notes"] });
    await settle(t);
    await confirmAll(t, as, companyId);
    await importNow(t, as, companyId);
    expect((await rowsOf(as, companyId, "customers"))[0].result).toMatchObject({ outcome: "failed" });
    const after = (await t.run((ctx) => ctx.db.get(customerId)))!;
    expect({ preferences: after.preferences, revision: after.revision }).toEqual({ preferences: before.preferences, revision: before.revision });
  });
});

describe("Imported appointments against the calendar", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // Before the repair: the record knows it is for the lake house, but with no lake-house visit that day it is linked to the
  // client's visit at their other home; it is counted as on the calendar and the reconciliation says settled.
  it("never links an imported appointment at one of a client's homes to a visit at another of their homes", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-twohomes", "Two Homes Cleaning");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const town = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const lake = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "400 Lake Rd", city: "Marble Falls", region: "TX", postalCode: "78654" } });
    // In Selestial: Wednesday Mar 10 at the town house only.
    await as.mutation(api.jobs.create, { companyId, customerId, propertyId: town, serviceType: "standard", scope: "x", startsAt: Date.UTC(2027, 2, 10, 15), endsAt: Date.UTC(2027, 2, 10, 17), priceCents: 16000 });
    // From the old system: the same day at the lake house.
    const run = await as.mutation(api.migrationImports.commit, { companyId, importKey: "visits:0", kind: "appointment", source: "jobber", label: "Visits", rows: [{ index: 0, row: { clientName: "Dana Whitfield", street: "400 Lake Rd", date: "2027-03-10", time: "1:00 PM", amount: "$180" } }] });
    expect(run.created).toBe(1);
    const [record] = await t.run((ctx) => ctx.db.query("migrationRecords").collect());
    expect(record.propertyId).toBe(lake);
    const before = await as.query(api.migrationImports.summary, { companyId });
    const answer = await as.mutation(api.migrationImports.decide, { companyId, recordId: record._id, review: "set_up" });
    expect({ settled: before.reconciliation.settled, scheduled: before.reconciliation.visits.scheduled, decide: answer.outcome }).toEqual({ settled: false, scheduled: 0, decide: "confirm_needed" });
  });
});

describe("Who is free", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // Before the repair: an "available" date exception covering the window skips every check but already-booked work, so
  // the cleaner is reported free (to the directory, Chat and online booking capacity) during their time away.
  it("never reports a cleaner on time away as free on a date they had added as available", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-free", "Free Cleaning");
    const cleanerId = await readyCleaner(as, companyId, "Rosa");
    // Rosa offered to work Saturday Mar 6, 8:00 to 17:00 ...
    await as.mutation(api.availability.addException, { companyId, cleanerId, exception: { date: "2027-03-06", kind: "available", startMinute: 8 * 60, endMinute: 17 * 60 } });
    // ... then booked a long weekend away, Friday to Monday.
    await as.mutation(api.availability.addTimeOff, { companyId, cleanerId, startsAt: Date.UTC(2027, 2, 5, 6), endsAt: Date.UTC(2027, 2, 9, 6), note: "Wedding out of town" });
    // Saturday 10:00 to 12:00 in Chicago.
    const answers = await as.query(api.workforce.availableIn, { companyId, from: Date.UTC(2027, 2, 6, 16), to: Date.UTC(2027, 2, 6, 18) });
    expect(answers.find((row) => row.cleanerId === cleanerId)).toMatchObject({ available: false });
  });
});

describe("A cleaner's upcoming work", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // Before the repair: the hand-over reads the company's first 1,000 visits in the next 120 days, whoever does them; Rosa's
  // visit in June is past that, so pausing her opens no task and the visit stays hers with nobody told.
  it("hands every accepted visit in the next 120 days to a person when a cleaner is paused, however busy the company is", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-busy", "Busy Cleaning");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const rosa = await readyCleaner(as, companyId, "Rosa");
    // Rosa accepted Tuesday Jun 22, 10:00 to 12:00 in Chicago (113 days out).
    const juneStart = Date.UTC(2027, 5, 22, 15);
    const rosaJob = await t.run(async (ctx) => {
      // A company doing about nine visits a day: 1,000 visits by other cleaners from Mar 2 to Jun 20.
      for (let i = 0; i < 1000; i += 1) {
        const startsAt = Date.UTC(2027, 2, 2, 14) + Math.floor(i / 9) * DAY + (i % 9) * 20 * 60_000;
        await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: NOW });
      }
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt: juneStart, endsAt: juneStart + 2 * HOUR, status: "scheduled", createdAt: NOW });
      await ctx.db.insert("assignments", { companyId, jobId, cleanerId: rosa, status: "accepted", scope: "x", payCents: 8000, offeredAt: NOW, respondBy: NOW + DAY, respondedAt: NOW, jobStartsAt: juneStart });
      return jobId;
    });
    await as.mutation(api.cleaners.setStatus, { companyId, cleanerId: rosa, status: "paused" });
    const tasks = await t.run((ctx) => ctx.db.query("tasks").collect());
    const handOver = tasks.find((task) => task.title === "Decide Rosa's upcoming jobs");
    expect(handOver?.about).toMatchObject({ table: "cleaners", id: rosa });
    expect(rosaJob).toBeDefined();
  });
});

describe("Cleaner replies", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  const text = (s: Awaited<ReturnType<typeof setup>>, from: string, body: string) => s.t.mutation(internal.inbound.sms, { to: s.smsNumber, from, body, receivedAt: Date.now() });
  const replyTask = async (s: Awaited<ReturnType<typeof setup>>, name: string) => (await s.as.query(api.tasks.list, { companyId: s.companyId, status: "needs_decision", agent: "dispatch" })).find((task) => task.title === `Text from ${name}`);

  // Before the repair: only the cleaner's 50 oldest accepted assignments are read, all finished visits, so today's visit is
  // not among the options and the text goes to a person as "Dispatch could not tell for certain what to do".
  it("reads a cleaner's 'running late' text against today's visit however many visits they have done", async () => {
    const s = await setup(["Lena"]);
    // Lena has worked 60 visits for this company already.
    await s.t.run(async (ctx) => {
      for (let i = 0; i < 60; i += 1) {
        const startsAt = JOB_START - (i + 3) * DAY;
        const jobId = await ctx.db.insert("jobs", { companyId: s.companyId, ...s.place, serviceType: "standard", scope: "x", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "completed", createdAt: startsAt - 7 * DAY });
        await ctx.db.insert("assignments", { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, status: "accepted", scope: "x", payCents: 8000, offeredAt: startsAt - 7 * DAY, respondBy: startsAt - 6 * DAY, respondedAt: startsAt - 7 * DAY, jobStartsAt: startsAt });
      }
    });
    await accepted(s);
    vi.setSystemTime(JOB_START + 5 * 60_000);
    await text(s, PHONES.Lena, "running 20 min late sorry, traffic");
    await flush(s.t);
    const task = await replyTask(s, "Lena");
    expect(task!.openQuestion).toContain("Dispatch reads it as: record that they are running about 20 minutes late for Dana Whitfield's visit Tue, Mar 2 at 10:00 AM");
  });
});
