/**
 * The checklist from its template to the crew's answers (docs/field/01-checklists.md): each save lands on the
 * exact service's checklist, every accepted checklist can be finished, and one cleaner's answer is never
 * replaced by a teammate's older screen.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accepted, dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { company, dispatchJob, HOUR, JOB_END, JOB_START, refusal } from "../tests/harness";
import { homeSpec, publish, republish } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { groupAreas, photoRefusal, VISIT_PHOTOS } from "./lib/checklist/areas";
import { applyTemplate } from "./lib/dispatch/templates";
import { isPreserved, openCase, preserveJobEvidence } from "./lib/quality/cases";
import { jobFacts } from "./lib/quality/evidence";

type S = Awaited<ReturnType<typeof setup>>;
const MINUTE = 60_000;
// The first test in a file loads every function; on a busy machine that alone can pass five seconds.
vi.setConfig({ testTimeout: 30_000 });

export async function photo(s: S, token: string, kind: "before" | "after" | "item" | "issue", clientKey: string, target: { itemId?: Id<"checklistItems">; areaKey?: string } = {}) {
  const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob(["jpeg-bytes"], { type: "image/jpeg" })));
  return s.t.mutation(api.links.attachPhoto, { token, storageId, kind, clientKey, ...target });
}
const detail = async (s: S, token: string) => (await s.t.query(api.links.job, { token })).detail!;
const itemsOf = (s: S, jobId: Id<"jobs">) => s.t.run(async (ctx) => (await ctx.db.query("checklistItems").collect()).filter((row) => row.jobId === jobId).sort((a, b) => a.order - b.order));

/** Lena and Rosa, both accepted on one two-cleaner visit. Lena leads. */
export async function pair(s: S, items: { label: string; section?: string; requiresPhoto?: boolean }[]) {
  await s.autonomous();
  const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
  await s.t.run(async (ctx) => ctx.db.patch(jobId, { requiredCrew: 2 }));
  await s.t.mutation(internal.dispatch.cover, { jobId });
  await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items });
  await flush(s.t);
  const tokens: Partial<Record<"Lena" | "Rosa", string>> = {};
  for (const name of ["Lena", "Rosa"] as const) {
    tokens[name] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") })).jobToken!;
    await flush(s.t);
  }
  vi.setSystemTime(JOB_START + 2 * MINUTE);
  for (const token of Object.values(tokens)) await s.t.mutation(api.links.checkInJob, { token });
  await flush(s.t);
  return { jobId, lena: tokens.Lena!, rosa: tokens.Rosa! };
}

