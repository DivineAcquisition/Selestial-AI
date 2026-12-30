/**
 * The Buildings pages as the server answers them: one made-up company on Monday, December 14, 2026, with a building under a real
 * signed contract. It takes one shift through every step the pages draw, and checks each is told as it happened. Run with
 * BUILDING_SCREENS_OUT=1 it also writes tests/fixtures/buildingScreens.json, which the page tests and pictures are drawn from.
 *
 * @vitest-environment edge-runtime
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { accept, begin, contractOf, priced, setup } from "../tests/commercialHarness";
import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { addMember, company, dispatchCleaner, readyMessaging, refusal } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { coverJob } from "./lib/dispatch/workflow";
import { generateVisits } from "./lib/sales/plans";

const NOW = Date.UTC(2026, 11, 14, 15);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (iso: string | number) => vi.setSystemTime(typeof iso === "string" ? new Date(iso) : iso);
const ALL = [1, 2, 3, 4, 5, 6];
/** An evening in Chicago in December: `hour` on the 24-hour clock. */
const evening = (day: number, hour: number) => Date.UTC(2026, 11, day, hour + 6);

let undo: () => void;
beforeEach(() => void (undo = dispatchTestEnv()));
afterEach(() => undo());

async function world() {
  at("2026-03-02T15:00:00Z");
  const s = await setup("operate");
  const { t, as, companyId } = s;
  await readyMessaging(t, companyId, "Harbor Clean Co.");
  const { draftId, rows } = await priced(s, ["hq"]);
  const { setupId } = await accept(s, draftId);
  const planId = await begin(s, setupId, "hq", "2026-04-01");
  const contractId = await contractOf(s, setupId);
  const propertyId = rows[0]!.propertyId;
  await t.run(async (ctx) => {
    // The visits of the spring are not what these pages show.
    for (const table of ["jobs", "planVisits", "tasks", "approvals", "assignments"] as const) for (const row of await ctx.db.query(table).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query("cleaners").collect()) await ctx.db.delete(row._id);
    // Of the monthly work, one piece lost its day this month: a person decides when it happens.
    for (const row of await ctx.db.query("scopeObligations").collect()) await (row.task === "Detail floors" ? ctx.db.patch(row._id, { period: "2026-12", dueDate: "2026-12-04" }) : ctx.db.delete(row._id));
    await ctx.db.patch(companyId, { name: "Harbor Clean Co." });
    await ctx.db.patch(propertyId, { label: "Northwind HQ", kind: "office", address: { line1: "12 Elm Street", city: "Chicago", region: "IL", postalCode: "60602" }, parking: "Behind the building", crewNotes: "Start on the third floor.", clientNotes: "No scented products.", officeNotes: "Renewal talk in January.", accessInstructions: "Badge box by the loading dock. Code 0000.", details: { squareFeet: 18_500, floors: 3, occupants: 120, serviceDays: [1, 3, 5], serviceWindow: { from: "18:00", to: "22:00" } } });
  });

  at("2026-12-08T15:00:00Z");
  await addMember(t, as, companyId, "dana-cruz", "manager");
  const office = await addMember(t, as, companyId, "omar-office", "office");
  const dana = t.withIdentity({ subject: "dana-cruz", issuer: "https://test", tokenIdentifier: "https://test|dana-cruz" });
  const members = await t.run(async (ctx) => {
    const found: Record<string, Id<"members">> = {};
    for (const row of await ctx.db.query("members").collect()) {
      await ctx.db.patch(row._id, { name: row.role === "owner" ? "Rae Owner" : row.role === "manager" ? "Dana Cruz" : "Sam Reyes" });
      found[row.role] = row._id;
    }
    return found;
  });
  const who: Record<string, Id<"cleaners">> = {};
  const person = async (name: string, days: number[], skills: string[] = []) => {
    who[name.split(" ")[0]!] = await dispatchCleaner(as, companyId, name, { skills, areas: ["60602"], hourlyCents: 2_200 });
    await as.mutation(api.availability.setWeek, { companyId, cleanerId: who[name.split(" ")[0]!]!, windows: days.map((weekday) => ({ weekday, startMinute: 15 * 60, endMinute: 24 * 60 - 1 })) });
  };
  await person("Lena Voss", [1, 3], ["floor care"]);
  await person("Theo Marsh", [1, 3], ["floor care"]);
  await person("Mia Kerr", [2, 3, 4, 6], ["floor care"]);
  await person("Omar Diaz", [3, 5], ["floor care"]);
  await person("Nia Cole", [5], ["floor care"]);
  for (const name of ["Rosa Mendez", "Ana Ruiz", "Ivy Chen", "Bea Thompson", "Jo Park"]) await person(name, name.startsWith("Ivy") ? [5] : ALL);
  // Dispatch fills a new shift by itself, and asks before it replaces anyone.
  for (const [action, level] of [["dispatch.request_acceptance", "execute"], ["dispatch.send_replacement_offer", "propose"], ["dispatch.run_backup_coverage", "propose"], ["dispatch.send_reminder", "execute"]] as const) await as.mutation(api.permissions.set, { companyId, action, level });
  const contact = await t.run((ctx) => ctx.db.insert("clientContacts", { companyId, customerId: s.customerId, name: "Carla Dunn", title: "Facility manager", phone: "+13125550148", email: "carla@northwind.example", roles: ["primary"], propertyIds: [], status: "active", createdAt: NOW, updatedAt: NOW }));
  const billing = await t.run((ctx) => ctx.db.insert("clientContacts", { companyId, customerId: s.customerId, name: "Priya Nair", title: "Accounts", phone: "+13125550119", roles: ["billing"], propertyIds: [], status: "active", createdAt: NOW, updatedAt: NOW }));
  await t.run((ctx) => ctx.db.insert("clientContacts", { companyId, customerId: s.customerId, name: "Sam Okafor", phone: "+13125550171", roles: ["site"], propertyIds: [propertyId], status: "active", createdAt: NOW, updatedAt: NOW }));

  const save = async (id: Id<"properties">, change: Record<string, unknown>) => {
    const now = await as.query(api.commercialFacilities.view, { companyId, propertyId: id, asOf: Date.now() });
    await as.mutation(api.commercialFacilities.save, { companyId, propertyId: id, revision: now?.allowed ? now.revision : 0, ...change } as never);
  };
  const team = (regular: string[], backup: string[] = []) => [{ regularIds: regular.map((name) => who[name]!), backupIds: backup.map((name) => who[name]!) }];
  await save(propertyId, {
    teams: team(["Lena", "Theo"], ["Mia", "Rosa"]),
    closures: [{ from: "2026-12-25", to: "2026-12-25", reason: "Christmas" }],
    details: { billingContactId: billing, managerContactId: contact, supervisorId: members.manager!, alertHours: 4, entryRules: "Sign in at the front desk. Doors lock at 9 PM.", storage: "Closet by the freight elevator", equipment: "Their floor machine, our vacuum", safety: "Stay out of the server room", requiredSkills: ["floor care"] },
  });

  const answer = async (jobId: Id<"jobs">, answers: Record<string, "accepted" | "declined">) => {
    await flush(t);
    for (const row of await t.run(async (ctx) => (await ctx.db.query("assignments").collect()).filter((item) => item.jobId === jobId && item.status === "offered"))) {
      const name = Object.entries(who).find(([, id]) => id === row.cleanerId)![0];
      const said = answers[name] ?? answers.all;
      if (said) await as.mutation(api.assignments.recordAnswer, { companyId, assignmentId: row._id, answer: said });
    }
    await flush(t);
  };
  // By December the plan has made its visits up to now.
  await t.run((ctx) => ctx.db.patch(planId, { generatedThrough: "2026-12-08" }));
  await t.run(async (ctx) => generateVisits(ctx, (await ctx.db.get(planId))!, { kind: "system" }));
  await flush(t);
  const jobs = async (id: Id<"properties">) =>
    t.run(async (ctx) => Object.fromEntries((await ctx.db.query("jobs").collect()).filter((row) => row.propertyId === id && row.status !== "cancelled").map((row) => [new Date(row.startsAt - 6 * HOUR).toISOString().slice(5, 10), row._id])));
  /** The bid is for two people each evening. */
  const two = async (jobId: Id<"jobs">) => {
    await t.run((ctx) => ctx.db.patch(jobId, { requiredCrew: 2 }));
    await t.run(async (ctx) => void (await coverJob(ctx as never, jobId)));
    await flush(t);
  };
  const hq = await jobs(propertyId);
  // Dispatch looks a week ahead, so each evening is asked for when it comes near.
  const ask = async (days: string[]) => {
    for (const day of days) {
      await two(hq[day]!);
      await answer(hq[day]!, { all: "accepted" });
    }
  };
  await t.run(async (ctx) => void (await Promise.all(Object.values(hq).map((id) => ctx.db.patch(id, { requiredCrew: 2 })))));
  await ask(["12-09", "12-11", "12-14"]);

  /** A visit before today, worked and reported. */
  const worked = async (day: number) => {
    at(evening(day, 20));
    await t.run(async (ctx) => {
      const job = (await ctx.db.get(hq[`12-${String(day).padStart(2, "0")}`]!))!;
      for (const row of (await ctx.db.query("assignments").collect()).filter((item) => item.jobId === job._id && item.status === "accepted")) await ctx.db.patch(row._id, { checkIn: { at: job.startsAt }, completion: { submittedAt: job.endsAt, incomplete: false } });
      for (const item of (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === job._id)) await ctx.db.patch(item._id, { state: "done", at: job.endsAt - 20 * MINUTE });
      await ctx.db.patch(job._id, { status: "completed", completionReportedAt: job.endsAt });
    });
  };
  await worked(9);
  at("2026-12-10T15:30:00Z");
  const form = (await dana.query(api.commercialInspections.forJob, { companyId, jobId: hq["12-09"]! }))!;
  await dana.mutation(api.commercialInspections.save, { companyId, jobId: hq["12-09"]!, revision: form.revision, items: form.items.map((item) => ({ itemId: item.itemId, outcome: "pass" as const })), finish: true });
  at("2026-12-11T16:00:00Z");
  await ask(["12-16"]);
  await worked(11);

  // Four more buildings, each with a crew of its own.
  const places: Record<string, Id<"properties">> = { "Northwind HQ": propertyId };
  const other = async (label: string, client: string, line1: string, city: string, crew: string[], shifts: [number, number, number][], supervisor = false) => {
    const customerId = await as.mutation(api.customers.create, { companyId, name: client, kind: "commercial" });
    const id = await as.mutation(api.properties.create, { companyId, customerId, kind: "commercial", address: { line1, city, region: "IL", postalCode: "60602" } });
    await t.run((ctx) => ctx.db.patch(id, { label }));
    places[label] = id;
    await save(id, { teams: team(crew), ...(supervisor ? { details: { billingContactId: null, managerContactId: null, supervisorId: members.manager!, alertHours: 4, requiredSkills: [] } } : {}) });
    for (const [day, from, hours] of shifts) {
      const jobId = await as.mutation(api.jobs.create, { companyId, customerId, propertyId: id, serviceType: "Office cleaning", scope: "The usual evening clean.", startsAt: evening(day, from), endsAt: evening(day, from) + hours * HOUR, priceCents: 24_000 });
      if (crew.length > 1) await two(jobId);
      await answer(jobId, { ...Object.fromEntries(crew.filter((name) => name !== "Ivy").map((name) => [name, "accepted" as const])) });
    }
  };
  at("2026-12-13T16:00:00Z");
  await other("Harbor Clinic", "Harbor Health", "300 Lake Street", "Evanston", ["Rosa", "Ana"], [[14, 19, 3], [16, 19, 3]], true);
  await other("Pulse Gym", "Pulse Fitness", "88 West Adams", "Chicago", ["Bea"], [14, 15, 16, 17].map((day) => [day, 20, 3] as [number, number, number]));
  await other("First Mutual", "First Mutual Bank", "41 Oak Avenue", "Oak Park", ["Mia"], [[15, 18, 3], [17, 18, 3], [19, 18, 3]]);
  await other("Lakeside School Office", "Lakeside Schools", "9 Shore Road", "Skokie", ["Jo"], [14, 15, 16, 17, 18].map((day) => [day, 16, 2] as [number, number, number]));

  // Monday morning: Friday's offers go out, then Theo calls out of Wednesday.
  at(NOW - 55 * MINUTE);
  const harborFriday = await as.mutation(api.jobs.create, { companyId, customerId: (await t.run((ctx) => ctx.db.get(places["Harbor Clinic"]!)))!.customerId, propertyId: places["Harbor Clinic"]!, serviceType: "Office cleaning", scope: "The usual evening clean.", startsAt: evening(18, 19), endsAt: evening(18, 22), priceCents: 24_000 });
  await two(harborFriday);
  await answer(harborFriday, { Rosa: "accepted" });
  const friday = hq["12-18"]!;
  await t.run(async (ctx) => void (await coverJob(ctx as never, friday)));
  await flush(t);
  at(NOW - 20 * MINUTE);
  const wednesday = hq["12-16"]!;
  const theo = await t.run(async (ctx) => (await ctx.db.query("assignments").collect()).find((row) => row.jobId === wednesday && row.cleanerId === who.Theo && row.status === "accepted")!._id);
  await as.mutation(api.dispatchOps.recordCannotAttend, { companyId, assignmentId: theo, reason: "Sick today" });
  await flush(t);
  at(NOW);

  const work = (jobId: Id<"jobs">, by = as) => by.query(api.commercialFacilities.work, { companyId, jobId, asOf: Date.now() });
  const board = async (by = as) => {
    const found = await by.query(api.commercialFacilities.board, { companyId, asOf: Date.now() });
    if (!found.allowed) throw new Error("expected the buildings");
    return found;
  };
  const view = async (id = propertyId, by = as) => {
    const found = await by.query(api.commercialFacilities.view, { companyId, propertyId: id, asOf: Date.now() });
    if (!found?.allowed) throw new Error("expected the building");
    return found;
  };
  const pending = () => t.run(async (ctx) => (await ctx.db.query("approvals").collect()).filter((row) => row.status === "pending" && row.proposal?.kind === "offer_assignment"));
  return { ...s, office, dana, who, hq, wednesday, friday, harborFriday, propertyId, places, setupId, contractId, planId, answer, work, board, view, pending, save };
}

