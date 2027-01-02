/**
 * @vitest-environment edge-runtime
 *
 * A simulated commercial company with two branches (docs/launch/ENTERPRISE_READINESS.md): four clients, twelve buildings on
 * monthly contracts and 52 evening shifts a week with a crew of two on each. From the proposals to the month's invoices,
 * through a callout, a closure, a complaint, an inspection that finds something and a branch manager who sees one branch.
 */
import { describe, expect, it, vi } from "vitest";

import { accept, BID, draftFor, officeSpec, revision, SCOPE, type S } from "../tests/commercialHarness";
import { addMember, HOUR, NOW, refusal } from "../tests/harness";
import { publish } from "../tests/salesHarness";
import { DAY, everyFewMinutes, MINUTE, open, pass, reconcile, soon, strays, underway, until, WORKLOADS } from "../tests/simulationHarness";
import { report, simulated } from "../tests/simulationWeek";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const world = simulated();
const scope = SCOPE.map((row) => ({ ...row, requiresPhoto: false }));
const DAILY = { kind: "weekly" as const, weekdays: [1, 2, 3, 4, 5] };
const MONTHLY = { invoiceFrequency: "fixed_monthly", fixedMonthly: { timing: "start", partMonth: "days" } };

describe("a month at a commercial company with two branches", () => {
  it("staffs every shift, bills each building once a month and keeps each branch's work to it", async () => {
    const began = performance.now();
    const { t, stripe } = world;
    // Branches are built and not released: a company gets them on a backend that is trying them out (docs/commercial/06-branches.md).
    vi.stubEnv("UNRELEASED_FEATURES", "team_governance");
    const s = await open(t, stripe, WORKLOADS.commercial, 0, 1000, { hourlyCents: 2_000, plan: "expand" });
    const { as, companyId } = s;
    const service = await publish(as, companyId, officeSpec);

    // ── Four clients with three buildings each: two cleaned every weekday and one three times a week ─────────
    const sites: { propertyId: Id<"properties">; customerId: Id<"customers">; monthly: number; key: string; setupId: Id<"serviceSetups"> }[] = [];
    const clients: { customerId: Id<"customers">; phone: string }[] = [];
    for (let c = 0; c < 4; c += 1) {
      const first = await s.client("commercial", `Northwind ${c + 1}`);
      s.places.push(first);
      clients.push(first);
      const own = { t, as, companyId, service, customerId: first.customerId } as unknown as S;
      const rows = [];
      for (let b = 0; b < 3; b += 1) {
        const propertyId = b === 0 ? first.propertyId : await as.mutation(api.properties.create, { companyId, customerId: first.customerId, kind: "commercial", address: { line1: `${c + 1}${b} State St`, city: "Boston", region: "MA", postalCode: "02109" } });
        rows.push({ key: `site${c}${b}`, propertyId, matrix: scope, ...(b === 2 ? {} : { cadence: DAILY as never }) });
      }
      const draftId = await draftFor(own, rows, as, MONTHLY);
      for (const [b, { key }] of rows.entries()) {
        const input = b === 2 ? BID : { ...BID, visitsPerWeek: 5 };
        const saved = await as.mutation(api.commercialBids.save, { companyId, draftId, siteKey: key, name: "Evenings", input });
        await as.mutation(api.commercialBids.apply, { companyId, bidId: saved.bidId, revision: await revision(own, draftId), basis: "direct" });
      }
      const { setupId } = await accept(own, draftId);
      for (const [b, { key, propertyId }] of rows.entries()) {
        // Two waves: the daytime buildings at 5 PM and the offices at 8 PM, so one crew can do both.
        await as.mutation(api.proposals.activateSite, { companyId, setupId, siteKey: key, startDate: "2027-03-02", arrivalMinute: (b === 0 ? 17 : 20) * 60 });
        sites.push({ propertyId, customerId: first.customerId, monthly: 0, key, setupId });
      }
      await soon(t, 4);
    }
    // ── Two branches: clients 1 and 2 in Downtown, 3 and 4 in Seaport, with their own crews and a manager each ─────
    const seaport = await as.mutation(api.branches.add, { companyId, name: "Seaport", mainName: "Downtown" });
    const north = sites.filter((row) => [clients[2]!.customerId, clients[3]!.customerId].includes(row.customerId));
    await as.mutation(api.branches.place, { companyId, branchId: seaport, customerIds: [clients[2]!.customerId, clients[3]!.customerId] });
    for (const { cleanerId } of s.crew.slice(9)) await as.mutation(api.branches.placeCleaner, { companyId, cleanerId, branchIds: [seaport] });
    const manager = await addMember(t, as, companyId, "Sam", "manager");
    const memberId = (await as.query(api.members.list, { companyId })).find((row) => row.name === "Sam")!.id;
    await as.mutation(api.branches.setAccess, { companyId, memberId, scope: { branchIds: [seaport], propertyIds: [] } });

    // ── The first week, Tuesday to Friday: 40 shifts, two people on each ───────────────────────────────
    const weekEnd = Date.parse("2027-03-08T12:00:00Z");
    const inWeek = async () => (await s.visits()).filter((job) => job.startsAt < weekEnd && job.status !== "cancelled");
    expect((await inWeek()).map((job) => job.requiredCrew ?? 1)).toEqual(Array(40).fill(2));
    await s.staff((n) => n % 13 === 0);
    const places = async () => {
      const jobs = new Set((await inWeek()).map((job) => job._id));
      return (await s.accepted()).filter((row) => jobs.has(row.jobId)).length;
    };
    const filledFirst = await places();

    // A building closes for a day, two people call out an hour before their shift, and the texting service goes down with them.
    const closed = (await inWeek()).find((job) => job.customerId === clients[1]!.customerId && job.startsAt > NOW + 2 * DAY)!;
    await as.mutation(api.jobs.cancel, { companyId, jobId: closed._id, reason: "The building is closed for a fire drill", client: "told" });
    const wednesday = (await inWeek()).filter((job) => job._id !== closed._id && Math.floor((job.startsAt - NOW) / DAY) === 2);
    await until(t, wednesday[0]!.startsAt - 3 * HOUR);
    const calling = (await s.accepted()).filter((row) => wednesday.some((job) => job._id === row.jobId)).slice(0, 2);
    s.outage(true);
    for (const row of calling) await t.mutation(api.links.cannotAttendJob, { token: s.jobTokens.get(row._id)!, reason: "My child is ill" });
    await pass(t, 10 * MINUTE);
    s.outage(false);
    await pass(t, 40 * MINUTE, 10 * MINUTE, () => s.answerOffers());
    const filledAfterCallouts = await places();
    // ── The shifts themselves, and what people say about them ────────────────────────────────────────
    const going = new Map<string, Awaited<ReturnType<typeof s.accepted>>>();
    for (const row of await s.accepted()) going.set(row.jobId, [...(going.get(row.jobId) ?? []), row]);
    let done = 0;
    let complained: Id<"jobs"> | null = null;
    let inspected: Id<"jobs"> | null = null;
    const short: Id<"jobs">[] = [];
    for (const job of await inWeek()) {
      const crew = going.get(job._id) ?? [];
      if (crew.length < 2) {
        short.push(job._id);
        continue;
      }
      if (job.startsAt - HOUR > Date.now()) {
        await until(t, job.startsAt - HOUR);
        await everyFewMinutes(t);
      }
      for (const row of crew) await s.clean(row, job);
      vi.setSystemTime(Math.max(Date.now(), job.endsAt));
      if (!inspected) {
        // The manager walks the building: one task isn't right, and somebody has to put it right by Friday.
        inspected = job._id;
        const sheet = (await as.query(api.commercialInspections.forJob, { companyId, jobId: job._id }))!;
        const items = sheet.items.map((item, i) => ({ itemId: item.itemId, outcome: i === 0 ? ("issue" as const) : ("pass" as const), ...(i === 0 ? { note: "Bins in the east wing were full" } : {}) }));
        const owner = (await as.query(api.members.list, { companyId })).find((row) => row.role === "owner")!.id;
        await as.mutation(api.commercialInspections.save, { companyId, jobId: job._id, revision: 0, items, corrective: { ownerId: owner, dueAt: Date.now() + 2 * DAY }, finish: true });
      }
      await s.close(job._id);
      done += 1;
      if (!complained && job.customerId === clients[2]!.customerId) {
        complained = job._id;
        await s.text(clients[2]!.phone, "The restrooms on our floor were not cleaned last night and there was no soap.");
      }
      await soon(t, 2);
    }

    // ── The month's invoices: each client's contract once, whatever runs twice, and no shift by itself ──────────
    await until(t, Date.parse("2027-04-01T12:00:00Z"));
    for (let i = 0; i < 2; i += 1) {
      await t.mutation(internal.commercialBilling.sweep, {});
      await soon(t, 4);
    }
    const contracts = await s.rows("serviceContracts");
    expect(contracts).toHaveLength(4);
    const fees = (await s.rows("invoices")).filter((row) => row.contractFee);
    for (const contract of contracts) expect(fees.filter((row) => row.contractFee!.contractId === contract._id).map((row) => row.contractFee!.period).sort(), "one fee for each month in service").toEqual(["2027-03", "2027-04"]);
    expect((await s.rows("invoices")).filter((row) => row.jobId), "no shift is billed on its own").toEqual([]);
    expect(await refusal(as.mutation(api.finance.createInvoice, { companyId, jobId: inspected! }))).toMatch(/fixed monthly fee/);
    let collected = 0;
    for (const fee of fees.filter((row) => row.contractFee!.period === "2027-03")) {
      await as.mutation(api.finance.issueInvoice, { companyId, invoiceId: fee._id, revision: fee.revision, dueDate: null });
      const check = { companyId, invoiceId: fee._id, amountCents: fee.totals.totalCents, method: "check" as const, receivedOn: "2027-04-01", reference: null, note: null, confirmedReceived: true, clientKey: s.key("check") };
      await as.mutation(api.finance.recordPayment, check);
      expect(await as.mutation(api.finance.recordPayment, check)).toMatchObject({ repeated: true });
      collected += fee.totals.totalCents;
    }
    await everyFewMinutes(t);
    await pass(t, DAY, DAY);
    // The offers just made for the coming weeks leave at 60 texts a minute.
    await pass(t, 3 * MINUTE, MINUTE);

    // ── What must be true ─────────────────────────────────────────────────────────────────────
    const books = await reconcile(s);
    expect(await underway(t)).toEqual([]);
    expect(await strays(t)).toEqual([]);
    expect(done + short.length, "every shift is accounted for").toBe(39);
    const tasks = await s.rows("tasks");
    for (const jobId of short) expect(tasks.some((row) => row.agent === "dispatch" && row.about?.id === jobId), "a short shift is with the office").toBe(true);
    const cases = await s.rows("qualityCases");
    expect(cases.filter((row) => row.jobId === inspected && row.title.startsWith("Inspection issues"))).toHaveLength(1);
    expect(cases.filter((row) => row.jobId === complained && row.origin === "sms")).toHaveLength(1);

    // The Seaport manager sees Seaport's buildings and no others, and can't touch Downtown's.
    const mine = new Set(north.map((row) => row.propertyId as string));
    const seen = (await manager.query(api.jobs.list, { companyId, from: NOW, to: NOW + 60 * DAY }));
    expect(seen.filter((row) => row.propertyId && !mine.has(row.propertyId))).toEqual([]);
    const downtown = books.jobs.find((job) => !mine.has(job.propertyId) && job.status === "scheduled")!;
    expect(await refusal(manager.mutation(api.jobs.cancel, { companyId, jobId: downtown._id, reason: "Not mine to cancel" }))).toBeTruthy();
    expect((await t.run((ctx) => ctx.db.get(downtown._id)))!.status).toBe("scheduled");

    report({ company: s.load.name, shifts: 39, crewPlaces: 78, filledFirst, calledOut: calling.length, filledAfterCallouts, shiftsDone: done, withTheOffice: short.length, contracts: contracts.length, invoices: fees.length, collected: collected / 100, messages: books.messages.length, creditsUsed: books.charged, seen: seen.length, seconds: Math.round((performance.now() - began) / 1000) });
  }, 300_000);
});
