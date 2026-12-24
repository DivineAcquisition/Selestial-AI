/**
 * @vitest-environment edge-runtime
 *
 * Team setups (convex/teamSetup.ts) under the company's data rights: what the Owner's export holds, what a company
 * deletion does with them, and that the staff email about one never goes once the company is closing. Two companies
 * each have a setup; everything done to A leaves B's alone, including when the export or the deletion is retried.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush } from "../tests/dispatchHarness";
import { company, staffWith, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { HOLIDAY_OFFER } from "./lib/billing/catalog";
import { mockEmailOutbox } from "./lib/email/provider";
import { DELETION_PLAN } from "./lib/trust/companyDeletion";
import { EXPORT_TABLES } from "./lib/trust/exportTables";
import { openTeamSetup } from "./teamSetup";

const DESTROYER = { subject: "user_destroyer", email: "destroyer@selestial.example", name: "Dee Stroyer", emailVerified: true, fva: [1, 1] };
const OPS = { subject: "staff-ops", email: "ops@selestial.example", name: "Ops" };
const STAFF_NOTE = "Owner called, prefers Tuesdays — internal only";

let undo = () => {};
beforeEach(() => {
  undo = dispatchTestEnv();
  process.env.EMAIL_PROVIDER = "mock";
  mockEmailOutbox.length = 0;
});
afterEach(() => {
  undo();
  delete process.env.EMAIL_PROVIDER;
});

/** A company with a holiday purchase and its team setup, finished by staff with a note, plus one still waiting to be told. */
async function withSetup(t: T, subject: string, name: string, state: "done" | "waiting") {
  const c = await company(t, subject, name);
  const ids = await t.run(async (ctx) => {
    const owner = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", c.companyId)).first())!;
    const staffId = (await ctx.db.query("staff").first())!._id;
    const intentId = await ctx.db.insert("billingIntents", { companyId: c.companyId, env: "sandbox", kind: "plan_change", planId: "operate", memberId: owner._id, stage: "done", trialDays: 7, promo: HOLIDAY_OFFER.id, createdAt: 1, updatedAt: 1 });
    const setupId = await ctx.db.insert("teamSetups", {
      companyId: c.companyId,
      env: "sandbox",
      promo: HOLIDAY_OFFER.id,
      intentId,
      state,
      requestedAt: 1_000,
      staffToldAt: state === "done" ? 2_000 : 0,
      ...(state === "done" ? { doneAt: 3_000, doneBy: staffId, note: STAFF_NOTE } : {}),
      updatedAt: 3_000,
    });
    return { intentId, setupId, staffId, ownerId: owner._id };
  });
  return { ...c, ...ids };
}

async function exportFile(t: T, exportId: Id<"dataExports">) {
  return t.run(async (ctx) => {
    const row = await ctx.db.get(exportId);
    const blob = row?.storageId ? await ctx.storage.get(row.storageId) : null;
    return blob ? (JSON.parse(await blob.text()) as { tables: Record<string, Record<string, unknown>[]> }) : null;
  });
}