type World = Awaited<ReturnType<typeof world>>;
const wed = async (w: World) => (await w.work(w.wednesday))!;
const onBoard = async (w: World, jobId: Id<"jobs">) => (await w.board()).rows.flatMap((row) => row.week).find((row) => row.jobId === jobId)!;
const decide = async (w: World, jobId: Id<"jobs">, decision: "approved" | "skipped" = "approved") => {
  const pick = (await w.pending()).find((row) => row.about?.id === jobId)!;
  await w.dana.mutation(api.approvals.decide, { companyId: w.companyId, approvalId: pick._id, decision });
  await flush(w.t);
};
const callOut = async (w: World, jobId: Id<"jobs">, name: string, reason: string) => {
  const held = await w.t.run(async (ctx) => (await ctx.db.query("assignments").collect()).find((row) => row.jobId === jobId && row.cleanerId === w.who[name] && row.status === "accepted")!._id);
  await w.as.mutation(api.dispatchOps.recordCannotAttend, { companyId: w.companyId, assignmentId: held, reason });
  await flush(w.t);
};

/** Everything the pages of one building ask for at this moment, as this person is answered. */
const RECORD = Boolean(process.env.BUILDING_SCREENS_OUT);
const seen: Record<string, unknown> = {};
async function record(w: World, name: string, by = w.as) {
  if (!RECORD) return;
  const c = { companyId: w.companyId };
  const asOf = Date.now();
  const board = await w.board(by);
  const views: Record<string, unknown> = {};
  const work: Record<string, unknown> = {};
  const replacements: Record<string, unknown> = {};
  const happened: Record<string, unknown> = {};
  const inspections: Record<string, unknown> = {};
  for (const row of board.rows) {
    const found = await w.view(row.propertyId, by);
    views[row.propertyId] = found;
    happened[row.propertyId] = await by.query(api.commercialFacilities.happened, { ...c, propertyId: row.propertyId, asOf });
    inspections[row.propertyId] = await by.query(api.commercialInspections.forProperty, { ...c, propertyId: row.propertyId, asOf });
    for (const shift of found.shifts) {
      work[shift.jobId] = await w.work(shift.jobId, by);
      if (shift.open > 0) replacements[shift.jobId] = await by.query(api.commercialFacilities.replacements, { ...c, jobId: shift.jobId, asOf });
    }
  }
  seen[name] = { now: asOf, board, views, work, replacements, happened, inspections };
}

