/**
 * What the Services pages read (docs/services/00-architecture.md): a card's price in one figure, a change waiting with
 * who checked it, what a usual job leaves and who may know it. SERVICE_SCREENS_OUT=1 records every answer in
 * tests/fixtures/serviceScreens.json, which the pages are drawn and pressed from.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { addMember, company, readyCleaner, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { RawArrangement } from "./lib/services/arrange";
import { setArrangerForTests } from "./lib/services/arranger";
import { shortPrice } from "./lib/services/card";
import { blankSpec, defaultPricing, PRICING_METHODS, type Spec } from "./lib/services/spec";
import { emptyContext } from "./lib/services/setup";
import { emptyCosts, type Costs } from "./lib/services/profit";

const RECORD = Boolean(process.env.SERVICE_SCREENS_OUT);
const NOW = Date.UTC(2026, 11, 14, 15);
const DAY = 24 * 60 * 60 * 1000;
const NOTICE = { required: false, note: "" };
const COSTS: Costs = { ...emptyCosts(), pay: { model: "hourly", hourlyCents: 2000, burdenPercent: 10 }, suppliesPerVisitCents: 900, travelPerVisitCents: 800, paymentFeePercent: 3, targetMarginPercent: 50, floorMarginPercent: 35 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW - 300 * DAY);
});
afterEach(() => {
  vi.useRealTimers();
  setArrangerForTests(null);
});

type As = Awaited<ReturnType<typeof company>>["as"];
type Pricing = Spec["pricing"];
const task = (label: string, section: string, requiresPhoto = false) => ({ id: label.toLowerCase().replace(/[^a-z]+/g, "-"), label, section, requiresPhoto });
const TASKS = [task("Counters and sink", "Kitchen", true), task("Bathrooms scrubbed", "Bathrooms", true), task("Beds made", "Bedrooms"), task("Floors mopped", "Everywhere"), task("Dusting", "Everywhere"), task("Trash out", "Everywhere")];
const rooms = (baseCents: number, each = 2500, minutes = 140): Pricing => ({ method: "bed_bath", baseCents, includedBedrooms: 2, includedBathrooms: 1, perBedroomCents: each, perBathroomCents: each, perHalfBathCents: 1200, baseLaborMinutes: minutes, perBedroomMinutes: 30, perBathroomMinutes: 40, perHalfBathMinutes: 15 });
const extra = (label: string, priceCents: number, laborMinutes: number, patch: Partial<Spec["addOns"][number]> = {}) => ({ id: label.toLowerCase().replace(/[^a-z]+/g, "-"), label, priceCents, per: "visit" as const, laborMinutes, maxQuantity: 1, ...patch });

function spec(name: string, category: Spec["category"], pricing: Pricing, patch: Partial<Spec> = {}): Spec {
  return { ...blankSpec(category), name, summary: "Kitchen, bathrooms, bedrooms and living areas.", included: TASKS, excluded: ["Inside the oven", "Laundry", "Outside windows"], pricing, illustrative: false, ...patch };
}
const standard = (baseCents: number): Spec => {
  const made = spec("Standard clean", "residential", rooms(baseCents), { addOns: [extra("Inside the oven", 3500, 30), extra("Inside the fridge", 3000, 25), extra("Inside windows", 800, 5, { per: "item", itemWord: "window", maxQuantity: 20 })], teamNotes: "Shoes off. Use the blue cloth on glass." });
  return {
    ...made,
    modifiers: { ...made.modifiers, recurring: { enabled: true, options: [{ schedule: "every_7_days", discount: { kind: "percent", value: 15 } }, { schedule: "every_14_days", discount: { kind: "percent", value: 10 } }, { schedule: "every_28_days", discount: { kind: "percent", value: 5 } }] }, firstClean: { enabled: true, price: { kind: "percent", value: 20 }, timePercent: 25 }, minimumCents: 12000 },
    questions: [{ id: "pets", label: "Any pets?", kind: "yes_no", required: true, options: [], walkthroughIf: null }, { id: "last-clean", label: "When was the last clean?", kind: "choice", required: true, options: ["This month", "This year", "Over a year ago"], walkthroughIf: { equals: "Over a year ago" } }],
    walkthroughNotes: ["Homes over 5 bedrooms"],
    requirements: [{ ...{ id: "liability-insurance", label: "Liability insurance", confirmed: true } } as Spec["requirements"][number]],
  };
};

async function publish(as: As, companyId: Id<"companies">, made: Spec, serviceId?: Id<"services">, reason = "First prices for our services.") {
  let id = serviceId;
  let revision = 1;
  if (!id) ({ serviceId: id } = await as.mutation(api.services.startDraft, { companyId, category: made.category, spec: made, origin: "manual" }));
  else {
    const opened = await as.mutation(api.services.editLive, { companyId, serviceId: id });
    const saved = await as.mutation(api.services.saveDraft, { companyId, serviceId: id, expectedRevision: opened.revision, spec: made, step: "review" });
    if (!saved.ok) throw new Error("conflict");
    revision = saved.revision;
  }
  await as.mutation(api.services.publishDraft, { companyId, serviceId: id, expectedRevision: revision, reason });
  return id;
}

/** A draft of a live service, written and left. Answers with its revision. */
async function change(as: As, companyId: Id<"companies">, serviceId: Id<"services">, made: Spec) {
  const opened = await as.mutation(api.services.editLive, { companyId, serviceId });
  const saved = await as.mutation(api.services.saveDraft, { companyId, serviceId, expectedRevision: opened.revision, spec: made, step: "review" });
  if (!saved.ok) throw new Error("conflict");
  return saved.revision;
}
const send = (as: As, companyId: Id<"companies">, serviceId: Id<"services">, expectedRevision: number, reason: string) => as.mutation(api.services.submit, { companyId, serviceId, expectedRevision, reason, customerNotice: NOTICE, contractReview: NOTICE });

