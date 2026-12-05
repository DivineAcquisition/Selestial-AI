/** @vitest-environment edge-runtime */
/**
 * Platform review (P2-087, P2-088, P3-068, P4-090, P4-091): erasure, crew pay and migration staging. Erasing a cleaner
 * deletes every photo they uploaded, however long their history; no one but the Owner sees what the Owner set as a
 * correction visit's crew pay; an Instant Shine file whose staging was interrupted can be staged again to the end; and the
 * undo preview says what the undo does for a cleaner, property or customer on many imported visits. Each test failed
 * before its repair. Fake providers and fake credentials only; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv } from "../tests/dispatchHarness";
import { addMember, company, NOW, readyCleaner, runSteps, start, type T } from "../tests/harness";
import { careLink, flush, retentionSetup } from "../tests/retentionHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { adaptInstantShine, type Adapted } from "./lib/migration/sources/instantShine/adapt";
import { FIXTURE, TODAY } from "./lib/migration/sources/instantShine/fixtures";
import { serviceDrafts } from "./lib/migration/sources/instantShine/pricing";
import { setCorrectionPay, submitAction } from "./lib/retention/actions";
import { blankSpec } from "./lib/services/spec";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

type As = Awaited<ReturnType<typeof company>>["as"];
type StagedFile = Adapted["files"][number];

async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * What the Instant Shine panel does for one file (src/components/app/migration/source-instant-shine.tsx): start it, send
 * its rows in chunks of 400 unless the server says it already has the file, then finish it. `stopAfter` chunks, the
 * tab is closed.
 */
async function panelStage(as: As, companyId: Id<"companies">, file: StagedFile, stopAfter?: number) {
  const { fileId, already } = await as.mutation(api.migrationSources.stageFile, { companyId, source: "instant_shine", kind: file.kind, name: file.name, header: file.header, rowCount: file.rows.length, sha256: await sha256(JSON.stringify([file.header, file.rows])) });
  if (!already) {
    let chunks = 0;
    for (let start = 0; start < file.rows.length; start += 400) {
      if (stopAfter !== undefined && chunks === stopAfter) return { fileId, interrupted: true };
      await as.mutation(api.migrationSources.stageRows, { companyId, fileId, start, rows: file.rows.slice(start, start + 400).map((r) => r.cells) });
      chunks += 1;
    }
  }
  if (stopAfter !== undefined) return { fileId, interrupted: true };
  await as.mutation(api.migrationSources.finishFile, { companyId, fileId });
  return { fileId, interrupted: false };
}

// ── Erasure: the cleaner's photos ───────────────────────────────────────────────────────────────────

describe("Erasing a cleaner with a long history (P2-087)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // P2-087. Before the repair: the Photos step reads the cleaner's first 5,000 assignments and the photos on those jobs only, so
  // the photos Rosa took on her latest visit stay in file storage after she is erased (convex/lib/trust/erase.ts).
  it("deletes every photo the cleaner uploaded, on visits past their first 5,000, and more photos than one step deletes", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-erase", "Erase Cleaning");
    const rosa = await readyCleaner(as, companyId, "Rosa");
    const customerId = await as.mutation(api.customers.create, { companyId, name: "Dana Whitfield", kind: "home" });
    const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: "home", address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" } });
    const visit = async (ctx: Parameters<Parameters<T["run"]>[0]>[0], startsAt: number) => {
      const jobId = await ctx.db.insert("jobs", { companyId, customerId, propertyId, serviceType: "standard", scope: "x", requiredSkills: [], startsAt, endsAt: startsAt + 2 * HOUR, status: "completed", createdAt: startsAt - 7 * DAY });
      const assignmentId = await ctx.db.insert("assignments", { companyId, jobId, cleanerId: rosa, status: "accepted", scope: "x", payCents: 8000, offeredAt: startsAt - 7 * DAY, respondBy: startsAt - 6 * DAY, respondedAt: startsAt - 7 * DAY, jobStartsAt: startsAt });
      return { jobId, assignmentId };
    };
    const files = await t.run(async (ctx) => {
      // Five years of work: 5,000 visits done, none with photos.
      for (let i = 0; i < 5000; i += 1) await visit(ctx, NOW - 1900 * DAY + i * 8 * HOUR);
      // Last week's visit: Rosa photographed every room, 620 photos in all.
      const { jobId, assignmentId } = await visit(ctx, NOW - 7 * DAY);
      const out: Id<"_storage">[] = [];
      for (let i = 0; i < 620; i += 1) {
        const storageId = await ctx.storage.store(new Blob([`photo ${i}`], { type: "image/jpeg" }));
        await ctx.db.insert("evidence", { companyId, jobId, assignmentId, cleanerId: rosa, kind: i % 2 ? "after" : "before", storageId, clientKey: `photo-${i}`, uploadedAt: NOW - 7 * DAY + i });
        out.push(storageId);
      }
      return out;
    });

    const erased = await as.mutation(api.dataRights.eraseCleaner, { companyId, cleanerId: rosa, confirm: "ERASE" });
    expect(erased.steps.find((step) => step.step === "Photos")?.state).toBe("done");
    // What one step could not delete goes in steps of its own, straight after.
    await runSteps(t, { "dataRights:erasePhotos": internal.dataRights.erasePhotos });

    const left = await t.run(async (ctx) => {
      const evidence = (await ctx.db.query("evidence").collect()).filter((row) => row.cleanerId === rosa).length;
      const stored = new Set((await ctx.db.system.query("_storage").collect()).map((row) => row._id));
      return { evidence, files: files.filter((id) => stored.has(id)).length };
    });
    expect(left).toEqual({ evidence: 0, files: 0 });
  }, 30_000);
});

