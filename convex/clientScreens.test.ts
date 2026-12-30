/**
 * The Clients pages as the server answers them: one made-up company on Monday, December 14, 2026. It checks who is said to need
 * someone and why, and what each role is told. Run with CLIENT_SCREENS_OUT=1 it also writes tests/fixtures/clientScreens.json,
 * which the page tests and pictures are drawn from.
 *
 * @vitest-environment edge-runtime
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { addMember, company, start } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { refreshClient } from "./lib/clients/directory";
import { NOT_ALLOWED } from "./lib/errors";
import { blankSpec, defaultModifiers, type Spec } from "./lib/services/spec";

const NOW = Date.UTC(2026, 11, 14, 15);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const notice = { required: false, note: "" };
const page = { numItems: 25, cursor: null };
const told = (at: number) => ({ scope: "Kitchen, bathrooms, floors and dusting", payCents: 6600, offeredAt: at, respondBy: at + HOUR, respondedAt: at + HOUR / 2 });

/** $125 for one bedroom and one bath, $20 for each other. Every other week is the plain price. */
const homes: Spec = {
  ...blankSpec("residential"),
  name: "Standard clean",
  summary: "A full clean.",
  included: [{ id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false }],
  pricing: { method: "bed_bath", baseCents: 10500, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2000, perHalfBathCents: 1000, baseLaborMinutes: 90, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
  modifiers: { ...defaultModifiers(), recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 0 } }] } },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

