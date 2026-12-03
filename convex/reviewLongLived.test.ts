/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-080, P2-081, P2-082, P3-061, P3-062, P4-088): a long-lived company. Who is free sees this week's
 * time away, a cleaner booked tomorrow is not erased, the reconciliation counts next week's missing visit, an import never
 * double-books a cleaner or picks an older namesake, and a customer's emailed reply past the hourly limit is kept. Each
 * read was capped before and failed past the cap; each test failed before its repair. Mock providers only; fake
 * credentials only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, JOB_END, JOB_START, NOW, readyCleaner, refusal, start } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import { mockEmails } from "./lib/messaging/email";
import { adaptInstantShine } from "./lib/migration/sources/instantShine/adapt";
import { FIXTURE, TODAY } from "./lib/migration/sources/instantShine/fixtures";
import { serviceDrafts } from "./lib/migration/sources/instantShine/pricing";
import { blankSpec } from "./lib/services/spec";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

describe("Who is free, at a long-lived company (P2-080)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P2-080. Before the repair: companyTime reads the first 5,000 time-away rows of all time, by cleaner, so Lena's or Rosa's vacation is unread and she shows free.
  it("reports a cleaner on time away as not free, however much past time away the company has recorded", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-away", "Away Cleaning");
    const rosa = await readyCleaner(as, companyId, "Rosa");
    const lena = await readyCleaner(as, companyId, "Lena");
    // Years of past time away: 2,500 ended entries for each of them (a company of 50 cleaners gets here in a few years).
    await t.run(async (ctx) => {
      for (const cleanerId of [rosa, lena]) {
        for (let i = 0; i < 2500; i += 1) {
          const startsAt = NOW - 2000 * DAY + i * 6 * HOUR;
          await ctx.db.insert("timeOff", { companyId, cleanerId, startsAt, endsAt: startsAt + HOUR, source: "member", createdAt: startsAt });
        }
      }
    });
    // Both are away this week, Monday to Friday.
    for (const cleanerId of [rosa, lena]) await as.mutation(api.availability.addTimeOff, { companyId, cleanerId, startsAt: Date.UTC(2027, 2, 1, 6), endsAt: Date.UTC(2027, 2, 6, 6), note: "Vacation" });
    // Tuesday 10:00 to 12:00 in Chicago, inside both their weekly hours.
    const answers = await as.query(api.workforce.availableIn, { companyId, from: JOB_START, to: JOB_END });
    expect(answers.filter((row) => row.cleanerId === rosa || row.cleanerId === lena).map((row) => ({ available: row.available, reason: row.reason }))).toEqual([
      { available: false, reason: "has time away then" },
      { available: false, reason: "has time away then" },
    ]);
  });
});

describe("Imported appointments: the reconciliation (P2-082)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P2-082. Before the repair: recordsOf reads only the oldest 2,000 waiting appointments, so Dana's visit (the 2,001st) is left out and the summary says settled.
  it("counts an imported visit next week that is not on the calendar, however many imported visits are waiting", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-season", "Season Cleaning");
    const dana = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home", email: "dana@example.com" });
    const sam = await as.mutation(api.customers.create, { companyId, name: "Sam Ortiz", kind: "home", email: "sam@example.com" });
    // A season of Sam's visits, from May on, imported earlier and still waiting for review (outside the 30-day window).
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      const runId = await ctx.db.insert("migrationImportRuns", { companyId, importKey: "season", kind: "appointment", source: "jobber", label: "Visits", results: [], created: 2000, skipped: 0, failed: 0, by: member._id, createdAt: NOW - DAY });
      for (let i = 0; i < 2000; i += 1) {
        const day = new Date(Date.UTC(2027, 4, 1) + Math.floor(i / 12) * DAY).toISOString().slice(0, 10);
        await ctx.db.insert("migrationRecords", { companyId, customerId: sam, kind: "appointment", source: "jobber", key: `season:${i}`, day, time: "09:00", amountCents: 15000, review: "review", runId, createdAt: NOW - DAY });
      }
    });
    // Then Dana's visit on Wednesday March 10, which Selestial does not have.
    const run = await as.mutation(api.migrationImports.commit, { companyId, importKey: "visits:dana", kind: "appointment", source: "jobber", label: "Visits", rows: [{ index: 0, row: { clientName: "Dana Whitfield", clientEmail: "dana@example.com", date: "2027-03-10", time: "1:00 PM", amount: "$180" } }] });
    expect(run.created).toBe(1);
    const summary = await as.query(api.migrationImports.summary, { companyId });
    expect({ settled: summary.reconciliation.settled, total: summary.reconciliation.visits.total, waiting: summary.reconciliation.visits.waiting, missing: summary.reconciliation.missing.map((row) => row.customerId) }).toEqual({ settled: false, total: 1, waiting: 1, missing: [dana] });
  });
});