async function bookingForm(t: T, as: As, companyId: Id<"companies">, name: string, keys: string[], live: boolean) {
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(experienceId))!;
    const definition = { ...row.draft, services: { ...row.draft.services, offered: keys.map((serviceKey) => ({ ...(row.draft.services.offered[0] ?? {}), serviceKey })) as typeof row.draft.services.offered } };
    const memberId = (await ctx.db.query("members").collect())[0]!._id;
    await ctx.db.patch(experienceId, { draft: definition, ...(live ? { status: "published" as const, publishedVersion: 1 } : {}) });
    if (live) await ctx.db.insert("bookingExperienceVersions", { companyId, experienceId, version: 1, definition, hash: "test", publishedBy: memberId, publishedAt: Date.now() });
  });
  return experienceId;
}

/** Harbor Clean Co.: seven services, two booking forms, six ready cleaners, an Owner, a Manager and someone in the office. */
async function world() {
  const t = start();
  const { as: owner, companyId } = await company(t, "rae", "Harbor Clean Co.");
  await t.run(async (ctx) => {
    await ctx.db.patch(companyId, { plan: "operate" });
    const member = (await ctx.db.query("members").collect())[0]!;
    await ctx.db.patch(member._id, { name: "Rae Owner" });
  });
  const manager = await addMember(t, owner, companyId, "dana", "manager");
  const office = await addMember(t, owner, companyId, "sam", "office");
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("members").collect()) if (row.name === "dana") await ctx.db.patch(row._id, { name: "Dana Cruz" });
  });
  for (const name of ["Ana Ruiz", "Jo Park", "Lena Voss", "Mia Kerr", "Omar Diaz", "Rosa Mendez"]) await readyCleaner(owner, companyId, name);
  await owner.mutation(api.services.saveProfile, { companyId, expectedRevision: 0, context: { ...emptyContext(), serviceAreas: "Chicago", categories: ["residential", "short_term_rental", "commercial"], cleaners: 6, teamStructure: "several_crews" }, costs: COSTS, strategy: "cost_plus", positioning: "standard", researchDuringSetup: false, completeSetup: true });
  const at = (when: number) => vi.setSystemTime(when);
  at(Date.UTC(2026, 2, 20, 15));
  const std = await publish(owner, companyId, standard(12500));
  at(Date.UTC(2026, 7, 3, 15));
  await publish(owner, companyId, standard(13200), std, "Supplies cost more.");
  at(Date.UTC(2026, 10, 12, 15));
  await publish(owner, companyId, standard(14000), std, "Pay went up.");
  const deep = await publish(owner, companyId, spec("Deep clean", "residential", rooms(26000, 4000, 340), { team: { ...blankSpec("residential").team, crewSize: 2, maxCrew: 4 } }));
  const move = await publish(owner, companyId, spec("Move-out clean", "residential", { method: "fixed", amountCents: 32000, laborMinutes: 400 }, { team: { ...blankSpec("residential").team, crewSize: 2, maxCrew: 4 } }));
  const str = blankSpec("short_term_rental");
  const turnover = await publish(owner, companyId, spec("Turnover clean", "short_term_rental", { method: "fixed", amountCents: 12000, laborMinutes: 180 }, { visitWord: "turnover", str: { ...str.str!, enabled: true } }));
  const linen = await publish(owner, companyId, spec("Linen service", "short_term_rental", { ...(defaultPricing("per_unit") as Extract<Pricing, { method: "per_unit" }>), unitWord: "load", unitCents: 1800, laborMinutesPerUnit: 20 }, { included: [task("Washed and folded", "Linens")] }));
  const officeClean = await publish(owner, companyId, spec("Office cleaning", "commercial", { ...(defaultPricing("per_area") as Extract<Pricing, { method: "per_area" }>), rateMillicents: 8500, laborMinutesPer1000: 60 }, { team: { ...blankSpec("commercial").team, crewSize: 2, maxCrew: 4 } }));
  const gutter = await publish(owner, companyId, spec("Gutter cleaning", "residential", { method: "fixed", amountCents: 18000, laborMinutes: 120 }));
  at(NOW - 4 * DAY);
  {
    const { changeId } = await owner.mutation(api.services.requestArchive, { companyId, serviceId: gutter, reason: "We only clean inside now." });
    const row = await owner.query(api.services.change, { companyId, changeId });
    await owner.mutation(api.services.approve, { companyId, changeId, hash: row.hash, publish: true });
  }
  const windows = (await manager.mutation(api.services.startDraft, { companyId, category: "residential", origin: "template", spec: spec("Window cleaning", "residential", { ...(defaultPricing("per_unit") as Extract<Pricing, { method: "per_unit" }>), unitWord: "window", unitCents: 0, laborMinutesPerUnit: 10 }, { summary: "Inside and outside glass, sills and screens.", included: ["Inside glass", "Outside glass", "Sills", "Screens", "Tracks"].map((label) => task(label, "Windows")), addOns: [], requirements: [{ id: "ladder", label: "A ladder and insurance", confirmed: false } as Spec["requirements"][number]] }) })).serviceId;
  await t.run((ctx) => ctx.db.patch(windows, { createdBy: { kind: "system" } }));
  const keyOf = (id: Id<"services">) => t.run(async (ctx) => (await ctx.db.get(id))!.key);
  await bookingForm(t, owner, companyId, "Main booking page", [await keyOf(std), await keyOf(deep), await keyOf(move), await keyOf(turnover)], true);
  await bookingForm(t, owner, companyId, "Spring offer", [await keyOf(std)], true);
  await bookingForm(t, owner, companyId, "Property managers", [await keyOf(std), await keyOf(officeClean)], false);
  // Two homes with their own price, and one that waits for the Owner.
  const homes: Id<"properties">[] = [];
  for (const [client, name, line1] of [["Hannah Reed", "Maple House", "4 Maple Street"], ["Owen Hart", "Oak Row", "19 Oak Row"], ["Priya Shah", "Lake Cottage", "7 Shore Road"]] as const) {
    const customerId = await owner.mutation(api.customers.create, { companyId, name: client, kind: "home" });
    const propertyId = await owner.mutation(api.properties.create, { companyId, customerId, kind: "home", label: name, address: { line1, city: "Chicago", region: "IL", postalCode: "60601" } });
    homes.push(propertyId);
  }
  for (const [i, cents, until] of [[0, 16500, null], [1, 15000, { date: "2026-12-28", kind: "review" }]] as const) {
    const made = (await owner.mutation(api.propertyPrices.propose, { companyId, serviceId: std, propertyId: homes[i]!, baseCents: cents, laborMinutes: null, until: until as never, reason: "Looked at it in June." })) as { changeId: Id<"serviceChanges"> };
    const row = await owner.query(api.services.change, { companyId, changeId: made.changeId });
    await owner.mutation(api.services.approve, { companyId, changeId: made.changeId, hash: row.hash, publish: true });
  }
  await manager.mutation(api.propertyPrices.propose, { companyId, serviceId: std, propertyId: homes[2]!, baseCents: 15500, laborMinutes: null, until: null, reason: "Two big glass doors." });
  at(NOW);
  return { t, owner, manager, office, companyId, std, deep, move, turnover, linen, officeClean, windows, gutter, homes };
}
type World = Awaited<ReturnType<typeof world>>;