describe("reproduced failures", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("keeps the first cleaner's skip reason and name when a teammate's older screen sends another", async () => {
    const s = await setup();
    const { jobId, lena, rosa } = await pair(s, [{ label: "Balcony" }]);
    const [balcony] = (await detail(s, lena)).checklist;
    // Both screens show Pending.
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: balcony.id, state: "skipped", skipReason: "Door is locked", expected: "pending" });
    const second = await refusal(s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: balcony.id, state: "skipped", skipReason: "No time", expected: "pending" }));
    expect(second).toContain("Lena");
    const [kept] = await itemsOf(s, jobId);
    expect(kept).toMatchObject({ state: "skipped", skipReason: "Door is locked", byCleanerId: s.cleaners.Lena });
    // Sending the first answer again changes nothing.
    vi.setSystemTime(JOB_START + 5 * MINUTE);
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: balcony.id, state: "skipped", skipReason: "Door is locked", expected: "pending" });
    expect((await itemsOf(s, jobId))[0]).toEqual(kept);
  });

  it("gives a checklist with 31 photo tasks a way to be finished without a false skip", async () => {
    const s = await setup();
    const labels = Array.from({ length: 31 }, (_, i) => `Room ${i + 1}`);
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard", items: labels.map((label) => ({ label, section: "Rooms", requiresPhoto: true })) });
    const a = await accepted(s, {});
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: a.jobToken });
    const items = (await detail(s, a.jobToken)).checklist;
    expect(items).toHaveLength(31);
    for (const [index, item] of items.entries()) {
      await photo(s, a.jobToken, "item", `room-photo-${index}`, { itemId: item.id });
      await s.t.mutation(api.links.setChecklistItem, { token: a.jobToken, itemId: item.id, state: "done", expected: "pending" });
    }
    const page = await detail(s, a.jobToken);
    expect(page.beforeSubmit).toEqual([]);
    expect(new Set(page.photos.item.map((row) => row.itemId)).size).toBe(31);
    expect(await s.t.mutation(api.links.submitJob, { token: a.jobToken, incomplete: false })).toMatchObject({ status: "submitted_for_review" });
  });

  it("edits the published service's own checklist from Dispatch, and leaves a same-named service alone", async () => {
    const s = await setup();
    const included = (id: string, label: string) => [{ id, label, section: "Kitchen", requiresPhoto: false }];
    const home = await publish(s.as, s.companyId, homeSpec({ name: "Deep clean", included: included("oven", "Clean inside the oven") }));
    const rental = await publish(s.as, s.companyId, homeSpec({ name: "Deep clean", included: included("beds", "Strip and make the beds") }));
    const listed = await s.as.query(api.dispatchOps.checklistTemplates, { companyId: s.companyId });
    const mine = listed.find((row) => row.items[0].label === "Clean inside the oven")!;
    expect(mine.version).toBe(1);
    const saved = await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, templateId: mine.templateId, serviceType: mine.serviceType, items: [{ label: "Clean inside the oven" }, { label: "Wipe the hood" }], expectedVersion: 1 });
    expect(saved.version).toBe(2);
    const book = async (serviceId: string, hours: number) => itemsOf(s, await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId, priceCents: 10000, startsAt: JOB_START + hours * HOUR, endsAt: JOB_END + hours * HOUR }));
    expect((await book(home, 24)).map((row) => row.label)).toEqual(["Clean inside the oven", "Wipe the hood"]);
    expect((await book(rental, 48)).map((row) => row.label)).toEqual(["Strip and make the beds"]);
    // A save made from the version before is still refused.
    expect(await refusal(s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, templateId: mine.templateId, serviceType: mine.serviceType, items: [{ label: "Sinks" }], expectedVersion: 1 }))).toContain("since you opened it");
  });
});

const areaRows = (s: S, jobId: Id<"jobs">) => s.t.run(async (ctx) => (await ctx.db.query("checklistAreas").collect()).filter((row) => row.jobId === jobId));

describe("one answer at a time", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("refuses a done sent from before the task was done and undone, through both ways in", async () => {
    const s = await setup();
    const { jobId, lena, rosa } = await pair(s, [{ label: "Oven" }]);
    const stale = (await detail(s, rosa)).checklist[0];
    expect(stale.revision).toBe(0);
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: stale.id, state: "done", expected: "pending", revision: 0 });
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: stale.id, state: "pending", expected: "done", revision: 1 });
    // Rosa's screen says Pending and so does the record: only the revision tells them apart.
    const late = s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: stale.id, state: "done", expected: "pending", revision: 0 });
    await expect(late).rejects.toMatchObject({ data: { code: "conflict" } });
    expect((await itemsOf(s, jobId))[0]).toMatchObject({ state: "pending", revision: 2 });
    await s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: stale.id, state: "done", expected: "pending", revision: 2 });
    // The same answer again, from either cleaner and any screen, is harmless and changes no name or time.
    const [done] = await itemsOf(s, jobId);
    vi.setSystemTime(JOB_START + 9 * MINUTE);
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: stale.id, state: "done", revision: 0 });
    expect((await itemsOf(s, jobId))[0]).toEqual(done);
    expect(done.byCleanerId).toBe(s.cleaners.Rosa);
  });

  it("still takes an answer from a page that sends neither, and never over someone's reason", async () => {
    const s = await setup();
    const { jobId, lena, rosa } = await pair(s, [{ label: "Oven" }, { label: "Balcony" }]);
    const [oven, balcony] = (await detail(s, lena)).checklist;
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: oven.id, state: "done" });
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: balcony.id, state: "skipped", skipReason: "Door is locked" });
    expect(await refusal(s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: balcony.id, state: "skipped", skipReason: "Raining" }))).toContain("Door is locked");
    // Nor may it quietly turn a teammate's skip into done.
    expect(await refusal(s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: balcony.id, state: "done" }))).toContain("Door is locked");
    expect((await itemsOf(s, jobId)).map((row) => [row.state, row.skipReason])).toEqual([["done", undefined], ["skipped", "Door is locked"]]);
    expect(await refusal(s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: oven.id, state: "skipped", skipReason: "  a ", revision: 1 }))).toBe("Say why this item is skipped.");
  });
});