describe("Imported appointments: matching the client (P3-062)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P3-062. Before the repair: directoryOf reads only the first 5,000 active clients, so the email misses the newer John Smith and the name picks the older one.
  it("attaches an imported appointment to the client its email names, not to an older namesake", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-namesake", "Big Cleaning");
    // A company with over 5,000 active clients; the first of them is an older John Smith.
    const older = await t.run(async (ctx) => {
      const first = await ctx.db.insert("customers", { companyId, name: "John Smith", kind: "home", email: "jsmith@oldmail.example", status: "active", createdAt: NOW - 900 * DAY });
      for (let i = 0; i < 5000; i += 1) await ctx.db.insert("customers", { companyId, name: `Client ${i}`, kind: "home", status: "active", createdAt: NOW - 800 * DAY });
      return first;
    });
    const newer = await as.mutation(api.customers.create, { companyId, name: "John Smith", kind: "home", email: "john.smith@newmail.example" });
    const run = await as.mutation(api.migrationImports.commit, { companyId, importKey: "visits:john", kind: "appointment", source: "jobber", label: "Visits", rows: [{ index: 0, row: { clientName: "John Smith", clientEmail: "john.smith@newmail.example", date: "2027-03-10", time: "1:00 PM", amount: "$180" } }] });
    expect(run.created).toBe(1);
    const [record] = await t.run((ctx) => ctx.db.query("migrationRecords").collect());
    expect(older).not.toBe(newer);
    expect(record.customerId).toBe(newer);
  });
});

describe("Sales email replies under the hourly limit (P4-088)", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
    process.env.SALES_REPLY_DOMAIN = "reply.selestial.test";
  });
  afterEach(() => {
    delete process.env.SALES_REPLY_DOMAIN;
    vi.unstubAllEnvs();
    undo();
  });

  // P4-088. Before the repair: the 31st email in an hour gets { taken: false, why: "limited" } and is stored nowhere, so Maria's reply is lost for good.
  it("keeps a customer's emailed reply on the conversation even after 30 emails reached it within the hour", async () => {
    const s = await agentSetup({ autonomous: true });
    const { opportunityId } = await s.as.mutation(api.salesInquiries.create, { companyId: s.companyId, name: "Maria Lopez", email: PROSPECT.email, kind: "residential", inquiry: "3 bed 2 bath house cleaning in 78701", channel: "email", consent: { source: "verbal", note: "Asked us to email the quote." }, clientKey: "key-0001" });
    await flush(s.t);
    const replyTo = mockEmails.filter((row) => row.to === PROSPECT.email).at(-1)!.replyTo!;
    const arrive = (providerId: string, from: string, text: string) => s.t.mutation(internal.salesInbound.receive, { providerId, from, recipients: [replyTo], subject: "Re: Your quote", text, automatic: false, failedAuthentication: false, receivedAt: Date.now() });
    // Her office replies all on the thread, 30 times within the hour.
    for (let i = 0; i < 30; i += 1) {
      vi.advanceTimersByTime(60_000);
      expect((await arrive(`resend-in:office-${i}`, "Front Desk <frontdesk@lopez-office.example>", `Forwarding to Maria (${i}).`)).taken).toBe(true);
    }
    vi.advanceTimersByTime(60_000);
    const answer = await arrive("resend-in:maria-1", `Maria Lopez <${PROSPECT.email}>`, "Yes, please book Tuesday.");
    expect(answer).toEqual({ taken: true, why: "reply" });
    const thread = (await s.opportunity(opportunityId)).thread;
    expect(thread.some((row) => row.direction === "in" && row.body.includes("Yes, please book Tuesday."))).toBe(true);
  });
});