// ── Retention: the crew's pay on a correction visit ─────────────────────────────────────────────────

describe("A correction visit's crew pay (P2-088)", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  const SCOPE = "A full clean of the home.\n- Bathroom: Clean the shower\n- Kitchen: Wipe kitchen counters\nNot included: Inside the oven.";
  const CHECKLIST = [
    { label: "Clean the shower", state: "skipped" as const, skipReason: "Ran out of time" },
    { label: "Wipe kitchen counters", state: "done" as const },
  ];

  // P2-088. Before the repair: caseDetail returns visit.payBasisCents to every member, and the drawer shows an Office member
  // "Crew pay is worked out from $91.37"; the timeline entry the Owner's change wrote names the amount too
  // (convex/retentionAgent.ts caseDetail, src/components/app/screens/retention/drawer.tsx).
  it("shows an Office member that the crew's pay is set, never the amount", async () => {
    const s = await retentionSetup();
    await s.completed({ scope: SCOPE, checklist: CHECKLIST });
    const [ask] = await s.pending();
    expect((await s.approve(ask._id))?.ok).toBe(true);
    const sent = await s.t.mutation(api.retentionCare.submitFeedback, { token: careLink(), rating: 2, issue: { description: "The shower was not cleaned.", areas: [], wantsDifferentCleaner: false }, clientKey: "abcdefgh1" });
    expect(sent.ok).toBe(true);
    await flush(s.t);
    const recovery = (await s.cases()).find((c) => c.kind === "recovery")!;
    const office = await addMember(s.t, s.as, s.companyId, "office-a", "office");
    const officeView = () => office.query(api.retentionAgent.caseDetail, { companyId: s.companyId, caseId: recovery._id, asOf: Date.now() });

    // Waiting on the Owner: the Office member is told the pay is not set yet.
    const before = (await officeView()).actions.find((a) => a.kind === "correction_visit")!;
    expect({ payBasisCents: before.visit?.payBasisCents, paySet: before.visit?.paySet }).toEqual({ payBasisCents: null, paySet: false });

    await s.setPay(9137);
    const ownerVisit = (await s.detail(recovery._id)).actions.find((a) => a.kind === "correction_visit")!.visit;
    expect({ payBasisCents: ownerVisit?.payBasisCents, paySet: ownerVisit?.paySet }).toEqual({ payBasisCents: 9137, paySet: true });

    const detail = await officeView();
    const visit = detail.actions.find((a) => a.kind === "correction_visit")!.visit;
    expect({ payBasisCents: visit?.payBasisCents, paySet: visit?.paySet, showsTheAmount: JSON.stringify(detail).includes("$91.37") }).toEqual({ payBasisCents: null, paySet: true, showsTheAmount: false });
  });

  // P2-088. Before the repair: a correction visit offered to the customer first goes to approval once they accept, and what
  // the approval authorizes said "The crew is paid from a basis of $91.37", which every Manager reads in Approvals
  // (lib/retention/actions.ts authorizes).
  it("doesn't name the crew's pay in the approval a Manager reads", async () => {
    const s = await retentionSetup();
    await s.completed({ scope: SCOPE, checklist: CHECKLIST });
    const [ask] = await s.pending();
    expect((await s.approve(ask._id))?.ok).toBe(true);
    const sent = await s.t.mutation(api.retentionCare.submitFeedback, { token: careLink(), rating: 2, issue: { description: "The shower was not cleaned.", areas: [], wantsDifferentCleaner: false }, clientKey: "abcdefgh1" });
    expect(sent.ok).toBe(true);
    await flush(s.t);
    // Re-cleans go to approval. The Owner sets the crew's pay while the customer is asked; the customer says yes.
    await s.as.mutation(api.permissions.set, { companyId: s.companyId, action: "retention.remedy_within_limit", level: "propose" });
    const correction = (await s.actions()).find((a) => a.kind === "correction_visit" && a.status === "proposed")!;
    await s.t.run(async (ctx) => {
      const company = (await ctx.db.get(s.companyId))!;
      const owner = (await ctx.db.query("members").collect()).find((m) => m.companyId === s.companyId && m.role === "owner")!;
      await setCorrectionPay(ctx, company, correction._id, 9137, owner._id, false);
      await submitAction(ctx, company, correction._id, { kind: "system" });
    });
    const manager = await addMember(s.t, s.as, s.companyId, "manager-a", "manager");
    const approvals = (await manager.query(api.approvals.list, { companyId: s.companyId })).filter((row) => row.agent === "retention");
    expect(approvals.map((row) => row.action)).toContain("retention.remedy_within_limit");
    expect(JSON.stringify(approvals).includes("$91.37")).toBe(false);
  });
});