it("tells one shift as it happened: a call-out, a pick, a yes and an answer", async () => {
  const w = await world();
  const { t, as, companyId } = w;
  await record(w, "yes");
  await record(w, "office", w.office);
  const first = await wed(w);
  expect(first).toMatchObject({ state: "needs_yes", out: [{ name: "Theo Marsh", cause: "drop", said: "Sick today" }], asked: [{ name: "Lena Voss", state: "yes", by: { name: "Dispatch" } }], picks: [{ name: "Mia Kerr", at: NOW - 20 * MINUTE, minutes: 20 }] });
  expect(await onBoard(w, w.wednesday)).toMatchObject({ state: "needs_yes", open: 1, picks: [{ cleanerId: w.who.Mia }] });
  expect(await onBoard(w, w.friday)).toMatchObject({ state: "waiting", offersOut: 2 });
  expect(await onBoard(w, w.hq["12-14"]!)).toMatchObject({ state: "covered", picks: [] });
  expect(await w.work(w.hq["12-21"]!)).toMatchObject({ state: "later", opensAt: evening(21, 18) - 7 * 24 * HOUR });
  // What it says happens next is only what is switched on.
  expect((await w.work(w.hq["12-14"]!))!.next).toEqual({ remindsAt: evening(14, 16), quality: true });
  await as.mutation(api.permissions.set, { companyId, action: "dispatch.send_reminder", level: "off" });
  expect((await w.work(w.hq["12-14"]!))!.next.remindsAt).toBeNull();
  await as.mutation(api.permissions.set, { companyId, action: "dispatch.send_reminder", level: "execute" });
  const options = (await as.query(api.commercialFacilities.replacements, { companyId, jobId: w.wednesday, asOf: NOW }))!;
  // Everyone was looked at. A reason is given for the building's own people who can't go.
  expect([options.checked, options.candidates.map((row) => row.name), options.unavailable.map((row) => row.name)]).toEqual([10, ["Mia Kerr", "Omar Diaz"], ["Rosa Mendez", "Theo Marsh"]]);

  // The office reads the same story without what Theo wrote, and may not say yes to it.
  expect(await w.work(w.wednesday, w.office)).toMatchObject({ state: "needs_yes", out: [{ name: "Theo Marsh", said: null }] });
  expect(JSON.stringify([await w.work(w.wednesday, w.dana), await w.board(w.dana), await as.query(api.commercialFacilities.happened, { companyId, propertyId: w.propertyId, asOf: NOW })])).not.toMatch(/pay|cents/i);
  expect(await refusal(w.office.mutation(api.approvals.decide, { companyId, approvalId: first.picks[0]!.approvalId, decision: "approved" }))).toMatch(/Owner|Manager|allowed|permission/i);

  await decide(w, w.wednesday);
  await record(w, "waiting");
  expect(await wed(w)).toMatchObject({ state: "waiting", picks: [], asked: [{ name: "Lena Voss" }, { name: "Mia Kerr", state: "waiting", by: { kind: "person", name: "Dana Cruz" } }] });
  expect(Math.round(((await wed(w)).asked[1]!.until - NOW) / MINUTE)).toBe(20);

  at(NOW + 9 * MINUTE);
  for (const jobId of [w.wednesday, w.friday, w.harborFriday]) await w.answer(jobId, { all: "accepted" });
  await record(w, "covered");
  expect(await wed(w)).toMatchObject({ state: "covered", asked: [{ name: "Lena Voss" }, { name: "Mia Kerr", state: "yes" }] });
  expect((await w.board()).rows.flatMap((row) => row.week).every((shift) => shift.state === "covered")).toBe(true);
  const told = (await as.query(api.commercialFacilities.happened, { companyId, propertyId: w.propertyId, asOf: Date.now() }))!.rows;
  const line = (row: (typeof told)[number]) => `${row.who.name} ${row.text}`;
  expect(told.map(line).filter((row) => /Mia|Theo Marsh can/.test(row))).toEqual(["Mia Kerr said yes to Wednesday", "Dispatch asked Mia for Wednesday", "Dana Cruz said yes to Mia for Wednesday", "Dispatch picked Mia for Wednesday", "Theo Marsh can't come Wednesday"]);
  expect(told.map(line)).toContain("Dispatch asked Nia and Omar for Friday");
  expect(told.map(line)).toContain("Rae Owner changed how the building runs, the closed days and the crew");
  expect(told.find((row) => row.text.startsWith("checked"))).toMatchObject({ text: "checked Dec 9's visit", detail: "Passed" });

  // Another company's building, and a home, have no story here.
  const other = await company(t, "owner-b", "Beta Cleaning");
  await refusal(other.as.query(api.commercialFacilities.work, { companyId: other.companyId, jobId: w.wednesday, asOf: NOW }));
  await refusal(other.as.query(api.commercialFacilities.happened, { companyId: other.companyId, propertyId: w.propertyId, asOf: NOW }));
}, 60_000);