describe("team setups and the company's data rights", () => {
  it("are classified for both the export and a deletion", () => {
    const exported = EXPORT_TABLES.find((row) => row.table === "teamSetups");
    expect(exported?.omit).toEqual(expect.arrayContaining(["note", "doneBy", "intentId", "staffToldAt"]));
    expect(DELETION_PLAN.find((row) => row.table === "teamSetups")).toMatchObject({ treatment: "retain", personal: ["note"] });
  });

  it("export the setup's status and dates, never the staff note, staff id or internal references, and only this company's", async () => {
    const t = start();
    await staffWith(t, OPS, []);
    const a = await withSetup(t, "owner-a", "Alpha Cleaning", "done");
    const b = await withSetup(t, "owner-b", "Beta Cleaning", "done");
    // Asked twice (a retry): each file holds A's one row and nothing of B's.
    for (let i = 0; i < 2; i += 1) {
      const { exportId } = await a.as.mutation(api.dataRights.requestExport, { companyId: a.companyId });
      await flush(t);
      const file = (await exportFile(t, exportId))!;
      expect(file.tables.teamSetups).toHaveLength(1);
      const [row] = file.tables.teamSetups;
      expect(row).toMatchObject({ companyId: a.companyId, promo: HOLIDAY_OFFER.id, state: "done", requestedAt: 1_000, doneAt: 3_000 });
      for (const field of ["note", "doneBy", "intentId", "staffToldAt"]) expect(row, field).not.toHaveProperty(field);
      const words = JSON.stringify(file);
      expect(words).not.toContain(STAFF_NOTE);
      expect(words).not.toContain(a.staffId);
      expect(words).not.toContain(b.setupId);
      expect(words).not.toContain(b.companyId);
    }
    // B's row is untouched.
    expect(await t.run((ctx) => ctx.db.get(b.setupId))).toMatchObject({ note: STAFF_NOTE, state: "done" });
  });

  it("never email staff once the company is closing, and never open one for it", async () => {
    const t = start();
    await staffWith(t, OPS, []);
    const a = await withSetup(t, "owner-a", "Alpha Cleaning", "waiting");
    const b = await withSetup(t, "owner-b", "Beta Cleaning", "waiting");
    await t.run((ctx) => ctx.db.patch(a.companyId, { closingAt: Date.now() }));
    // The email for each was scheduled before A started closing; A's is not sent, nor tried again. B's goes.
    await t.action(internal.teamSetup.tellStaff, { setupId: a.setupId, attempt: 0 });
    await t.action(internal.teamSetup.tellStaff, { setupId: b.setupId, attempt: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(mockEmailOutbox.filter((mail) => /Alpha/.test(mail.subject))).toHaveLength(0);
    expect(mockEmailOutbox.filter((mail) => /Beta/.test(mail.subject))).toHaveLength(1);
    // A billing sync while A is closing opens nothing new.
    await t.run(async (ctx) => {
      await ctx.db.delete(a.setupId);
      expect(await openTeamSetup(ctx, { companyId: a.companyId, env: "sandbox", trialRunning: true, now: Date.now() })).toBe(false);
    });
    expect(await t.run((ctx) => ctx.db.query("teamSetups").collect())).toHaveLength(1);
    // Staff Operations no longer lists a closing company's setup as waiting.
    await t.run((ctx) => ctx.db.insert("teamSetups", { companyId: a.companyId, env: "sandbox", promo: HOLIDAY_OFFER.id, state: "waiting", requestedAt: 5, staffToldAt: 0, updatedAt: 5 }));
    const listed = await t.withIdentity({ ...OPS, emailVerified: true, fva: [1, 1] }).query(api.teamSetup.list, {});
    expect(listed.rows.map((row) => row.companyId)).toEqual([b.companyId]);
  });

  it("are kept without the staff note when the company is deleted, its pending email is never sent, and the other company's setup is untouched, across an interrupted run", { timeout: 20_000 }, async () => {
    const t = start();
    await staffWith(t, OPS, []);
    const a = await withSetup(t, "owner-a", "Alpha Cleaning", "waiting");
    const b = await withSetup(t, "owner-b", "Beta Cleaning", "done");
    await t.run((ctx) => ctx.db.patch(a.setupId, { note: STAFF_NOTE }));
    // A's staff email is still to go (a retry five minutes out) when the deletion starts.
    await t.run((ctx) => ctx.scheduler.runAfter(5 * 60_000, internal.teamSetup.tellStaff, { setupId: a.setupId, attempt: 1 }));
    const { reference } = await a.as.mutation(api.dataRights.requestCompanyDeletion, { companyId: a.companyId });
    const requestId = await t.run(async (ctx) => (await ctx.db.query("trustRequests").withIndex("by_reference", (q) => q.eq("reference", reference)).unique())!._id);
    await staffWith(t, DESTROYER, ["records.destroy"]);
    const { deletionId } = await t.withIdentity(DESTROYER).mutation(api.companyDeletion.start, { requestId, confirmName: "Alpha Cleaning" });
    await t.run((ctx) => ctx.db.patch(deletionId, { batchSize: 5 }));
    // A run takes the lease, does part of the work and dies; the next one resumes once the lease lapses.
    expect(await t.mutation(internal.companyDeletion.claim, { deletionId, token: "crashed" })).toBe(true);
    for (let i = 0; i < 20; i += 1) await t.mutation(internal.companyDeletion.batch, { deletionId, token: "crashed" });
    vi.advanceTimersByTime(10 * 60_000);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const done = (await t.run((ctx) => ctx.db.get(deletionId)))!;
    expect(done.status).toBe("completed");
    expect(done.tables.find((row) => row.table === "teamSetups")).toMatchObject({ done: true });
    // Kept as Selestial's record of the promise made with the purchase, with the staff note removed.
    const kept = (await t.run((ctx) => ctx.db.get(a.setupId)))!;
    expect(kept).toMatchObject({ companyId: a.companyId, state: "waiting" });
    expect(kept.note).not.toBe(STAFF_NOTE);
    expect(mockEmailOutbox.filter((mail) => /Alpha/.test(mail.subject))).toHaveLength(0);
    // B's setup, its note and its staff reference are as they were.
    expect(await t.run((ctx) => ctx.db.get(b.setupId))).toMatchObject({ companyId: b.companyId, state: "done", note: STAFF_NOTE, doneBy: b.staffId });
  });
});