// ── Migration: staging an Instant Shine file again ──────────────────────────────────────────────────

describe("Staging an Instant Shine export after an interruption (P3-068)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(`${TODAY}T15:00:00Z`));
  });
  afterEach(() => vi.useRealTimers());

  // P3-068. Before the repair: stageFile answers already: true for the half-staged file, so the panel sends no rows and
  // finishFile refuses with "Only 400 of 450 rows arrived. Stage the file again." every time (convex/migrationSources.ts).
  it("stages the rest of a file whose staging stopped part way, and adds no row twice", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-shine", "Shine Cleaning");
    await as.mutation(api.migration.open, { companyId });
    const customers = adaptInstantShine(FIXTURE, { today: TODAY }).files.find((file) => file.kind === "customers")!;
    // An export with 450 customers: two chunks.
    const big: StagedFile = {
      ...customers,
      rows: Array.from({ length: 450 }, (_, i) => {
        const row = customers.rows[i % customers.rows.length];
        return { ...row, cells: row.cells.map((cell, c) => (customers.header[c] === "externalId" ? `testinstance/customers/bulk-${i}` : customers.header[c] === "firstName" ? `Client${i}` : cell)) };
      }),
    };
    // The first chunk arrives, then the tab is closed.
    const first = await panelStage(as, companyId, big, 1);
    expect(first.interrupted).toBe(true);
    // The Owner opens the panel again and stages the same export.
    const again = await panelStage(as, companyId, big);
    expect(again.fileId).toBe(first.fileId);
    const file = await t.run(async (ctx) => {
      const row = (await ctx.db.get(first.fileId))!;
      const rows = await ctx.db.query("migrationRows").withIndex("by_file", (q) => q.eq("fileId", first.fileId)).collect();
      return { status: row.status, rows: rows.length, distinct: new Set(rows.map((r) => r.index)).size };
    });
    expect(file).toEqual({ status: "ready", rows: 450, distinct: 450 });
    // Staging it a third time, now it is whole, adds nothing.
    const third = await panelStage(as, companyId, big);
    expect(third.fileId).toBe(first.fileId);
    expect(await t.run(async (ctx) => (await ctx.db.query("migrationRows").withIndex("by_file", (q) => q.eq("fileId", first.fileId)).collect()).length)).toBe(450);
  });
});

// ── Migration: the undo preview for busy imported records ───────────────────────────────────────────

/**
 * Pilot Cleaning's Instant Shine export, imported through the real migration, with `extra` more upcoming visits at Ana's
 * 110 Elm St, one a day, Dee on each.
 */