describe("photos: every required one has room", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("caps one task's photos, keeps the other kinds' limit, and refuses a photo for another visit's task", async () => {
    const s = await setup();
    const { lena } = await pair(s, [{ label: "Oven", requiresPhoto: true }, { label: "Sink", requiresPhoto: true }]);
    const [oven, sink] = (await detail(s, lena)).checklist;
    for (let i = 0; i < 10; i += 1) await photo(s, lena, "item", `oven-photo-${i}00`, { itemId: oven.id });
    expect(await refusal(photo(s, lena, "item", "oven-photo-last", { itemId: oven.id }))).toBe("This task already has 10 photos.");
    // The same photo again is the same record, and the other task still has its own room.
    expect(await photo(s, lena, "item", "oven-photo-000", { itemId: oven.id })).toMatchObject({ duplicate: true });
    await photo(s, lena, "item", "sink-photo-000", { itemId: sink.id });
    for (let i = 0; i < 30; i += 1) await photo(s, lena, "before", `before-photo-${i}`);
    expect(await refusal(photo(s, lena, "before", "before-photo-31st"))).toBe("This job already has 30 photos of this kind.");
    const elsewhere = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 72 * HOUR, endsAt: JOB_END + 72 * HOUR });
    const other = await s.t.run(async (ctx) => ctx.db.insert("checklistItems", { companyId: s.companyId, jobId: elsewhere, order: 0, label: "Elsewhere", requiresPhoto: true, state: "pending" }));
    expect(await refusal(photo(s, lena, "item", "wrong-photo-000", { itemId: other }))).toBe("Not found.");
    // A photo taken away leaves a done task short of its proof, and says so.
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: sink.id, state: "done", revision: 0 });
    const sinkPhoto = (await detail(s, lena)).photos.item.find((row) => row.itemId === sink.id)!;
    await s.t.mutation(api.links.removePhoto, { token: lena, evidenceId: sinkPhoto.id });
    expect((await detail(s, lena)).beforeSubmit).toContain('"Sink" needs a photo.');
    expect(await s.t.mutation(api.links.submitJob, { token: lena, incomplete: true, note: "The sink photo would not save" })).toMatchObject({ status: "submitted_for_review", waitingOnCrew: 1 });
  });

  it("keeps the last room for what is still required, whatever else was sent", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ _id: `i${i}`, requiresPhoto: true }));
    const areas = Array.from({ length: 40 }, (_, i) => ({ key: `a${i}`, name: `Zone ${i}`, photos: true, confirm: false }));
    const photos: { kind: "before" | "after" | "item" | "issue"; checklistItemId?: string; areaKey?: string }[] = [];
    const visit = { photos, items, areas, before: 20, after: 20 };
    // Extras for one task after another, until the visit says no more.
    let refused: string | null = null;
    for (let i = 0; i < 300 && !refused; i += 1)
      for (let n = 0; n < 10 && !refused; n += 1) {
        refused = photoRefusal({ kind: "item", itemId: `i${i}` }, visit);
        if (!refused) photos.push({ kind: "item", checklistItemId: `i${i}` });
      }
    expect(refused).toContain("room for the required ones");
    // Everything still required fits, and nothing optional does.
    for (const item of items)
      if (!photos.some((row) => row.checklistItemId === item._id)) {
        expect(photoRefusal({ kind: "item", itemId: item._id }, visit)).toBeNull();
        photos.push({ kind: "item", checklistItemId: item._id });
      }
    for (const area of areas)
      for (const kind of ["before", "after"] as const) {
        expect(photoRefusal({ kind, areaKey: area.key }, visit)).toBeNull();
        photos.push({ kind, areaKey: area.key });
      }
    expect(photos.length).toBeLessThanOrEqual(VISIT_PHOTOS);
  });
});