const seen: Record<string, Record<string, unknown>> = {};
/** Every answer the pages ask for at one moment, for one person. */
async function record(w: World, moment: string, by: As = w.owner, services: Record<string, Id<"services">> = {}) {
  const c = { companyId: w.companyId };
  const answers: Record<string, unknown> = {};
  const add = async (name: string, read: Promise<unknown>) => void (answers[name] = await read.catch(() => null));
  await add("services:catalog", by.query(api.services.catalog, c));
  await add("services:startingPoint", by.query(api.services.startingPoint, c));
  await add("services:profile", by.query(api.services.profile, c));
  await add("services:changes", by.query(api.services.changes, c));
  await add("configure:workspace", by.query(api.configure.workspace, c));
  await add("services:studio", by.query(api.services.studio, c));
  const each: Record<string, unknown> = {};
  for (const [name, serviceId] of Object.entries(services)) {
    const one: Record<string, unknown> = {};
    one["services:service"] = await by.query(api.services.service, { ...c, serviceId });
    one["services:reviewPreview"] = await by.query(api.services.reviewPreview, { ...c, serviceId }).catch(() => null);
    one["services:assistant"] = await by.query(api.services.assistant, { ...c, serviceId }).catch(() => null);
    one["services:draftEdits"] = await by.query(api.services.draftEdits, { ...c, serviceId }).catch(() => null);
    one["propertyPrices:forService"] = await by.query(api.propertyPrices.forService, { ...c, serviceId }).catch(() => null);
    const waiting = (one["services:service"] as { waiting: { id: Id<"serviceChanges"> } | null }).waiting;
    one["services:change"] = waiting ? await by.query(api.services.change, { ...c, changeId: waiting.id }).catch(() => null) : null;
    each[name] = one;
  }
  seen[moment] = { ...answers, each };
  return answers["services:catalog"] as Awaited<ReturnType<typeof w.owner.query<typeof api.services.catalog>>>;
}
const row = (catalog: Awaited<ReturnType<typeof record>>, name: string) => catalog.services.find((service) => service.name === name)!;