it("says who needs someone and why, and answers every page of a client", async () => {
  const at = (when: number | string) => vi.setSystemTime(typeof when === "string" ? new Date(when) : when);
  at("2025-12-15T15:00:00Z");
  const t = start();
  const { as, companyId } = await company(t, "rae-owner", "Harbor Clean Co.");
  const manager = await addMember(t, as, companyId, "dana-cruz", "manager");
  const office = await addMember(t, as, companyId, "omar-office", "office");
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("members").collect()) await ctx.db.patch(row._id, { name: row.role === "owner" ? "Rae Owner" : row.role === "manager" ? "Dana Cruz" : "Omar Reyes" });
  });
  const member = async (role: string) => t.run(async (ctx) => (await ctx.db.query("members").collect()).find((row) => row.role === role)!._id);
  const [rae, dana] = [await member("owner"), await member("manager")];

  type Kind = "home" | "short_term_rental" | "office" | "commercial";
  const client = async (name: string, line1: string, city: string, kind: Kind = "home", extra: Record<string, unknown> = {}) => {
    const business = kind === "office" || kind === "commercial";
    const made = await as.mutation(api.clients.create, {
      companyId,
      type: business || kind === "short_term_rental" ? "business" : "person",
      name,
      kind: business ? "commercial" : (kind as "home"),
      contact: { name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, phone: `(312) 555-01${String(name.length + line1.length).padStart(2, "0")}` },
      ...(line1 ? { property: { address: { line1, city, region: "IL", postalCode: "60201" }, kind } } : {}),
      accountOwnerId: rae,
      addAnyway: true,
      ...extra,
    } as never);
    if (!made.created) throw new Error(`${name} was not made`);
    const profile = await as.query(api.clients.profile, { companyId, customerId: made.customerId });
    return { customerId: made.customerId, propertyId: (profile.properties[0]?.id ?? null) as Id<"properties"> };
  };
  type Client = Awaited<ReturnType<typeof client>>;
  const cleaner = (name: string) => as.mutation(api.cleaners.create, { companyId, name, engagement: "contractor", skills: [] }) as Promise<Id<"cleaners">>;
  const visit = async (c: Client, startsAt: number, crew: { yes?: Id<"cleaners">[]; need?: number }, over: Record<string, unknown> = {}) =>
    t.run(async (ctx) => {
      const jobId = await ctx.db.insert("jobs", { companyId, customerId: c.customerId, propertyId: c.propertyId, serviceType: "Standard clean", scope: "Kitchen, bathrooms, floors and dusting", requiredSkills: [], startsAt, endsAt: startsAt + 3 * HOUR, arrivalWindowMinutes: 30, requiredCrew: crew.need ?? 1, status: "scheduled", priceCents: 16500, createdAt: startsAt - 14 * DAY, ...over } as never);
      for (const cleanerId of crew.yes ?? []) await ctx.db.insert("assignments", { companyId, jobId, cleanerId, status: "accepted", role: "support", ...told(startsAt - 5 * DAY) });
      return jobId;
    });

  // ── Hannah: a year of visits every other week, a break in the summer, and a cleaner short on Wednesday ──
  const hannah = await client("Hannah Morales", "107 Birch Street", "Evanston");
  const [jo, ana] = [await cleaner("Jo Park"), await cleaner("Ana Silva")];
  const clock = (iso: string) => Date.parse(iso);
  const past: Id<"jobs">[] = [];
  for (let i = 1; i <= 26; i++) {
    const startsAt = clock("2026-12-02T15:00:00Z") - (26 - i) * 14 * DAY;
    if (startsAt > clock("2026-07-04T00:00:00Z") && startsAt < clock("2026-09-16T00:00:00Z")) continue;
    past.push(await visit(hannah, startsAt, { yes: [jo, ana], need: 2 }, { status: "completed" }));
  }
  await visit(hannah, clock("2026-11-11T15:00:00Z"), { need: 2 }, { status: "cancelled", skipped: true, cancelReason: "Hannah was away" });
  at("2026-12-01T15:00:00Z");
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: homes.category, spec: homes, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  await as.mutation(api.services.approve, { companyId, changeId, hash: (await as.query(api.services.change, { companyId, changeId })).hash, publish: true });
  await as.mutation(api.clientProperties.save, { companyId, customerId: hannah.customerId, propertyId: hannah.propertyId, expectedRevision: 1, kind: "home", details: { bedrooms: 3, bathrooms: 2, squareFeet: 1850, pets: "1 dog" }, parking: "Park on Birch, not in the drive", crewNotes: "Start upstairs. The dog stays in the den.", clientNotes: "Unscented products. Shoes off inside.", accessInstructions: "Side door. The keypad code is 0000, then turn the handle left.", officeNotes: "Ask before moving the piano." } as never);
  at("2026-12-13T15:00:00Z");
  const plan = await as.mutation(api.servicePlans.create, { companyId, ...hannah, serviceId, kind: "recurring", cadence: "every_14_days", startsOn: "2026-12-16", startTime: "09:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 3, bathrooms: 2 }, scopeNote: "Start upstairs.", start: true });
  const change = async () => (await as.query(api.clients.profile, { companyId, customerId: hannah.customerId })).revision;
  await as.mutation(api.clients.update, { companyId, customerId: hannah.customerId, expectedRevision: await change(), name: "Hannah Morales", type: "person", kind: "home", preferences: "Unscented products. Shoes off inside.", communication: { preferredChannel: "sms", bestTime: "mornings", language: "" }, privateNotes: "Gate code is on the access card.", accountOwnerId: rae });
  await as.mutation(api.clients.saveContact, { companyId, customerId: hannah.customerId, name: "Luis Morales", phone: "(312) 555-0177", roles: ["site"], propertyIds: [] });
  // Invoices for her last four visits: three paid, and one issued with the company's terms.
  for (const [i, jobId] of past.slice(-4).entries()) {
    const { invoiceId } = await as.mutation(api.finance.createInvoice, { companyId, jobId });
    await as.mutation(api.finance.issueInvoice, { companyId, invoiceId, revision: (await as.query(api.finance.invoice, { companyId, invoiceId })).revision, dueDate: "2026-12-21" });
    if (i < 3) await as.mutation(api.finance.recordPayment, { companyId, invoiceId, amountCents: 16500, method: "check", receivedOn: "2026-12-01", reference: null, note: null, confirmedReceived: true, clientKey: `client-screens-${i}-000001` });
  }
  await as.mutation(api.clientBilling.addCredit, { companyId, customerId: hannah.customerId, amountCents: 2500, reason: "Thanks for waiting" });
  await t.run(async (ctx) => {
    await ctx.db.patch(plan.planId, { crewSize: 2 });
    for (const row of await ctx.db.query("tasks").collect()) if (row.key?.startsWith("dispatch.cover:")) await ctx.db.delete(row._id);
    const booked = (await ctx.db.query("jobs").collect()).filter((job) => job.planId === plan.planId).sort((a, b) => a.startsAt - b.startsAt);
    for (const [i, job] of booked.entries()) {
      await ctx.db.patch(job._id, { requiredCrew: 2 });
      for (const cleanerId of i === 0 ? [jo] : i === 1 ? [jo, ana] : []) await ctx.db.insert("assignments", { companyId, jobId: job._id, cleanerId, status: "accepted", role: "support", ...told(NOW - 3 * DAY) });
    }
    const to = "+13125550142";
    const said = { companyId, customerId: hannah.customerId, channel: "sms", purpose: "customer_message", to, attempts: 1 } as const;
    await ctx.db.insert("messages", { ...said, body: "Your clean is on Wednesday, December 16, between 9:00 and 9:30 AM.", dedupeKey: "screens-1", status: "delivered", queuedAt: clock("2026-12-11T22:02:00Z"), sentAt: clock("2026-12-11T22:02:00Z"), deliveredAt: clock("2026-12-11T22:02:10Z") } as never);
    await ctx.db.insert("clientNotes", { companyId, customerId: hannah.customerId, body: "Asked about the fridge last time too. Add it to the plan?", authorId: dana, createdAt: clock("2026-12-12T16:00:00Z") });
    await ctx.db.insert("inboundMessages", { companyId, customerId: hannah.customerId, channel: "sms", from: to, body: "Great. Can you do the inside of the fridge this time?", kind: "message", receivedAt: clock("2026-12-14T14:12:00Z") });
    await ctx.db.insert("messages", { ...said, body: "Just checking the time still works for Wednesday.", authorId: dana, draftedBy: "person", dedupeKey: "screens-2", status: "held", queuedAt: NOW - HOUR, scheduledFor: clock("2026-12-15T15:00:00Z") } as never);
  });

  // ── Everyone else on the list ──
  const tomorrow = (hour: number) => clock("2026-12-15T06:00:00Z") + hour * HOUR;
  const lakeview = await client("Lakeview Dental Group", "800 Lake Avenue", "Chicago", "office");
  const grace = await client("Grace Chen", "22 Oak Street", "Chicago");
  const elm = await client("Elm Street Yoga", "14 Elm Street", "Evanston", "commercial");
  const okafors = await client("The Okafors", "9 Hill Road", "Skokie");
  const theo = await client("Theo Grant", "61 Lake View Drive", "Evanston");
  const north = await client("Northshore Rentals", "5 Harbor Lane", "Evanston", "short_term_rental");
  const lee = await client("Dana Lee", "38 Cedar Lane", "Evanston");
  const acme = await client("Acme Offices", "9 Canal Street", "Chicago", "office");
  await client("Marcus Reed", "310 Reed Avenue", "Evanston", "home", { accountOwnerId: undefined });
  await client("Nora Bell", "", "", "home");
  const priya = await client("Priya Shah", "41 Maple Court", "Chicago", "home", { relationship: "prospect" });
  await visit(lakeview, tomorrow(18.5), { yes: [jo] }, { serviceType: "Office clean" });
  await visit(grace, tomorrow(13), { yes: [ana] });
  await visit(elm, tomorrow(19), { yes: [jo] }, { serviceType: "Studio clean" });
  await visit(okafors, tomorrow(34), { yes: [ana] });
  await visit(theo, tomorrow(81), { yes: [jo] });
  await visit(north, tomorrow(107), { yes: [ana] }, { serviceType: "Turnover" });
  // Far enough away that Dispatch still has it in hand.
  const later = await visit(lee, tomorrow(153), {});
  await visit(acme, clock("2026-11-30T16:00:00Z"), { yes: [jo] }, { status: "completed", serviceType: "Office clean" });
  const task = (over: Record<string, unknown>) => t.run((ctx) => ctx.db.insert("tasks", { companyId, agent: "dispatch", title: "", completionCondition: "Done", status: "open", nextAction: "Next", dueAt: NOW + DAY, createdAt: NOW - HOUR, ...over } as never));
  await task({ agent: "dispatch", key: `dispatch.cover:${later}`, title: "Find a cleaner for Monday", about: { table: "jobs", id: later } });
  const cover = await t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((job) => job.planId === plan.planId).sort((a, b) => a.startsAt - b.startsAt)[0]._id);
  await task({ agent: "dispatch", key: `dispatch.cover:${cover}`, title: "Find a second cleaner for Wednesday", trigger: "Grace Kim said no", nextAction: "Ask who is free on Wednesday morning", about: { table: "jobs", id: cover } });
  await task({ agent: "quality", handoffTo: "customer_care", title: "The lobby bin was missed on Friday", openQuestion: undefined, nextAction: "Call them back", about: { table: "customers", id: lakeview.customerId } });
  // Work an agent has in hand, due tomorrow: open, and nobody's to do.
  await task({ agent: "retention", title: "Ask Grace how the first month went", about: { table: "customers", id: grace.customerId } });
  await t.run((ctx) => ctx.db.insert("salesOpportunities", { companyId, title: "Priya Shah, 41 Maple Court", segment: "residential", customerId: priya.customerId, stage: "quoting", nextAction: "Call back about the quote", nextActionAt: NOW - 20 * HOUR, followUps: "on", estimateCents: 18500, createdAt: NOW - 6 * DAY, updatedAt: NOW - 3 * DAY } as never));
  await t.run(async (ctx) => {
    const version = (await ctx.db.query("serviceVersions").collect())[0];
    const draftId = await ctx.db.insert("salesDrafts", { companyId, mode: "booking", segment: "residential", bookingKind: "recurring", customerId: priya.customerId, propertyId: priya.propertyId, body: {}, revision: 0, status: "quoted", createdAt: NOW - 4 * DAY, updatedAt: NOW - 4 * DAY } as never);
    const serviceQuoteId = await ctx.db.insert("serviceQuotes", { companyId, serviceId: version.serviceId, versionId: version._id, version: version.version, engineVersion: 1, input: "{}", inputHash: "fixture", outcome: "firm", totalCents: 18500, per: "visit", lines: [], purpose: "sales", createdBy: { kind: "system" }, createdAt: NOW - 4 * DAY } as never);
    await ctx.db.insert("salesQuotes", { companyId, draftId, customerId: priya.customerId, propertyId: priya.propertyId, kind: "recurring", visit: { serviceKey: "standard", versionId: version._id, serviceQuoteId, totalCents: 18500, outcome: "firm" }, cadence: { kind: "every_2_weeks", weekday: 3 }, snapshot: {}, status: "sent", expiresAt: NOW + 10 * DAY, sentAt: NOW - 4 * DAY, createdAt: NOW - 4 * DAY } as never);
  });
  at(NOW);
  await t.run(async (ctx) => { for (const row of await ctx.db.query("customers").collect()) await refreshClient(ctx, row._id); });

  // ── What the pages say ──
  const need = (who = as, view?: "residential" | "prospects") => who.query(api.clients.needYou, { companyId, ...(view ? { view } : {}) });
  const all = await need();
  expect(all.rows.map((row) => [row.name, row.need.kind, row.need.text])).toEqual([
    ["Hannah Morales", "crew", "One cleaner short"],
    ["Lakeview Dental Group", "person", "The lobby bin was missed on Friday"],
    ["Priya Shah", "deal", "Call back about the quote"],
    ["Marcus Reed", "setup", "Nothing set up yet"],
    ["Nora Bell", "setup", "No address yet"],
  ]);
  expect(all.total).toBe(5);
  // Dispatch is finding Monday's cleaner and Retention has its call in hand: neither needs a person, and both are still findable.
  expect(all.rows.map((row) => row.name)).not.toContain("Dana Lee");
  expect((await as.query(api.clients.directory, { companyId, view: "all", attention: "schedule", paginationOpts: page })).page.map((row) => row.name)).toEqual(["Dana Lee", "Hannah Morales"]);
  await t.run(async (ctx) => ctx.db.patch(companyId, { pausedAgents: ["dispatch"] }));
  expect((await need()).rows.slice(0, 2).map((row) => [row.name, row.need.text])).toEqual([["Hannah Morales", "One cleaner short"], ["Dana Lee", "No cleaner yet"]]);
  await t.run(async (ctx) => ctx.db.patch(companyId, { pausedAgents: [] }));
  expect((await need(as, "residential")).rows.map((row) => row.name)).toEqual(["Hannah Morales", "Marcus Reed", "Nora Bell"]);
  expect((await need(as, "prospects")).rows.map((row) => row.name)).toEqual(["Priya Shah"]);

  // An approval is told only to who can give it.
  await t.run(async (ctx) => void (await ctx.db.insert("approvals", { companyId, agent: "retention", action: "retention.return_offer", summary: "Offer Theo 10% off", reason: "It is money", about: { table: "customers", id: theo.customerId }, status: "pending", decideBy: NOW + DAY, createdAt: NOW } as never)));
  expect((await need(manager)).rows.map((row) => row.need.kind)).toContain("approval");
  expect((await need(office)).rows.map((row) => row.need.kind)).not.toContain("approval");
  await t.run(async (ctx) => { for (const row of await ctx.db.query("approvals").collect()) await ctx.db.delete(row._id); });

  const other = await company(t, "someone-else", "Beta Cleaning");
  expect(await other.as.query(api.clients.needYou, { companyId: other.companyId })).toEqual({ total: 0, rows: [] });
  await expect(other.as.query(api.clientConversations.latest, { companyId: other.companyId, customerId: hannah.customerId })).rejects.toThrow();

  const hers = { companyId, customerId: hannah.customerId };
  const latest = await as.query(api.clientConversations.latest, hers);
  expect(latest).toEqual({ waiting: 1, last: { from: "client", name: "Hannah Morales", body: "Great. Can you do the inside of the fridge this time?", at: Date.parse("2026-12-14T14:12:00Z") } });
  const summary = await as.query(api.clients.summary, hers);
  expect(summary.nextVisit).toMatchObject({ crew: ["Jo Park"], staffing: { state: "partial", required: 2, accepted: 1, open: 1 } });
  await expect(office.query(api.clientBilling.summary, hers)).rejects.toThrow(NOT_ALLOWED);

  // A visit cancelled or done has no crew still to find.
  const year = await as.query(api.clients.year, { ...hers, asOf: NOW });
  expect(year.visits).toHaveLength(21);
  expect(year.breaks).toHaveLength(1);

  if (!process.env.CLIENT_SCREENS_OUT) return;
  const ids: Record<string, string> = { hannah: hannah.customerId, lakeview: lakeview.customerId, grace: grace.customerId, priya: priya.customerId, north: north.customerId, theo: theo.customerId };
  for (const row of all.rows) ids[row.name.split(" ")[0].toLowerCase()] = row.customerId;
  const of = async (who: typeof as, customerId: Id<"customers">) => {
    const c = { companyId, customerId };
    const profile = await who.query(api.clients.profile, c);
    return {
      profile,
      summary: await who.query(api.clients.summary, c),
      year: await who.query(api.clients.year, { ...c, asOf: NOW }),
      latest: await who.query(api.clientConversations.latest, c),
      thread: await who.query(api.clientConversations.thread, c),
      composer: await who.query(api.clientConversations.composer, c),
      upcoming: await who.query(api.clientProperties.visits, { ...c, when: "upcoming" }),
      history: await who.query(api.clientProperties.visits, { ...c, when: "history" }),
      plans: await who.query(api.servicePlans.forClient, c),
      sales: await who.query(api.clientSales.forClient, c),
      documents: await who.query(api.clientDocuments.documents, c),
      proposals: await who.query(api.clientDocuments.proposals, c),
      places: Object.fromEntries(await Promise.all(profile.properties.map(async (row) => [row.id, await who.query(api.clientProperties.detail, { companyId, propertyId: row.id as Id<"properties"> })]))),
      ...(profile.canSeeBilling ? { billing: await who.query(api.clientBilling.summary, c), credit: await who.query(api.clientBilling.credit, c) } : {}),
    };
  };
  const views = ["all", "residential", "residential_recurring", "residential_one_time", "commercial", "office", "str", "prospects", "archived"] as const;
  const out = {
    now: NOW,
    ids,
    overview: await as.query(api.clients.overview, { companyId }),
    officeOverview: await office.query(api.clients.overview, { companyId }),
    needYou: Object.fromEntries(await Promise.all(views.map(async (view) => [view, await as.query(api.clients.needYou, { companyId, view })]))),
    lists: Object.fromEntries(await Promise.all(views.map(async (view) => [view, (await as.query(api.clients.directory, { companyId, view, paginationOpts: page })).page]))),
    clients: Object.fromEntries(await Promise.all(["hannah", "lakeview", "priya", "marcus", "nora", "north", "theo", "grace"].map(async (key) => [ids[key], await of(as, ids[key] as Id<"customers">)]))),
    office: { [hannah.customerId]: await of(office, hannah.customerId) },
    notices: {
      skip: await as.query(api.servicePlans.changeNotice, { companyId, planId: plan.planId, from: "2026-12-30", kind: "skip", jobId: cover } as never),
      pause: await as.query(api.servicePlans.changeNotice, { companyId, planId: plan.planId, from: "2026-12-16", kind: "pause" } as never),
    },
    affected: await as.query(api.servicePlans.affected, { companyId, planId: plan.planId, from: "2026-12-14" }),
  };
  writeFileSync(join(process.cwd(), "tests/fixtures/clientScreens.json"), `${JSON.stringify(out)}\n`);
});