async function busyImport(extra: number) {
  const t = start();
  const { as, companyId } = await company(t, "owner-undo", "Undo Cleaning");
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  for (const { spec } of serviceDrafts(blankSpec)) {
    const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec: { ...spec, included: [{ id: "kitchen", label: "Clean the kitchen", section: "Kitchen", requiresPhoto: false }] }, origin: "import" });
    const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Imported.", customerNotice: { required: false, note: "" }, contractReview: { required: false, note: "" } });
    const change = await as.query(api.services.change, { companyId, changeId });
    await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  }
  await as.mutation(api.migration.open, { companyId });
  const adapted = adaptInstantShine(FIXTURE, { today: TODAY });
  const files = adapted.files.map((file) => {
    if (file.kind !== "bookings") return file;
    const [booking] = file.rows;
    const column = (key: string) => file.header.indexOf(key);
    const dee = booking.cells[column("crew")].split(";")[0];
    const more = Array.from({ length: extra }, (_, i) => {
      const cells = [...booking.cells];
      cells[column("externalId")] = `testinstance/bookings/dee-${i}`;
      cells[column("date")] = new Date(Date.parse("2026-12-11T00:00:00Z") + i * DAY).toISOString().slice(0, 10);
      cells[column("crew")] = dee;
      return { ...booking, cells };
    });
    return { ...file, rows: [...file.rows, ...more] };
  });
  for (const file of files) await panelStage(as, companyId, file);
  await vi.runAllTimersAsync();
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
  const undoAll = async () => {
    await as.mutation(api.migration.undo, { companyId, confirm: true, kinds: ["customers"] });
    await settle();
  };
  return { t, as, companyId, undoAll };
}

describe("Undo preview for records on many imported visits (P4-090, P4-091)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(`${TODAY}T15:00:00Z`));
  });
  afterEach(() => vi.useRealTimers());

  // P4-090. Before the repair: the cleaner's check reads their first 100 assignments, so with 120 imported visits the one that
  // stays (cancelled since the import) is unread: the preview says Dee is removed, and the undo keeps her
  // (convex/lib/migration/undo.ts).
  it("says a cleaner stays when an imported visit past their 100th stays, as the undo then does", async () => {
    const { t, as, companyId, undoAll } = await busyImport(120);
    // Dee's last imported visit was cancelled since: it stays, and so does she.
    const dee = await t.run(async (ctx) => {
      const cleaner = (await ctx.db.query("cleaners").collect()).find((row) => row.companyId === companyId && row.name === "Dee Lane")!;
      const work = await ctx.db.query("assignments").withIndex("by_company_cleaner_status", (q) => q.eq("companyId", companyId).eq("cleanerId", cleaner._id)).collect();
      await ctx.db.patch(work[work.length - 1].jobId, { status: "cancelled" });
      return { id: cleaner._id, visits: work.length };
    });
    expect(dee.visits).toBeGreaterThan(100);

    const preview = (await as.query(api.migration.undoPreview, { companyId }))!;
    expect(preview.kinds.cleaners?.kept.find((row) => row.id === dee.id)?.reason).toBe("They're on an imported visit that stays.");
    await undoAll();
    expect(await t.run(async (ctx) => (await ctx.db.get(dee.id)) !== null)).toBe(true);
  }, 30_000);

  // P4-091. Before the repair: a property's check reads its first 100 visits and a customer's their first 200, so with 210
  // imported visits at 110 Elm St the latest (cancelled since the import) is unread: the preview says the property and Ana
  // are removed, and the undo keeps both (convex/lib/migration/undo.ts).
  it("says a property and its customer stay when an imported visit past their 100th or 200th stays, as the undo then does", async () => {
    const { t, as, companyId, undoAll } = await busyImport(210);
    const place = await t.run(async (ctx) => {
      const property = (await ctx.db.query("properties").collect()).find((row) => row.companyId === companyId && row.address.line1 === "110 Elm St")!;
      const visits = await ctx.db.query("jobs").withIndex("by_company_property_start", (q) => q.eq("companyId", companyId).eq("propertyId", property._id)).collect();
      await ctx.db.patch(visits[visits.length - 1]._id, { status: "cancelled" });
      return { propertyId: property._id, customerId: property.customerId, visits: visits.length };
    });
    expect(place.visits).toBeGreaterThan(200);

    const preview = (await as.query(api.migration.undoPreview, { companyId }))!;
    expect({
      property: preview.kinds.properties?.kept.find((row) => row.id === place.propertyId)?.reason,
      customer: preview.kinds.customers?.kept.find((row) => row.id === place.customerId)?.reason,
    }).toEqual({ property: "Some of its imported visits can't be undone.", customer: "Some of its imported visits can't be undone." });
    await undoAll();
    expect(await t.run(async (ctx) => ({ property: (await ctx.db.get(place.propertyId)) !== null, customer: (await ctx.db.get(place.customerId)) !== null }))).toEqual({ property: true, customer: true });
  }, 30_000);
});