it("says when several shifts need a yes, and lets a Supervisor see only the running of them", async () => {
  const w = await world();
  const thursday = await w.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((row) => row.startsAt > evening(17, 0) && row.startsAt < evening(18, 0)));
  const at17 = (label: string) => thursday.find((row) => row.propertyId === w.places[label])!._id;
  await callOut(w, at17("Pulse Gym"), "Bea", "Family emergency");
  await callOut(w, at17("First Mutual"), "Mia", "Car trouble");
  await record(w, "several");
  const states = (await w.board()).rows.filter((row) => row.week.some((shift) => shift.state === "needs_yes"));
  expect(states).toHaveLength(3);
  // The shifts that need a person come first.
  expect((await w.board()).rows.slice(0, 3).map((row) => row.name).sort()).toEqual(["First Mutual", "Northwind HQ", "Pulse Gym"]);

  const supervisor = await addMember(w.t, w.as, w.companyId, "sky-supervisor", "office");
  await w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("members").collect()) if (row.role === "office" && row.name !== "Sam Reyes") await ctx.db.patch(row._id, { role: "supervisor", name: "Sky Ortiz" });
  });
  await record(w, "supervisor", supervisor);
  const story = (await w.work(w.wednesday, supervisor))!;
  expect(story).toMatchObject({ state: "needs_yes", out: [{ said: null }] });
  // A Supervisor offers the place themselves. The suggestion about the same person is closed with it.
  await supervisor.mutation(api.commercialFacilities.ask, { companyId: w.companyId, jobId: w.wednesday, cleanerId: w.who.Mia! });
  await flush(w.t);
  expect(await wed(w)).toMatchObject({ state: "waiting", picks: [], asked: [{ name: "Lena Voss" }, { name: "Mia Kerr", state: "waiting", by: { kind: "person" } }] });
}, 60_000);

