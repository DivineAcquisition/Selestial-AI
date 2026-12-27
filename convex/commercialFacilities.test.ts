/**
 * @vitest-environment edge-runtime
 *
 * A building's crew and shifts, through Dispatch's own offers and texts: regulars first, a callout covered without touching
 * the shifts after it, a warning once while a shift is close and short, and what each role may do.
 *
 * FACILITY_SCREENS_OUT records this backend's own answers for the visual check (tests/visual/app.mjs "facility-*").
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, setup } from "../tests/dispatchHarness";
import { addMember, company, dispatchJob, HOUR, JOB_START, NOW, refusal, start } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const DAY = 24 * HOUR;
type S = Awaited<ReturnType<typeof setup>>;
type Save = Omit<(typeof api.commercialFacilities.save)["_args"], "companyId" | "propertyId" | "revision">;

async function site(names: Parameters<typeof setup>[0] = ["Lena", "Rosa", "Mia"]) {
  const s = await setup(names);
  await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { kind: "office", label: "Northwind HQ" }));
  return s;
}
const view = async (s: S, as = s.as) => {
  const answer = await as.query(api.commercialFacilities.view, { companyId: s.companyId, propertyId: s.place.propertyId, asOf: Date.now() });
  if (!answer?.allowed) throw new Error("expected the building");
  return answer;
};
const save = async (s: S, change: Save, as = s.as) => as.mutation(api.commercialFacilities.save, { companyId: s.companyId, propertyId: s.place.propertyId, revision: (await view(s)).revision, ...change });
const team = (regularIds: Id<"cleaners">[], backupIds: Id<"cleaners">[] = []) => [{ regularIds, backupIds }];
const details = { billingContactId: null, managerContactId: null, supervisorId: null, alertHours: 4, requiredSkills: [] };
const check = async (s: S) => {
  await s.t.mutation(internal.commercialFacilities.sweep, {});
  await flush(s.t);
};
const alerts = (s: S) => s.t.run((ctx) => ctx.db.query("facilityAlerts").collect());
const notices = (s: S) => s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).filter((row) => row.dedupeKey.includes(":site_short:")));

describe("a building's crew and shifts", () => {
  let undo: () => void;
  // The first call loads the whole backend, which is not what any one test measures.
  beforeAll(async () => void (await company(start(), "warm-up", "Warm Up")), 30_000);
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("asks the regular first, covers a callout with a backup, and leaves the next shift and the team alone", async () => {
    const s = await site();
    // Mia is the backup; Lena would come first by name; Rosa is the regular.
    await save(s, { teams: team([s.cleaners.Rosa], [s.cleaners.Mia]) });
    for (const cleanerId of Object.values(s.cleaners)) await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [2, 4].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1_020 })) });
    await s.autonomous();
    const tonight = await dispatchJob(s.as, s.companyId, s.place);
    const thursday = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 2 * DAY, endsAt: JOB_START + 2 * DAY + 2 * HOUR });
    await flush(s.t);
    for (const jobId of [tonight, thursday]) expect((await s.job(jobId)).assignments.map((row) => row.cleanerId)).toEqual([s.cleaners.Rosa]);
    const shift = async (jobId: Id<"jobs">) => (await view(s)).shifts.find((row) => row.jobId === jobId)!;
    // An offer is not cover.
    expect(await shift(tonight)).toMatchObject({ cover: "uncovered", offersOut: 1, open: 1, crew: [{ stage: "offered", site: "regular" }] });

    const offers = await s.t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((row) => row.status === "offered"));
    for (const row of offers) await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: row._id, answer: "accepted" });
    await flush(s.t);
    expect(await shift(tonight)).toMatchObject({ cover: "covered", crew: [{ stage: "accepted" }] });

    const before = (await view(s)).teams;
    await s.as.mutation(api.dispatchOps.recordCannotAttend, { companyId: s.companyId, assignmentId: offers.find((row) => row.jobId === tonight)!._id, reason: "Sick" });
    await flush(s.t);
    expect(await shift(tonight)).toMatchObject({ cover: "uncovered", crew: [{ stage: "offered", name: "Mia", site: "backup" }] });
    expect(await shift(thursday)).toMatchObject({ cover: "covered", crew: [{ stage: "accepted", name: "Rosa" }] });
    expect((await view(s)).teams).toEqual(before);

    const options = (await s.as.query(api.commercialFacilities.replacements, { companyId: s.companyId, jobId: tonight, asOf: Date.now() }))!;
    expect(options.candidates.map((row) => row.name)).toEqual(["Lena"]);
    expect(options.unavailable).toEqual([{ name: "Rosa", reason: "said they cannot attend this visit" }]);
  });

  it("warns once while a shift is close and short, and again only if it loses someone after being covered", async () => {
    const s = await site(["Lena"]);
    const manager = await addMember(s.t, s.as, s.companyId, "sam-supervisor", "manager");
    await addMember(s.t, s.as, s.companyId, "olly-office", "office");
    const supervisorId = (await manager.query(api.commercialFacilities.view, { companyId: s.companyId, propertyId: s.place.propertyId, asOf: NOW }).then((row) => (row?.allowed ? row.options!.members : []))).find((row) => row.name === "sam-supervisor")!.id;
    await save(s, { details: { ...details, supervisorId, alertHours: 6 } });
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await check(s);
    expect(await alerts(s)).toHaveLength(0); // A day away.

    vi.setSystemTime(JOB_START - 5 * HOUR);
    await check(s);
    await check(s);
    expect(await alerts(s)).toMatchObject([{ jobId, open: 1 }]);
    // The supervisor and the Owner; not the office.
    const told = await notices(s);
    expect(told).toHaveLength(2);
    const email = await s.t.run(async (ctx) => (await ctx.db.query("messages").collect()).find((row) => row.dedupeKey.includes(":site_short:"))!);
    if (email.status !== "not_sent") expect(email.body).toMatch(/0 of 1 place is accepted/);
    expect((await view(s)).shifts[0]!.alertedAt).toBe(JOB_START - 5 * HOUR);

    const assignmentId = await s.as.mutation(api.assignments.offer, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena, respondBy: Date.now() + HOUR, payCents: 8_000 });
    await check(s);
    expect((await alerts(s))[0]!.clearedAt).toBeUndefined(); // Offered isn't covered.
    await s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId, answer: "accepted" });
    await check(s);
    expect((await alerts(s))[0]!.clearedAt).toBeDefined();
    await s.as.mutation(api.dispatchOps.recordCannotAttend, { companyId: s.companyId, assignmentId, reason: "Car broke down" });
    await check(s);
    expect(await alerts(s)).toHaveLength(2);
    expect(await notices(s)).toHaveLength(4);
  });

  it("goes on to the next person when someone Dispatch was asking about is offered a place by hand", async () => {
    const s = await site(["Lena", "Rosa"]);
    await save(s, { teams: team([s.cleaners.Lena]) });
    const manager = await addMember(s.t, s.as, s.companyId, "sam", "manager");
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    const proposed = () => s.t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending" && row.about?.id === jobId).map((row) => (row.proposal?.kind === "offer_assignment" ? row.proposal.cleanerId : null)));
    expect(await proposed()).toEqual([s.cleaners.Lena]);
    await s.t.run((ctx) => ctx.db.patch(jobId, { requiredCrew: 2 }));
    // A Manager asks without seeing pay; it comes from the cleaner's own rate.
    const options = (await manager.query(api.commercialFacilities.replacements, { companyId: s.companyId, jobId, asOf: Date.now() }))!;
    expect(options.candidates.map((row) => [row.name, row.site, row.payCents])).toEqual([["Lena", "regular", null], ["Rosa", null, null]]);
    await manager.mutation(api.commercialFacilities.ask, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena });
    expect((await s.job(jobId)).assignments).toMatchObject([{ cleanerId: s.cleaners.Lena, status: "offered", payCents: 8_000 }]);
    expect(await proposed()).toEqual([s.cleaners.Rosa]);
    expect(await refusal(manager.mutation(api.commercialFacilities.ask, { companyId: s.companyId, jobId, cleanerId: s.cleaners.Lena }))).toMatch(/already has an open offer/);
  });

  it("rechecks a skill the building asked for after the offer went out", async () => {
    const s = await site(["Lena"]);
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    await save(s, { details: { ...details, requiredSkills: ["Floor machine"] } });
    const [offer] = (await s.job(jobId)).assignments;
    expect((await s.t.query(api.links.offer, { token: linkFor(s.phone.Lena, "offer") }))!.offer!.requiredSkills).toEqual([expect.stringMatching(/floor machine/i)]);
    expect(await refusal(s.as.mutation(api.assignments.recordAnswer, { companyId: s.companyId, assignmentId: offer!._id, answer: "accepted" }))).toMatch(/does not have a skill this job needs/);
    expect((await view(s)).shifts[0]).toMatchObject({ cover: "uncovered" });
  });

  it("covers an overnight shift, says the day it ends, and shows the crew what the site asks", async () => {
    const s = await site(["Lena"]);
    await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { details: { serviceWindow: { from: "21:00", to: "06:00" } } }));
    await save(s, { details: { ...details, entryRules: "Sign in at the front desk", storage: "Closet by the freight elevator" } });
    const night = { startsAt: Date.UTC(2027, 2, 3, 4), endsAt: Date.UTC(2027, 2, 3, 11) }; // Tue 10 PM to Wed 5 AM
    await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId: s.cleaners.Lena, windows: [{ weekday: 2, startMinute: 21 * 60, endMinute: 1440 }, { weekday: 3, startMinute: 0, endMinute: 6 * 60 }] });
    const { jobToken } = await accepted(s, night);
    const page = (await s.t.query(api.links.job, { token: jobToken }))!;
    expect(JSON.stringify(page)).toContain("ends Wed, Mar 3 at 5:00 AM");
    expect(JSON.stringify(page)).toContain("Closet by the freight elevator");
    expect((await view(s)).shifts[0]).toMatchObject({ cover: "covered", outside: null });
  });

  it("puts texts and times on the building's clock when it isn't the company's", async () => {
    const s = await site(["Lena"]);
    await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { timezone: "America/Denver" }));
    await s.autonomous();
    await dispatchJob(s.as, s.companyId, s.place);
    await flush(s.t);
    const offer = (await s.t.query(api.links.offer, { token: linkFor(s.phone.Lena, "offer") }))!.offer!;
    expect(offer.when).toBe("Tue, Mar 2 at 9:00 AM MST");
  });

  it("warns about a long week without stopping anyone", async () => {
    const s = await site(["Lena"]);
    await s.as.mutation(api.dispatchOps.setPolicy, { companyId: s.companyId, policy: { weeklyHoursMark: 3 } } as never);
    await save(s, { teams: team([s.cleaners.Lena]) });
    await accepted(s);
    const second = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 3 * HOUR, endsAt: JOB_START + 5 * HOUR });
    await flush(s.t);
    const shift = (await view(s)).shifts.find((row) => row.jobId === second)!;
    expect(shift.crew[0]).toMatchObject({ name: "Lena", stage: "offered", hours: "4 hours booked or worked that week, over your 3-hour mark" });
  });

  it("shows a booked shift that runs into a closure, and cancels nothing", async () => {
    const s = await site(["Lena"]);
    const jobId = await dispatchJob(s.as, s.companyId, s.place);
    await save(s, { closures: [{ from: "2027-03-02", to: "2027-03-02", reason: "Election day" }] });
    expect((await view(s)).shifts[0]).toMatchObject({ jobId, closed: "Election day", status: "scheduled" });
    expect(await refusal(save(s, { closures: [{ from: "2027-03-05", to: "2027-03-02", reason: "Backwards" }] }))).toMatch(/isn't before it/);
  });

  it("keeps codes, other companies and stale edits out, and lets the office read but not change", async () => {
    const s = await site(["Lena"]);
    expect(await refusal(save(s, { details: { ...details, entryRules: "Alarm code 4471" } }))).toMatch(/access instructions/);
    const office = await addMember(s.t, s.as, s.companyId, "olly", "office");
    expect((await view(s, office)).options).toBeNull();
    expect(await refusal(save(s, { teams: team([s.cleaners.Lena]) }, office))).toMatch(/Owner|Manager|allowed|permission/i);
    await save(s, { teams: team([s.cleaners.Lena]) });
    expect(await refusal(s.as.mutation(api.commercialFacilities.save, { companyId: s.companyId, propertyId: s.place.propertyId, revision: 0, teams: [] }))).toMatch(/Someone else saved/);

    const other = await company(s.t, "owner-b", "Beta Cleaning");
    await refusal(other.as.query(api.commercialFacilities.view, { companyId: other.companyId, propertyId: s.place.propertyId, asOf: NOW }));
    await refusal(other.as.query(api.commercialFacilities.view, { companyId: s.companyId, propertyId: s.place.propertyId, asOf: NOW }));
    const stranger = await other.as.mutation(api.cleaners.create, { companyId: other.companyId, name: "Stranger", engagement: "contractor", skills: [] });
    await refusal(save(s, { teams: team([stranger]) }));
    // A home has no building crew.
    await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { kind: "home" }));
    expect(await s.as.query(api.commercialFacilities.view, { companyId: s.companyId, propertyId: s.place.propertyId, asOf: NOW })).toBeNull();
  });

  it("lists every building, the ones that need someone first", async () => {
    const s = await site(["Lena", "Rosa", "Mia"]);
    const { t, as, companyId, cleaners } = s;
    const owner = (await view(s)).options!.members[0]!.id;
    await save(s, { details: { ...details, supervisorId: owner, alertHours: 30, entryRules: "Sign in at the front desk. Doors lock at 9 PM.", storage: "Closet by the freight elevator", equipment: "Client's floor machine; bring our own vacuum", safety: "Server room is off limits", requiredSkills: ["Floor care"] }, closures: [{ from: "2027-03-09", to: "2027-03-09", reason: "Inventory day" }], teams: team([cleaners.Lena], [cleaners.Rosa]) });
    for (const cleanerId of [cleaners.Lena, cleaners.Mia]) await as.mutation(api.cleaners.update, { companyId, cleanerId, skills: ["Floor care"] });
    const second = await as.mutation(api.properties.create, { companyId, customerId: s.place.customerId, kind: "commercial", label: "Harbor Clinic", address: { line1: "9 Bay St", city: "Austin", region: "TX", postalCode: "78701" } });
    await as.mutation(api.commercialFacilities.save, { companyId, propertyId: second, revision: 0, teams: team([cleaners.Rosa]) });
    const ids: Id<"jobs">[] = [];
    for (const week of [0, 1]) for (const place of [s.place, { ...s.place, propertyId: second }]) ids.push(await dispatchJob(as, companyId, place, { startsAt: JOB_START + week * 7 * DAY, endsAt: JOB_START + week * 7 * DAY + 2 * HOUR }));
    await t.run((ctx) => ctx.db.patch(ids[0]!, { requiredCrew: 2 }));
    const give = async (jobId: Id<"jobs">, cleanerId: Id<"cleaners">) => {
      const assignmentId = await as.mutation(api.assignments.offer, { companyId, jobId, cleanerId, respondBy: Date.now() + HOUR, payCents: 8_000 });
      await as.mutation(api.assignments.recordAnswer, { companyId, assignmentId, answer: "accepted" });
    };
    await give(ids[0]!, cleaners.Lena);
    await give(ids[1]!, cleaners.Rosa);
    await check(s);
    const board = await as.query(api.commercialFacilities.board, { companyId, asOf: NOW });
    if (!board.allowed) throw new Error("expected the board");
    expect(board.rows.map((row) => [row.name, row.shifts, row.covered, row.short, row.alerted])).toEqual([["Northwind HQ", 1, 0, 1, true], ["Harbor Clinic", 1, 1, 0, false]]);
    // The week by building: who is on each shift and the places still open, on the building's own evening.
    expect(board.days).toHaveLength(7);
    const [north, harbor] = board.rows;
    expect(north!.week).toMatchObject([{ jobId: ids[0], date: "2027-03-02", required: 2, open: 1, offersOut: 0, people: [{ name: "Lena", stage: "accepted" }] }]);
    expect(harbor!.week).toMatchObject([{ open: 0, people: [{ name: "Rosa", stage: "accepted" }] }]);
    expect(board.days).toContain("2027-03-02");
    const office = await addMember(t, as, companyId, "office-week", "office");
    const seen = await office.query(api.commercialFacilities.board, { companyId, asOf: NOW });
    expect(seen).toMatchObject({ allowed: true, canManage: false });
    expect(JSON.stringify(seen)).not.toMatch(/pay|cents/i);
    if (process.env.FACILITY_SCREENS_OUT) {
      const answers = {
        propertyId: s.place.propertyId,
        customerId: s.place.customerId,
        "clients:profile": await as.query(api.clients.profile, { companyId, customerId: s.place.customerId } as never),
        "clientProperties:detail": await as.query(api.clientProperties.detail, { companyId, propertyId: s.place.propertyId }),
        "commercialFacilities:board": board,
        "commercialFacilities:view": await view(s),
        "commercialFacilities:replacements": await as.query(api.commercialFacilities.replacements, { companyId, jobId: ids[0]!, asOf: NOW }),
      };
      writeFileSync(process.env.FACILITY_SCREENS_OUT, `${JSON.stringify(answers, null, 1)}\n`);
    }
  });
});