describe("Instant Shine import: an accepted crew member's other work (P3-061)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(`${TODAY}T15:00:00Z`));
  });
  afterEach(() => vi.useRealTimers());

  async function sha256(text: string): Promise<string> {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // P3-061. Before the repair: crewOf checks only Dee's oldest 500 accepted assignments, so the imported Dec 10 visit is written over her Dec 10 visit.
  it("refuses an imported visit whose accepted cleaner already has a visit then, however many visits they have done", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-shine", "Shine Cleaning");
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    for (const { spec } of serviceDrafts(blankSpec)) {
      const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec: { ...spec, included: [{ id: "kitchen", label: "Clean the kitchen", section: "Kitchen", requiresPhoto: false }] }, origin: "import" });
      const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Imported.", customerNotice: { required: false, note: "" }, contractReview: { required: false, note: "" } });
      const change = await as.query(api.services.change, { companyId, changeId });
      await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
    }
    // Dee already works for the company in Selestial: 500 visits done, and one booked on Thursday December 10, 8:00 Central.
    const dee = await as.mutation(api.cleaners.create, { companyId, name: "Dee Lane", engagement: "contractor", skills: [], email: "dee@lane.invalid" });
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Zoe Park", kind: "home" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "9 Oak St", city: "Houston", region: "TX", postalCode: "77002" } });
    const booked = await t.run(async (ctx) => {
      for (let i = 0; i < 500; i += 1) {
        const startsAt = Date.parse("2026-01-05T14:00:00Z") + i * 12 * HOUR;
        const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "completed", createdAt: startsAt - 7 * DAY });
        await ctx.db.insert("assignments", { companyId, jobId, cleanerId: dee, status: "accepted", scope: "x", payCents: 8000, offeredAt: startsAt - 7 * DAY, respondBy: startsAt - 6 * DAY, respondedAt: startsAt - 7 * DAY, jobStartsAt: startsAt });
      }
      const startsAt = Date.parse("2026-12-10T14:00:00Z");
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "scheduled", createdAt: Date.now() });
      await ctx.db.insert("assignments", { companyId, jobId, cleanerId: dee, status: "accepted", scope: "x", payCents: 8000, offeredAt: Date.now(), respondBy: Date.now() + DAY, respondedAt: Date.now(), jobStartsAt: startsAt });
      return jobId;
    });
    // The Instant Shine export, staged as the review screen does. Its upcoming visit is Dec 10, 8:00 to 12:00 Central, Dee on the crew.
    await as.mutation(api.migration.open, { companyId });
    const adapted = adaptInstantShine(FIXTURE, { today: TODAY });
    for (const file of adapted.files) {
      const { fileId } = await as.mutation(api.migrationSources.stageFile, { companyId, source: "instant_shine", kind: file.kind, name: file.name, header: file.header, rowCount: file.rows.length, sha256: await sha256(JSON.stringify([file.header, file.rows])) });
      for (let at = 0; at < file.rows.length; at += 400) await as.mutation(api.migrationSources.stageRows, { companyId, fileId, start: at, rows: file.rows.slice(at, at + 400).map((r) => r.cells) });
      await as.mutation(api.migrationSources.finishFile, { companyId, fileId });
    }
    await vi.runAllTimersAsync();
    await settle();
    // Dee's row is the Dee already on the team.
    const team = (await as.query(api.migration.rows, { companyId, kind: "cleaners", filter: "all", offset: 0, limit: 50 })).rows;
    const deeRow = team.find((row) => row.matches.some((m) => m.table === "cleaners" && m.id === dee))!;
    await as.mutation(api.migration.decide, { companyId, rowIds: [deeRow.id], choice: "keep_existing", targetId: dee });
    await settle();
    const view = (await as.query(api.migration.view, { companyId }))!;
    for (const s of view.migration.serviceNames) {
      const match = view.services.find((service) => service.name === s.name);
      if (match) await as.mutation(api.migration.mapService, { companyId, name: s.name, serviceId: match.id });
    }
    await settle();
    const revision = (await as.query(api.migration.view, { companyId }))!.migration.revision;
    await as.mutation(api.migration.save, { companyId, revision, timezoneConfirmed: true });
    await settle();
    await as.mutation(api.migration.startImport, { companyId });
    await settle();
    // Dee holds no accepted visit that overlaps the one she was already booked on.
    const overlapping = await t.run(async (ctx) => {
      const theirs = (await ctx.db.query("assignments").collect()).filter((a) => a.cleanerId === dee && a.status === "accepted" && a.jobId !== booked);
      const out = [];
      for (const a of theirs) {
        const job = (await ctx.db.get(a.jobId))!;
        if (job.status !== "cancelled" && job.startsAt < Date.parse("2026-12-10T16:00:00Z") && Date.parse("2026-12-10T14:00:00Z") < job.endsAt) out.push(new Date(job.startsAt).toISOString());
      }
      return out;
    });
    expect(overlapping).toEqual([]);
  });
});

describe("Erasing a cleaner who still has an upcoming visit (P2-081)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P2-081. Before the repair: openWorkOf reads only the first 5,000 assignments (oldest accepted first), misses tomorrow's visit, and erases Rosa anyway.
  it("refuses to erase a cleaner who has an upcoming accepted visit, however many visits they have done", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-erase", "Erase Cleaning");
    const rosa = await readyCleaner(as, companyId, "Rosa");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    await t.run(async (ctx) => {
      // Five years of work: 5,000 visits done.
      for (let i = 0; i < 5000; i += 1) {
        const startsAt = NOW - 1900 * DAY + i * 8 * HOUR;
        const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "completed", createdAt: startsAt - 7 * DAY });
        await ctx.db.insert("assignments", { companyId, jobId, cleanerId: rosa, status: "accepted", scope: "x", payCents: 8000, offeredAt: startsAt - 7 * DAY, respondBy: startsAt - 6 * DAY, respondedAt: startsAt - 7 * DAY, jobStartsAt: startsAt });
      }
      // And tomorrow's visit, accepted.
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt: JOB_START, endsAt: JOB_END, status: "scheduled", createdAt: NOW });
      await ctx.db.insert("assignments", { companyId, jobId, cleanerId: rosa, status: "accepted", scope: "x", payCents: 8000, offeredAt: NOW, respondBy: NOW + DAY, respondedAt: NOW, jobStartsAt: JOB_START });
    });
    expect(await refusal(as.mutation(api.dataRights.eraseCleaner, { companyId, cleanerId: rosa, confirm: "ERASE" }))).toContain("Cancel the job or release the cleaner");
  });
});