it("says when nobody is left to ask, who was asked, and that a person has it", async () => {
  const w = await world();
  await decide(w, w.wednesday);
  at(NOW + 12 * MINUTE);
  await w.answer(w.wednesday, { Mia: "declined" });
  expect(await wed(w)).toMatchObject({ state: "needs_yes", picks: [{ name: "Omar Diaz" }] });
  await decide(w, w.wednesday);
  at((await wed(w)).asked.at(-1)!.until + 1);
  await w.t.mutation(internal.assignments.expireDue, {});
  await flush(w.t);
  await record(w, "nobody");
  const story = await wed(w);
  expect(story).toMatchObject({ state: "yours", picks: [], asked: [{ name: "Lena Voss", state: "yes" }, { name: "Mia Kerr", state: "no" }, { name: "Omar Diaz", state: "no_answer" }] });
  expect(story.question).toBeTruthy();
  // The words for the day are the building's: a paused Dispatch leaves the shift with a person too.
  await w.t.run((ctx) => ctx.db.patch(w.companyId, { pausedAgents: ["dispatch"] }));
  expect(await onBoard(w, w.hq["12-21"]!)).toBeUndefined();
  expect(await w.work(w.hq["12-21"]!)).toMatchObject({ state: "yours" });
}, 60_000);