/** A commercial checklist with two zones that share a name, and one ordinary area. */
const ZONES = {
  items: [
    { label: "Clean fixtures", section: "Restroom", areaId: "north" },
    { label: "Clean fixtures", section: "Restroom", areaId: "south" },
    { label: "Empty trash", section: "Break room" },
  ],
  areas: [
    { id: "north", photos: true, confirm: true },
    { id: "south", photos: true, confirm: false },
  ],
};

describe("the clock and the photos everyone reads", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("says the deadline on the building's clock, on the offer and on the job", async () => {
    const s = await setup();
    await s.t.run((ctx) => ctx.db.patch(s.place.propertyId, { timezone: "America/Los_Angeles" }));
    const a = await accepted(s);
    await s.t.run((ctx) => ctx.db.patch(a.jobId, { hardDeadlineAt: JOB_END + HOUR }));
    const page = await detail(s, a.jobToken);
    expect(page.when).toMatch(/ PST$/);
    expect(page.mustFinishBy).toBe("Tue, Mar 2, 11:00 AM PST");
  });

  it("gives Quality every photo with what it is of, and keeps every one of them for a serious case", async () => {
    const s = await setup();
    const { jobId, lena } = await pair(s, [{ label: "Oven", section: "Kitchen", requiresPhoto: true }]);
    const [oven] = (await detail(s, lena)).checklist;
    await photo(s, lena, "item", "oven-photo-0001", { itemId: oven.id });
    const first = await s.t.run(async (ctx) => (await ctx.db.query("evidence").first())!);
    await s.t.run(async (ctx) => {
      const { companyId, assignmentId, cleanerId, storageId } = first;
      for (let i = 0; i < 520; i += 1) await ctx.db.insert("evidence", { companyId, jobId, assignmentId, cleanerId, storageId, kind: "after", clientKey: `bulk-photo-${i}`, uploadedAt: first.uploadedAt + 1 + i });
    });
    const caseId = await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").first())!;
      const { row } = await openCase(ctx, { companyId: s.companyId, key: "photos", job: await ctx.db.get(jobId), origin: "owner_report", title: "Damage", happened: "Damage reported.", doing: "Looking.", actor: { kind: "member", memberId: member._id } });
      await preserveJobEvidence(ctx, row, { kind: "member", memberId: member._id });
      return row._id;
    });
    const seen = await s.as.query(api.quality.caseDetail, { companyId: s.companyId, caseId });
    expect(seen!.photos).toHaveLength(521);
    expect(seen!.photos[0]).toMatchObject({ kind: "item", of: "Oven" });
    const last = await s.t.run(async (ctx) => (await ctx.db.query("evidence").order("desc").first())!);
    expect(await s.t.run((ctx) => isPreserved(ctx, s.companyId, last._id))).toBe(true);
  });
});