it("says a price in one figure and what it buys, for every way to price", () => {
  const say = (pricing: Pricing, visitWord: Spec["visitWord"] = "visit") => Object.values(shortPrice({ ...blankSpec("residential"), pricing, visitWord })).join(" ");
  expect(say(rooms(14000))).toBe("$140 and up");
  expect(say({ method: "fixed", amountCents: 12050, laborMinutes: 60 }, "turnover")).toBe("$120.50 a turnover");
  expect(say({ ...(defaultPricing("per_area") as Extract<Pricing, { method: "per_area" }>), rateMillicents: 8500 })).toBe("8.5¢ a sq ft");
  expect(say({ ...(defaultPricing("hourly_per_crew") as Extract<Pricing, { method: "hourly_per_crew" }>), rateCents: 9000, crewSize: 2 })).toBe("$90 an hour, for 2");
  expect(say({ ...(defaultPricing("custom_quote") as Extract<Pricing, { method: "custom_quote" }>), fromCents: null })).toBe("Quoted after you look");
  // Nothing that costs nothing is ever shown as a price.
  for (const method of PRICING_METHODS) if (method !== "custom_quote") expect([method, shortPrice({ ...blankSpec("residential"), pricing: { ...defaultPricing(method) } }).amount === "$0"]).toEqual([method, false]);
});