it("follows the night itself: who is in, what is done, and the end of it", async () => {
  const w = await world();
  const tonight = w.hq["12-14"]!;
  await decide(w, w.wednesday);
  for (const jobId of [w.wednesday, w.friday, w.harborFriday]) await w.answer(jobId, { all: "accepted" });
  const change = (work: (rows: { assignments: Id<"assignments">[]; items: Id<"checklistItems">[] }) => [Id<"assignments"> | Id<"checklistItems"> | Id<"jobs">, Record<string, unknown>][]) =>
    w.t.run(async (ctx) => {
      const rows = {
        assignments: (await ctx.db.query("assignments").collect()).filter((row) => row.jobId === tonight && row.status === "accepted").map((row) => row._id),
        items: (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === tonight).sort((a, b) => a.order - b.order).map((row) => row._id),
      };
      for (const [id, fields] of work(rows)) await ctx.db.patch(id, fields as never);
    });
  const start = evening(14, 18);
  at(start + 48 * MINUTE);
  await change(({ assignments, items }) => [[tonight, { status: "in_progress" }], [assignments[0]!, { checkIn: { at: start - 2 * MINUTE } }], [assignments[1]!, { checkIn: { at: start + 4 * MINUTE } }], [items[0]!, { state: "done", at: start + 31 * MINUTE }]]);
  await record(w, "tonight");
  expect(await onBoard(w, tonight)).toMatchObject({ state: "under_way" });
  expect((await w.work(tonight))!.tonight).toMatchObject({ arrived: [{ at: start - 2 * MINUTE }, { at: start + 4 * MINUTE }], finishedAt: null });
  expect((await w.work(tonight))!.tonight.tasks.filter((row) => row.done)).toHaveLength(1);

  at(evening(14, 20));
  await change(({ assignments, items }) => [...items.map((id) => [id, { state: "done", at: evening(14, 20) - 9 * MINUTE }] as [typeof id, Record<string, unknown>]), ...assignments.map((id) => [id, { completion: { submittedAt: evening(14, 20), incomplete: false } }] as [typeof id, Record<string, unknown>])]);
  await record(w, "finished");
  expect(await w.work(tonight)).toMatchObject({ state: "done", tonight: { finishedAt: evening(14, 20) } });
}, 60_000);

