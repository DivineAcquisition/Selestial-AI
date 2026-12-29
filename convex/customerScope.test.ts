/**
 * What a customer's visit link says about the work booked (docs/field/01-checklists.md): the version they approved,
 * the extras they chose and the tasks in their own contract. Never the crew's records, and nothing once the link or
 * the visit is closed.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accept, begin, draftFor, property, SCOPE, setup as commercialSetup, shifts } from "../tests/commercialHarness";
import { accepted, dispatchTestEnv, setup } from "../tests/dispatchHarness";
import { addMember, HOUR, JOB_END, JOB_START, NOW, TEST_LINK_SECRET } from "../tests/harness";
import { homeSpec, publish, republish } from "../tests/salesHarness";
import { api } from "./_generated/api";
import { addExtra, priceExtra } from "./lib/clientCare/extras";
import type { Id } from "./_generated/dataModel";
import type { Spec } from "./lib/services/spec";

vi.setConfig({ testTimeout: 30_000 });
type S = Pick<Awaited<ReturnType<typeof setup>>, "t" | "as" | "companyId">;
const DAY = 24 * HOUR;

const spec = (patch: Partial<Spec> = {}): Spec =>
  homeSpec({
    name: "Standard clean",
    included: [
      { id: "counters", label: "Wipe counters", section: "Kitchen", requiresPhoto: true },
      { id: "mirror", label: "Clean the mirror", section: "Bathroom", requiresPhoto: false },
      { id: "sink", label: "Scrub the sink", section: "Kitchen", requiresPhoto: false },
      { id: "bins", label: "Empty the bins", requiresPhoto: false },
    ],
    excluded: ["Inside the oven", "Exterior windows"],
    addOns: [
      { id: "oven", label: "Inside the oven", priceCents: 3500, per: "visit", laborMinutes: 30, maxQuantity: 1 },
      { id: "windows", label: "Interior windows", priceCents: 500, per: "item", itemWord: "window", laborMinutes: 5, maxQuantity: 40 },
    ],
    ...patch,
  });

const link = async (s: S, jobId: Id<"jobs">) => (await s.as.mutation(api.fieldOps.shareVisitLink, { companyId: s.companyId, jobId })).url.split("/").pop()!;
const page = (s: S, token: string) => s.t.query(api.retentionCare.view, { token });
const scopeOf = async (s: S, token: string) => {
  const found = await page(s, token);
  return found && "visit" in found ? (found.visit?.scope ?? null) : null;
};

describe("the work a customer's visit link shows", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("is the version they booked, with their extra, and stays so when the service changes", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    const book = (at: number, extra: Record<string, unknown> = {}) => s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, quoteInput: { bedrooms: 2, bathrooms: 1, addOns: [{ id: "oven", quantity: 1 }] }, startsAt: JOB_START + at, endsAt: JOB_END + at, ...extra });
    const jobId = await book(0);
    const expected = {
      kind: "list",
      areas: [{ name: "Kitchen", tasks: ["Wipe counters", "Scrub the sink"] }, { name: "Bathroom", tasks: ["Clean the mirror"] }, { name: "General", tasks: ["Empty the bins"] }],
      added: ["Inside the oven"],
      // The extra they added is no longer "not included".
      excluded: ["Exterior windows"],
    };
    const token = await link(s, jobId);
    expect(await scopeOf(s, token)).toEqual(expected);

    // The service moves on. This visit's page doesn't; a new visit takes the new version.
    await republish(s.as, s.companyId, key, spec({ included: [{ id: "all", label: "A shorter list", section: "Kitchen", requiresPhoto: false }] }));
    expect(await scopeOf(s, token)).toEqual(expected);
    const next = await book(DAY);
    expect(await scopeOf(s, await link(s, next))).toMatchObject({ areas: [{ name: "Kitchen", tasks: ["A shorter list"] }] });
  });

  it("keeps the list, and adds the extra, when a customer accepts one after booking", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, quoteInput: { bedrooms: 2, bathrooms: 1 }, startsAt: JOB_START, endsAt: JOB_END });
    const token = await link(s, jobId);
    const before = await scopeOf(s, token);
    expect(before).toMatchObject({ kind: "list", added: [], excluded: ["Inside the oven", "Exterior windows"] });
    await s.t.run(async (ctx) => {
      const [company, job, member] = [(await ctx.db.get(s.companyId))!, (await ctx.db.get(jobId))!, (await ctx.db.query("members").first())!];
      const priced = await priceExtra(ctx, job, "Interior windows");
      if (!priced.ok) throw new Error(priced.why);
      expect(await addExtra(ctx, company, job, "Interior windows", priced.offer, { kind: "member", memberId: member._id })).toMatchObject({ ok: true });
    });
    expect((await s.t.run((ctx) => ctx.db.get(jobId)))!.scope).toContain("Extra: Interior windows");
    expect(await scopeOf(s, token)).toEqual({ ...before, added: ["Interior windows"] });
    // Words a person adds are still theirs, not the service's, and are never shown.
    await s.t.run(async (ctx) => ctx.db.patch(jobId, { scope: `${(await ctx.db.get(jobId))!.scope}\nExtra: watch the owner` }));
    expect(await scopeOf(s, token)).toMatchObject({ kind: "summary", added: ["Interior windows"] });
  });

  it("holds nothing of the crew's: no instruction, answer, reason, photo, name, pay, way in or property note", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    await s.t.run(async (ctx) => ctx.db.patch(s.place.propertyId, { accessInstructions: "Lockbox 4471", crewNotes: "Client is difficult" }));
    const a = await accepted(s);
    // The accepted visit becomes one of this service, with everything private a visit can carry.
    await s.t.run(async (ctx) => {
      const version = (await ctx.db.query("serviceVersions").collect()).find((row) => row.companyId === s.companyId)!;
      const scope = "x";
      await ctx.db.patch(a.jobId, { scope, instructions: "Alarm 7788", serviceSnapshot: { serviceId: key, name: "Standard clean", scope, durationMinutes: 120, defaultCrew: 1, skills: [], capturedAt: Date.now(), versionId: version._id, version: 1, priceSource: "manual" } });
      await ctx.db.insert("checklistItems", { companyId: s.companyId, jobId: a.jobId, order: 0, label: "INTERNAL check for theft risk", instruction: "INTERNAL do not mention", requiresPhoto: true, state: "skipped", skipReason: "INTERNAL no time", byCleanerId: s.cleaners.Lena, at: Date.now() });
    });
    const seen = JSON.stringify(await page(s, await link(s, a.jobId)));
    expect(seen).toContain("Wipe counters");
    expect(seen).not.toMatch(/INTERNAL|4471|7788|difficult|Lena|payCents|requiresPhoto|skipReason|priceCents|8000|80\.00|versionId|serviceId/);
  });

  it("says it has no list rather than guess: a typed scope, an old visit and a correction", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    const typed = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, scope: "Only what we agreed on the phone. Watch the owner.", priceCents: 9000, startsAt: JOB_START, endsAt: JOB_END });
    const words = await scopeOf(s, await link(s, typed));
    expect(words).toMatchObject({ kind: "summary", added: [] });
    expect(JSON.stringify(words)).not.toMatch(/phone|Watch|Wipe/);
    const legacy = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceType: "Standard clean", scope: "3 bed", startsAt: JOB_START + DAY, endsAt: JOB_END + DAY });
    expect(await scopeOf(s, await link(s, legacy))).toMatchObject({ kind: "summary" });
  });

  it("leaves the office's own tasks for a property out of the customer's list", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, priceCents: 9000, startsAt: JOB_START, endsAt: JOB_END });
    await s.t.run(async (ctx) => {
      const job = (await ctx.db.get(jobId))!;
      await ctx.db.patch(jobId, { scope: `${job.scope}\nAt this property:\n- Check for mice again` });
    });
    const scope = await scopeOf(s, await link(s, jobId));
    expect(scope).toMatchObject({ kind: "list" });
    expect(JSON.stringify(scope)).not.toContain("mice");
  });

  it("carries a recurring plan's own extras to each of its visits", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    const serviceId = (await s.t.run(async (ctx) => (await ctx.db.query("services").collect()).find((row) => row.key === key)))!._id;
    const { planId } = await s.as.mutation(api.servicePlans.create, { companyId: s.companyId, ...s.place, serviceId, kind: "recurring", cadence: "every_7_days", startsOn: "2027-03-02", startTime: "10:00", arrivalWindowMinutes: 30, quoteInput: { bedrooms: 2, bathrooms: 1, addOns: [{ id: "windows", quantity: 4 }] }, start: true });
    const jobs = (await s.t.run(async (ctx) => (await ctx.db.query("jobs").collect()).filter((job) => job.planId === planId))).sort((a, b) => a.startsAt - b.startsAt);
    expect(jobs.length).toBeGreaterThan(1);
    for (const job of jobs.slice(0, 2)) expect(await scopeOf(s, await link(s, job._id))).toMatchObject({ kind: "list", added: ["Interior windows × 4"] });
    // Live Jobs says the same to the office, with how often it comes round, and never what an extra costs.
    const office = await addMember(s.t, s.as, s.companyId, "office-1", "office");
    for (const as of [s.as, office]) {
      const { visit } = await as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: jobs[0]!._id });
      expect(visit).toMatchObject({ extras: ["Interior windows × 4"], repeats: "Every 7 days" });
      expect(JSON.stringify(visit)).not.toMatch(/500|2000|\$/);
    }
    const once = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, priceCents: 9000, startsAt: JOB_START, endsAt: JOB_END });
    expect((await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: once })).visit).toMatchObject({ extras: [], repeats: null });
  });

  it("shows nothing once the link is revoked, expired or forged, the visit is cancelled, or it is no longer theirs", async () => {
    const s = await setup();
    const key = await publish(s.as, s.companyId, spec());
    const jobId = await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, priceCents: 9000, startsAt: JOB_START, endsAt: JOB_END });
    const token = await link(s, jobId);
    const row = await s.t.run(async (ctx) => (await ctx.db.query("retentionLinks").collect())[0]);
    const none = async (state: string | null) => {
      const found = await page(s, token);
      expect(found === null ? null : found.state).toBe(state);
      expect(JSON.stringify(found)).not.toMatch(/Wipe counters|Dana|Elm/);
    };
    expect(await scopeOf(s, token)).toMatchObject({ kind: "list" });
    expect(await page(s, `${token.slice(0, -2)}xx`)).toBeNull();
    await s.t.run((ctx) => ctx.db.patch(row._id, { expiresAt: Date.now() - 1 }));
    await none("expired");
    await s.t.run((ctx) => ctx.db.patch(row._id, { expiresAt: Date.now() + DAY, revokedAt: Date.now() }));
    await none("revoked");
    await s.t.run((ctx) => ctx.db.patch(row._id, { revokedAt: undefined }));
    // A visit that moved to another customer is not the first one's to read any more.
    const someoneElse = await s.as.mutation(api.customers.create, { companyId: s.companyId, name: "Other Person", kind: "home" });
    await s.t.run((ctx) => ctx.db.patch(jobId, { customerId: someoneElse }));
    expect(await page(s, token)).toMatchObject({ visit: null, service: null, property: null });
    await s.t.run((ctx) => ctx.db.patch(jobId, { customerId: s.place.customerId }));
    await s.as.mutation(api.jobs.cancel, { companyId: s.companyId, jobId, reason: "Customer asked" });
    expect(await page(s, token)).toMatchObject({ visit: { status: "cancelled", scope: null } });
  });
});

describe("a contract's visit", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv("ACTION_LINK_SECRET", TEST_LINK_SECRET);
    vi.stubEnv("LINK_ORIGIN", "https://link.example");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("lists that day's own contract tasks to the client, and gives the crew the service's zone rules once", async () => {
    const s = await commercialSetup();
    // The service's checklist asks for photos and the lead's word on restrooms.
    const [template] = await s.as.query(api.dispatchOps.checklistTemplates, { companyId: s.companyId });
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, templateId: template.templateId, serviceType: template.serviceType, expectedVersion: 1, items: [{ label: "General tidy", section: "Restrooms", areaId: "wc" }], areas: [{ id: "wc", photos: true, confirm: true }] });
    const draftId = await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }]);
    const { setupId } = await accept(s, draftId);
    const planId = await begin(s, setupId, "hq");
    const day = (await shifts(s, planId))["2027-03-31"]!;
    expect(day.tasks).toEqual(["Empty trash", "Clean restrooms", "Clean glass"]);
    const crew = await s.t.run(async (ctx) => ({ areas: (await ctx.db.query("checklistAreas").collect()).filter((row) => row.jobId === day.jobId), items: (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === day.jobId) }));
    expect(crew.areas).toMatchObject([{ key: "wc", name: "Restrooms", confirm: true }]);
    expect(crew.items.map((item) => [item.label, item.areaKey ?? null])).toEqual([["Empty trash", null], ["Clean restrooms", "wc"], ["Clean glass", null]]);
    const scope = await scopeOf(s, await link(s, day.jobId));
    expect(scope).toEqual({ kind: "list", areas: [{ name: "Offices", tasks: ["Empty trash"] }, { name: "Restrooms", tasks: ["Clean restrooms"] }, { name: "General", tasks: ["Clean glass"] }], added: [], excluded: ["Window exteriors"] });
    expect(JSON.stringify(scope)).not.toContain("Lobby doors");
  });

  it("follows a change to the contract: a zone taken off stops asking, and a new one asks as it would today", async () => {
    const s = await commercialSetup();
    const { as, companyId, t } = s;
    const [template] = await as.query(api.dispatchOps.checklistTemplates, { companyId });
    const zones = [{ id: "wc", name: "Restrooms" }, { id: "kit", name: "Kitchen" }];
    await as.mutation(api.dispatchOps.setChecklistTemplate, { companyId, templateId: template.templateId, serviceType: template.serviceType, expectedVersion: 1, items: zones.map((zone) => ({ label: "Tidy", section: zone.name, areaId: zone.id })), areas: zones.map((zone) => ({ id: zone.id, photos: true, confirm: true })) });
    const { setupId } = await accept(s, await draftFor(s, [{ key: "hq", propertyId: await property(s, "1 Main St"), matrix: SCOPE }]));
    const planId = await begin(s, setupId, "hq");
    const contract = (await as.query(api.commercialContracts.forSetup, { companyId, setupId }))!;
    const rows = [...SCOPE.filter((row) => row.id !== "restrooms" && !row.extra), { id: "kitchen", task: "Clean kitchen", frequency: "each_visit" as const, zone: "Kitchen", recurrence: { kind: "every_visit" as const } }];
    const { version } = await as.mutation(api.commercialContracts.proposeAmendment, { companyId, contractId: contract._id, siteKey: "hq", rows, effectiveFrom: "2027-04-12", reason: "The client asked" });
    await as.mutation(api.commercialContracts.decideAmendment, { companyId, contractId: contract._id, version, approve: true, clientAgreed: "By email" });
    const days = await shifts(s, planId);
    const visit = (date: string) =>
      t.run(async (ctx) => ({
        areas: (await ctx.db.query("checklistAreas").collect()).filter((row) => row.jobId === days[date]!.jobId).map((row) => row.key),
        items: (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === days[date]!.jobId && row.areaKey).map((row) => [row.label, row.areaKey]),
      }));
    expect(await visit("2027-04-07")).toEqual({ areas: ["wc"], items: [["Clean restrooms", "wc"]] });
    expect(await visit("2027-04-14")).toEqual({ areas: ["kit"], items: [["Clean kitchen", "kit"]] });
  });
});