describe("areas with a rule of their own", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  async function zoned(s: S) {
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard", ...ZONES, expectedVersion: 0 });
    await s.autonomous();
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await s.t.run(async (ctx) => ctx.db.patch(jobId, { requiredCrew: 2 }));
    await s.t.mutation(internal.dispatch.cover, { jobId });
    await flush(s.t);
    const lena = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Lena, "offer") })).jobToken!;
    await flush(s.t);
    const rosa = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES.Rosa, "offer") })).jobToken!;
    await flush(s.t);
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    for (const token of [lena, rosa]) await s.t.mutation(api.links.checkInJob, { token });
    await flush(s.t);
    return { jobId, lena, rosa };
  }

  it("issues them once, keeps two zones with one name apart, and leaves ordinary visits without any", async () => {
    const s = await setup();
    const { jobId, lena } = await zoned(s);
    const page = await detail(s, lena);
    expect(groupAreas(page.checklist).map((area) => [area.name, area.id, area.rows.length])).toEqual([["Restroom", "north", 1], ["Restroom", "south", 1], ["Break room", null, 1]]);
    expect(page.areas).toMatchObject([{ key: "north", name: "Restroom", confirm: true, before: 0, after: 0, outcome: null }, { key: "south", confirm: false }]);
    // A later checklist doesn't reach this visit, and running the copy again adds nothing.
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard", items: [{ label: "Only this" }], expectedVersion: 1 });
    await s.t.run(async (ctx) => applyTemplate(ctx, (await ctx.db.get(jobId))!));
    expect(await itemsOf(s, jobId)).toHaveLength(3);
    expect(await areaRows(s, jobId)).toHaveLength(2);
    const plain = await dispatchJob(s.as, s.companyId, s.place, { startsAt: JOB_START + 48 * HOUR, endsAt: JOB_END + 48 * HOUR });
    expect(await areaRows(s, plain)).toEqual([]);
  });

  it("takes an area's photos only for that area, and only through a link that adds that kind", async () => {
    const s = await setup();
    const { lena } = await zoned(s);
    await photo(s, lena, "before", "north-before-01", { areaKey: "north" });
    await photo(s, lena, "after", "north-after-001", { areaKey: "north" });
    const after = await detail(s, lena);
    expect(after.areas.map((area) => [area.key, area.before, area.after])).toEqual([["north", 1, 1], ["south", 0, 0]]);
    expect(after.beforeSubmit).toContain('"Restroom (2 of 2)" needs before and after photos.');
    expect(await refusal(photo(s, lena, "before", "nowhere-before-1", { areaKey: "lobby" }))).toBe("Not found.");
    expect(await refusal(photo(s, lena, "issue", "issue-in-area-01", { areaKey: "north" }))).toBe("Not found.");
    // The checklist link works the list. It adds no before or after photo, and is given none to show.
    const checklist = linkFor(PHONES.Lena, "checklist");
    expect(await refusal(photo(s, checklist, "before", "via-checklist-01", { areaKey: "south" }))).toBe("Not allowed.");
    const focused = await detail(s, checklist);
    expect(focused.photos).toMatchObject({ before: [], after: [], issue: [] });
    expect(focused.areas[0]).toMatchObject({ before: 1, after: 1 });
    expect(focused).toMatchObject({ estimatedPay: null, accessInstructions: null, customerAccess: null, instructions: null, reports: [] });
  });

  it("lets the crew lead alone say how a zone was left, with both photos for complete and a note otherwise", async () => {
    const s = await setup();
    const { jobId, lena, rosa } = await zoned(s);
    const north = (await detail(s, lena)).checklist[0];
    expect((await detail(s, rosa)).confirmsAreas).toBe(false);
    expect(await refusal(s.t.mutation(api.links.confirmArea, { token: rosa, areaKey: "north", status: "complete" }))).toBe("The crew lead confirms each area.");
    expect(await refusal(s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "south", status: "complete" }))).toBe("Not found.");
    expect(await refusal(s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "complete" }))).toBe("Add before and after photos of “Restroom (1 of 2)” before you mark it complete.");
    expect(await refusal(s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "partial" }))).toBe("Say what was left in “Restroom (1 of 2)”.");
    await photo(s, lena, "before", "north-before-01", { areaKey: "north" });
    await photo(s, lena, "after", "north-after-001", { areaKey: "north" });
    expect(await refusal(s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "complete" }))).toContain("isn't done or skipped yet");
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: north.id, state: "done", revision: 0 });
    await s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "complete", revision: 0 });
    expect(await refusal(s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "partial", note: "Mirror left", revision: 0 }))).toContain("was confirmed since your screen loaded");
    // Taking the proof away leaves "complete" short of it.
    const [first] = (await detail(s, lena)).photos.before;
    await s.t.mutation(api.links.removePhoto, { token: lena, evidenceId: first.id });
    expect((await detail(s, lena)).beforeSubmit).toContain('"Restroom (1 of 2)" is marked complete and needs a before photo.');
    await s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "partial", note: "Water was shut off", revision: 1 });
    const office = (await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId })).progress.areas;
    expect(office).toMatchObject([{ key: "north", missing: null, outcome: { status: "partial", note: "Water was shut off", by: "Lena" } }, { key: "south", missing: "before and after photos", outcome: null }]);
  });

  it("stops calling a zone complete when one of its tasks is opened again", async () => {
    const s = await setup();
    const { jobId, lena, rosa } = await zoned(s);
    const north = (await detail(s, lena)).checklist[0];
    await photo(s, lena, "before", "north-before-01", { areaKey: "north" });
    await photo(s, lena, "after", "north-after-001", { areaKey: "north" });
    await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: north.id, state: "done", revision: 0 });
    await s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "complete", revision: 0 });
    await s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: north.id, state: "pending", revision: 1 });
    expect((await areaRows(s, jobId)).find((row) => row.key === "north")).toMatchObject({ revision: 2 });
    expect((await detail(s, lena)).areas[0].outcome).toBeNull();
    // Partial still describes a zone with work left, so it stands.
    await s.t.mutation(api.links.confirmArea, { token: lena, areaKey: "north", status: "partial", note: "Mirror left", revision: 2 });
    await s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: north.id, state: "done", revision: 2 });
    await s.t.mutation(api.links.setChecklistItem, { token: rosa, itemId: north.id, state: "pending", revision: 3 });
    expect((await detail(s, lena)).areas[0].outcome).toMatchObject({ status: "partial" });
  });

  it("sends the visit to review once, with the unconfirmed zone and the missing photos on it", async () => {
    const s = await setup();
    const { jobId, lena, rosa } = await zoned(s);
    for (const item of (await detail(s, lena)).checklist) await s.t.mutation(api.links.setChecklistItem, { token: lena, itemId: item.id, state: "done", revision: 0 });
    expect(await refusal(s.t.mutation(api.links.submitJob, { token: lena, incomplete: false }))).toContain('"Restroom (1 of 2)" isn\'t confirmed.');
    expect(await s.t.mutation(api.links.submitJob, { token: lena, incomplete: true, note: "Camera broke before the restrooms" })).toMatchObject({ waitingOnCrew: 1 });
    expect(await s.tasks("needs_decision", "quality")).toHaveLength(0);
    // Rosa isn't asked to call the visit incomplete because the lead left without confirming a zone.
    const page = await detail(s, rosa);
    expect(page.beforeSubmit).toEqual(['"Restroom (2 of 2)" needs before and after photos.']);
    await photo(s, rosa, "before", "south-before-01", { areaKey: "south" });
    await photo(s, rosa, "after", "south-after-001", { areaKey: "south" });
    expect(await s.t.mutation(api.links.submitJob, { token: rosa, incomplete: false })).toMatchObject({ status: "submitted_for_review", waitingOnCrew: 0 });
    const reviews = (await s.tasks("needs_decision", "quality")).filter((task) => task.handoffTo === "quality");
    expect(reviews).toHaveLength(1);
    expect(reviews[0].openQuestion).toContain("Areas confirmed complete: 0 of 1 (Restroom (1 of 2): not confirmed)");
    const facts = await s.t.run(async (ctx) => jobFacts(ctx, (await ctx.db.get(jobId))!));
    expect(facts.areas).toMatchObject([{ key: "north", before: 0, outcome: null }, { key: "south", before: 1, after: 1 }]);
  });
});