it("shows a price waiting for a yes: who sent it, who checked it, and what it was", async () => {
  const w = await world();
  const revision = await change(w.manager, w.companyId, w.std, standard(15200));
  await send(w.manager, w.companyId, w.std, revision, "Pay went up in January.");
  const all = { std: w.std, deep: w.deep, windows: w.windows, office: w.officeClean, turnover: w.turnover, gutter: w.gutter };
  const mine = await record(w, "waiting", w.owner, all);
  expect(row(mine, "Standard clean")).toMatchObject({
    price: { amount: "$140", unit: "and up" },
    waiting: { by: "Dana Cruz", mine: false, was: { amount: "$140" }, now: { amount: "$152" }, usual: { label: "3 bed, 2 bath", wasCents: 19000, nowCents: 20200 }, moved: false },
    keeps: { label: "3 bed, 2 bath", priceCents: 19000, low: false },
    ownPriceWaiting: 1,
  });
  expect(row(mine, "Standard clean").waiting!.checks.filter((check) => check.status === "ok").map((check) => check.agent)).toEqual(["dispatch"]);
  expect(row(mine, "Turnover clean").keeps).toMatchObject({ low: true, leastCents: expect.any(Number) });
  expect(row(mine, "Window cleaning")).toMatchObject({ price: { amount: null }, prepared: true, waiting: null, keeps: null });
  expect(mine).toMatchObject({ owner: null, keepAtLeast: 35 });

  // A Manager sees that it waits for Rae, and nothing about costs. The office sees prices and no change in progress.
  const theirs = await record(w, "manager", w.manager, all);
  expect(theirs).toMatchObject({ owner: "Rae", keepAtLeast: null, canPublish: false });
  expect(row(theirs, "Standard clean")).toMatchObject({ waiting: { mine: true }, keeps: null });
  const read = await record(w, "office", w.office, all);
  expect(read.services.every((service) => service.waiting === null && service.keeps === null && service.ownPriceWaiting === 0)).toBe(true);
  expect(JSON.stringify([seen.manager, seen.office])).not.toMatch(/keepsCents|leastCents|floorMarginPercent":\s*35|hourlyCents/);

  const one = await w.owner.query(api.services.service, { companyId: w.companyId, serviceId: w.std });
  expect(one.forms.map((form) => [form.name, form.live])).toEqual([["Main booking page", true], ["Spring offer", true], ["Property managers", false]]);
  expect(one.ownPrices.map((price) => price.property)).toEqual(["Maple House", "Oak Row"]);
  expect(one.waiting?.changes.length).toBeGreaterThan(0);
  expect((await w.owner.query(api.services.service, { companyId: w.companyId, serviceId: w.gutter })).stoppedAt).toBe(NOW - 4 * DAY);

  // Someone edits the draft after sending it: the yes can't cover it any more.
  await w.manager.mutation(api.services.saveDraft, { companyId: w.companyId, serviceId: w.std, expectedRevision: revision, spec: standard(15300), step: "review" });
  expect(row(await w.owner.query(api.services.catalog, { companyId: w.companyId }), "Standard clean").waiting).toBeNull();
}, 60_000);

it("records several waiting, nothing waiting, a draft being changed and an agent that isn't sure", async () => {
  const w = await world();
  const { companyId } = w;
  await record(w, "clear", w.owner, { std: w.std });
  // Your own draft: two changes, not sent.
  const changed = standard(15200);
  const draft = await change(w.owner, companyId, w.std, { ...changed, included: [...changed.included, task("Mirrors", "Bathrooms")] });
  await record(w, "changing", w.owner, { std: w.std });
  const review = await w.owner.query(api.services.reviewPreview, { companyId, serviceId: w.std });
  expect(review.draft?.checks.find((check) => check.agent === "dispatch")).toMatchObject({ status: "ok" });
  await send(w.owner, companyId, w.std, draft, "Pay went up.");
  // Dispatch finds a visit too long, and says what would fix it.
  const slow = spec("Deep clean", "residential", rooms(27500, 4000, 500), { team: { ...blankSpec("residential").team, crewSize: 1, maxCrew: 4, maxVisitMinutes: 360 } });
  await send(w.manager, companyId, w.deep, await change(w.manager, companyId, w.deep, slow), "One cleaner knows it best.");
  await send(w.manager, companyId, w.turnover, await change(w.manager, companyId, w.turnover, { ...spec("Turnover clean", "short_term_rental", { method: "fixed", amountCents: 14200, laborMinutes: 180 }, { visitWord: "turnover", str: { ...blankSpec("short_term_rental").str!, enabled: true } }) }), "It keeps too little.");
  const several = await record(w, "several", w.owner, { std: w.std, deep: w.deep, turnover: w.turnover });
  expect(several.services.filter((service) => service.waiting).map((service) => service.name)).toEqual(["Deep clean", "Standard clean", "Turnover clean"]);
  expect(row(several, "Deep clean").waiting!.checks.find((check) => check.agent === "dispatch")).toMatchObject({ status: "concern", suggestion: { field: "team.crewSize", value: 2 } });
}, 60_000);

it("records adding services, bringing in a price list, and market prices", async () => {
  const w = await world();
  const { t, owner, companyId } = w;
  const extras: Record<string, unknown> = {};
  const part = { category: "residential", summary: "", method: "fixed", price: "", unitWord: "", minimumHours: "", rooms: [], schedule: "", discounts: [], bands: [], included: [], excluded: [], unclear: [] };
  const LIST = "Standard clean,$140\nDeep clean,$260\nMove-out clean,$320\nOven,$35\nFridge,$30\nMystery,$45";
  const raw = { services: [{ ...part, name: "Standard clean", price: "n1" }, { ...part, name: "Deep clean", price: "n2" }, { ...part, name: "Move-out clean", price: "n3" }], extras: [{ label: "Inside the oven", price: "n4", per: "visit", itemWord: "", services: [0, 1, 2] }, { label: "Inside the fridge", price: "n5", per: "visit", itemWord: "", services: [0, 1, 2] }], left: [], questions: ["What is the $45 for?"] } as unknown as RawArrangement;
  setArrangerForTests(async () => ({ ok: true, raw }));
  const { importId } = await owner.mutation(api.servicesImports.create, { companyId, kind: "csv", name: "Price list", source: LIST });
  extras["import:working"] = await owner.query(api.servicesImports.get, { companyId, importId });
  await t.action(internal.servicesImports.runArranging, { importId, run: 1 });
  extras["import:ready"] = await owner.query(api.servicesImports.get, { companyId, importId });
  extras["servicesImports:list"] = await owner.query(api.servicesImports.list, { companyId });
  expect((extras["import:ready"] as { arrangement: { state: string } }).arrangement.state).toBe("ready");
  const source = (title: string, priceCents: number) => ({ title, url: `https://${title.toLowerCase().replace(/[^a-z]/g, "")}.example`, geography: "Chicago", excerpt: "2 bed, 1 bath standard clean", priceCents, priceKind: "advertised_starting" as const, unit: "per visit", comparable: true, limitation: "" });
  const { briefId } = await owner.mutation(api.servicesResearch.start, { companyId, question: "What do others charge for a standard clean?", geography: "Chicago", web: false, sources: [source("Bright Home", 13000), source("Lakeside Maids", 14500), source("Tidy Oak", 15500), source("Shine Co", 17500)] });
  extras["servicesResearch:brief"] = await owner.query(api.servicesResearch.brief, { companyId, briefId });
  extras["servicesResearch:briefs"] = await owner.query(api.servicesResearch.briefs, { companyId });
  seen.adding = extras;
  // The very first visit: nothing made yet.
  const fresh = await company(t, "newco", "New Clean Co.");
  const empty = await fresh.as.query(api.services.catalog, { companyId: fresh.companyId });
  expect(empty).toMatchObject({ services: [], keepAtLeast: null });
  seen.first = { "services:catalog": empty, "services:startingPoint": await fresh.as.query(api.services.startingPoint, { companyId: fresh.companyId }), "services:profile": await fresh.as.query(api.services.profile, { companyId: fresh.companyId }), "services:changes": await fresh.as.query(api.services.changes, { companyId: fresh.companyId }), "configure:workspace": await fresh.as.query(api.configure.workspace, { companyId: fresh.companyId }), "services:studio": { services: [], canSeeCosts: true }, each: {} };
  if (RECORD) writeFileSync(join(process.cwd(), "tests/fixtures/serviceScreens.json"), `${JSON.stringify({ now: NOW, ids: { std: w.std, deep: w.deep, move: w.move, turnover: w.turnover, linen: w.linen, office: w.officeClean, windows: w.windows, gutter: w.gutter, importId, briefId }, moments: seen })}\n`);
}, 60_000);