it("records the contract, its tasks and its checks for the pages", async () => {
  if (!RECORD) return;
  const w = await world();
  const { as, companyId, setupId, contractId, propertyId } = w;
  const c = { companyId };
  const asOf = Date.now();
  const out: Record<string, unknown> = { now: NOW, companyId, propertyId, customerId: w.customerId, setupId, contractId, jobId: w.wednesday, places: w.places };
  for (const [key, by] of [["shared", as], ["sharedOffice", w.office]] as const) {
    const answers: Record<string, unknown> = {};
    const add = async (name: string, read: Promise<unknown>) => void (answers[name] = await read.catch(() => null));
    await add("clientProperties:detail", by.query(api.clientProperties.detail, { ...c, propertyId }));
    await add("clients:profile", by.query(api.clients.profile, { ...c, customerId: w.customerId }));
    await add("commercialContracts:forSetup", by.query(api.commercialContracts.forSetup, { ...c, setupId }));
    await add("commercialBilling:contracts", by.query(api.commercialBilling.contracts, c));
    await add("commercialBilling:renewal", by.query(api.commercialBilling.renewal, { ...c, contractId }));
    await add("proposals:setup", by.query(api.proposals.setup, { ...c, setupId }));
    await add("commercialInspections:forJob", by.query(api.commercialInspections.forJob, { ...c, jobId: w.hq["12-11"]! }));
    await add("permissions:list", by.query(api.permissions.list, c).then((all) => ({ ...all, actions: all.actions.filter((row) => row.agent === "dispatch") })));
    out[key] = answers;
  }
  void asOf;
  Object.assign(out, { at: seen });
  writeFileSync(join(process.cwd(), "tests/fixtures/buildingScreens.json"), `${JSON.stringify(out)}\n`);
}, 60_000);