describe("a service's checklist, saved and retired where it was opened", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  const kitchen = (label: string) => [{ id: label.toLowerCase().replace(/\W+/g, "-"), label, section: "Kitchen", requiresPhoto: false }];

  it("keeps an edited checklist when only the price is published, and follows the scope when that changes", async () => {
    const s = await setup();
    const spec = homeSpec({ included: kitchen("Wipe counters") });
    const key = await publish(s.as, s.companyId, spec);
    const list = async () => (await s.as.query(api.dispatchOps.checklistTemplates, { companyId: s.companyId }))[0];
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, templateId: (await list()).templateId, serviceType: "ignored", expectedVersion: 1, items: [{ label: "Wipe counters", section: "Kitchen", areaId: "k" }, { label: "Dry the sink", section: "Kitchen", areaId: "k" }], areas: [{ id: "k", photos: true, confirm: false }] });
    await republish(s.as, s.companyId, key, homeSpec({ included: kitchen("Wipe counters"), pricing: { ...spec.pricing, baseCents: 15000 } as typeof spec.pricing }));
    expect(await list()).toMatchObject({ version: 2, serviceType: "Standard clean", service: { category: "residential" } });
    await republish(s.as, s.companyId, key, homeSpec({ included: [...kitchen("Wipe counters"), ...kitchen("Clean the hood")] }));
    // The kitchen still asks for its own photos: that rule is about the room, not about one version's tasks.
    expect(await list()).toMatchObject({ version: 3, items: [{ label: "Wipe counters", areaId: "k" }, { label: "Clean the hood", areaId: "k" }], areas: [{ id: "k", name: "Kitchen", photos: true }] });
  });

  it("stops using the exact checklist, without an older one saved by name coming back for it", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard clean", items: [{ label: "An old list" }], expectedVersion: 0 });
    vi.setSystemTime(Date.now() + 1000);
    const key = await publish(s.as, s.companyId, homeSpec({ included: kitchen("Wipe counters") }));
    const book = async (hours: number) => (await itemsOf(s, await s.as.mutation(api.jobs.create, { companyId: s.companyId, ...s.place, serviceId: key, priceCents: 10000, startsAt: JOB_START + hours * HOUR, endsAt: JOB_END + hours * HOUR }))).map((row) => row.label);
    expect(await book(24)).toEqual(["Wipe counters"]);
    const rows = await s.as.query(api.dispatchOps.checklistTemplates, { companyId: s.companyId });
    const own = rows.find((row) => row.service)!;
    vi.setSystemTime(Date.now() + 1000);
    await s.as.mutation(api.dispatchOps.retireChecklistTemplate, { companyId: s.companyId, templateId: own.templateId });
    expect(await book(48)).toEqual([]);
    expect((await s.as.query(api.dispatchOps.checklistTemplates, { companyId: s.companyId })).map((row) => [row.service === null, row.retired])).toEqual(expect.arrayContaining([[true, false], [false, true]]));
    // Another company can neither read, save nor retire it.
    const other = await company(s.t, "owner-b", "Bravo Cleaning");
    expect(await refusal(other.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: other.companyId, templateId: own.templateId, serviceType: "x", items: [{ label: "Mine" }], expectedVersion: 1 }))).toBe("Not found.");
    expect(await refusal(other.as.mutation(api.dispatchOps.retireChecklistTemplate, { companyId: other.companyId, templateId: own.templateId }))).toBe("Not found.");
  });

  it("leaves a stopped checklist stopped when only the price is published, and starts one again with a new scope", async () => {
    const s = await setup();
    const spec = homeSpec({ included: kitchen("Wipe counters") });
    const key = await publish(s.as, s.companyId, spec);
    const list = async () => (await s.as.query(api.dispatchOps.checklistTemplates, { companyId: s.companyId }))[0];
    await s.as.mutation(api.dispatchOps.retireChecklistTemplate, { companyId: s.companyId, templateId: (await list()).templateId });
    await republish(s.as, s.companyId, key, homeSpec({ included: kitchen("Wipe counters"), pricing: { ...spec.pricing, baseCents: 15000 } as typeof spec.pricing }));
    expect(await list()).toMatchObject({ version: 1, retired: true });
    await republish(s.as, s.companyId, key, homeSpec({ included: kitchen("Clean the hood") }));
    expect(await list()).toMatchObject({ version: 2, retired: false, items: [{ label: "Clean the hood" }] });
  });

  it("points at the checklist that is there when one is added under a name already in use", async () => {
    const s = await setup();
    const add = () => s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Windows", items: [{ label: "Glass" }], expectedVersion: 0 });
    const { templateId } = await add();
    expect(await refusal(add())).toContain("“Windows” already has a checklist");
    await s.as.mutation(api.dispatchOps.retireChecklistTemplate, { companyId: s.companyId, templateId });
    expect(await refusal(add())).toContain("Use again, edited");
  });

  it("adds a task to the room that is there, not to a second card of the same name", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard", items: [{ label: "Oven", section: "Kitchen", areaId: "a-1" }] });
    const jobId = await dispatchJob(s.as, s.companyId, s.place, {});
    await s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId, items: [{ label: "Oven", section: "Kitchen" }, { label: "Sink", section: "Kitchen" }] });
    expect(groupAreas(await itemsOf(s, jobId)).map((area) => [area.name, area.rows.length])).toEqual([["Kitchen", 2]]);
  });

  it("changes one visit's checklist without losing its photos or its contract, and says it was changed", async () => {
    const s = await setup();
    await s.as.mutation(api.dispatchOps.setChecklistTemplate, { companyId: s.companyId, serviceType: "Standard", items: [{ label: "Oven", section: "Kitchen", requiresPhoto: true }, { label: "Sink", section: "Kitchen" }] });
    const a = await accepted(s, {});
    vi.setSystemTime(JOB_START + 2 * MINUTE);
    await s.t.mutation(api.links.checkInJob, { token: a.jobToken });
    const [oven, sink] = (await detail(s, a.jobToken)).checklist;
    await photo(s, a.jobToken, "item", "oven-photo-0001", { itemId: oven.id });
    const set = (items: { itemId?: Id<"checklistItems">; label: string; section?: string; requiresPhoto?: boolean }[]) => s.as.mutation(api.dispatchOps.setChecklist, { companyId: s.companyId, jobId: a.jobId, items });
    const progress = async () => (await s.as.query(api.fieldOps.visit, { companyId: s.companyId, jobId: a.jobId })).progress;
    // Saved again as it was: still the version it came from.
    await set([{ label: "Oven", section: "Kitchen", requiresPhoto: true }, { label: "Sink", section: "Kitchen" }]);
    expect((await progress()).customized).toBeNull();
    expect(await refusal(set([{ label: "Sink", section: "Kitchen" }]))).toContain('"Oven" already has a photo');
    await set([{ label: "oven", section: "Kitchen", requiresPhoto: true }, { itemId: sink.id, label: "Sink and tap", section: "Kitchen" }, { label: "Balcony" }]);
    expect(await progress()).toMatchObject({ checklistVersion: { version: 1 }, customized: { by: expect.any(String) }, checklist: [{ id: oven.id }, { id: sink.id, label: "Sink and tap" }, { label: "Balcony" }] });
    expect((await detail(s, a.jobToken)).photos.item).toMatchObject([{ itemId: oven.id }]);
    await s.t.run(async (ctx) => ctx.db.patch(sink.id, { scopeTaskId: "restrooms" }));
    expect(await refusal(set([{ label: "Oven", section: "Kitchen", requiresPhoto: true }]))).toContain("in the client's contract");
  });
});
