/**
 * @vitest-environment edge-runtime
 *
 * Sweeps that run for every company reach every company, however many there are (platform review P5-001,
 * P5-002, P5-003). Retention's reconcile, Quality's upkeep and the cleaners' follow-ups used to stop at the first 500
 * companies; the Business Profile sweep at the first 2,000 resource rows across all companies. Past the cap, work
 * was silently skipped.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, legacyCompany, NOW, placeholderCompanies, runSteps, start } from "../tests/harness";
import { api, internal } from "./_generated/api";

describe("company-wide sweeps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("queues Retention's reconcile for every company, past the first 500, once per window", async () => {
    const t = start();
    await t.run(async (ctx) => {
      for (let i = 0; i < 520; i += 1) await ctx.db.insert("companies", { name: `Company ${i}`, timezone: "America/Chicago", pausedAgents: i === 7 ? ["retention"] : [], createdBy: `user-${i}`, createdAt: 0 } as never);
    });
    await t.mutation(internal.retentionWork.sweep, {});
    // Only the sweep's own later pages: the reconcile runs themselves are not carried out here.
    for (let i = 0; i < 5; i += 1) {
      const pending = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "retentionWork:sweep" && row.state.kind === "pending"));
      if (!pending.length) break;
      for (const job of pending) await t.mutation(internal.retentionWork.sweep, job.args[0] as never);
      await t.run(async (ctx) => {
        for (const job of pending) await ctx.scheduler.cancel(job._id);
      });
    }
    const runs = await t.run(async (ctx) => (await ctx.db.query("retentionRuns").collect()).filter((row) => row.kind === "reconcile"));
    // 519: everyone but the company that paused Retention, each once.
    expect(new Set(runs.map((row) => row.companyId)).size).toBe(519);
    expect(runs).toHaveLength(519);
  });

  it("queues Quality's upkeep for every company, past the first 500", async () => {
    const t = start();
    await placeholderCompanies(t, 505);
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    await t.mutation(internal.qualityWork.sweep, {});
    await runSteps(t, { "qualityWork:sweep": internal.qualityWork.sweep });
    const runs = await t.run(async (ctx) => (await ctx.db.query("qualityRuns").collect()).filter((row) => row.kind === "upkeep"));
    expect(runs.filter((row) => row.companyId === companyId)).toHaveLength(1);
    expect(runs).toHaveLength(506);
  });

  it("opens cleaners' follow-ups for every company, past the first 500", async () => {
    const t = start();
    await placeholderCompanies(t, 505);
    const { as, companyId } = await legacyCompany(t, "owner-a", "Alpha Cleaning");
    const { cleanerId } = await as.mutation(api.workforce.add, { companyId, person: { name: "Rosa Diaz", engagement: "contractor", phone: "+15125550101", email: "rosa@example.com", serviceAreas: ["78701"] } });
    await t.mutation(internal.cleanerFollowUps.sweep, {});
    await runSteps(t, { "cleanerFollowUps:sweep": internal.cleanerFollowUps.sweep });
    expect(await as.query(api.cleanerFollowUps.forCleaner, { companyId, cleanerId })).toMatchObject([{ status: "scheduled" }]);
  });

  it("checks a texting registration however many recently checked ones come before it (P5-009)", async () => {
    vi.setSystemTime(NOW);
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const waiting = await t.run(async (ctx) => {
      const owner = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      const brand = { displayName: "A", companyName: "A", phone: "+15125550100", street: "1 Main", city: "Austin", state: "TX", postalCode: "78701", email: "a@example.com", website: "a.example", vertical: "cleaning" };
      // Two hundred registrations waiting on the carriers, checked an hour ago.
      for (let i = 0; i < 200; i += 1) await ctx.db.insert("textingRequests", { companyId, status: "waiting_on_carriers", phoneNumber: `+1512555${String(1000 + i)}`, brand, consentWording: "Reply STOP to opt out.", requestedBy: owner._id, requestedAt: NOW - 30 * 24 * 3_600_000 + i, lastCheckedAt: NOW - 3_600_000 } as never);
      // One not checked for a day, asked for later.
      return ctx.db.insert("textingRequests", { companyId, status: "waiting_on_carriers", phoneNumber: "+15125559999", brand, consentWording: "Reply STOP to opt out.", requestedBy: owner._id, requestedAt: NOW - 24 * 3_600_000, lastCheckedAt: NOW - 24 * 3_600_000 } as never);
    });
    await t.mutation(internal.texting.reconcile, {});
    await runSteps(t, { "texting:reconcile": internal.texting.reconcile });
    const provisions = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((row) => row.name === "texting:provision"));
    expect(provisions.map((row) => (row.args[0] as { requestId: string }).requestId)).toEqual([waiting]);
  });

  it("reminds about a renewal however many ended or replaced agreements came before it", async () => {
    vi.setSystemTime(NOW);
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const current = await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      const base = { companyId, docType: "commercial_service", category: "customer" as const, access: "company" as const, workflow: "signed" as const, currentVersion: 1, terms: {}, skipped: [], assumptions: [], sources: {}, parties: [], kit: { clauses: [] }, origin: "manual" as const, provenance: "externally_signed" as const, searchText: "service", createdBy: member._id, createdAt: Date.now(), updatedAt: Date.now() };
      // Agreements that ended keep their old dates.
      for (let i = 0; i < 200; i += 1) await ctx.db.insert("agreements", { ...base, title: `Earlier agreement ${i}`, lifecycle: { effectiveOn: "2025-01-01", renewalOn: "2026-01-01", terminatedOn: "2026-01-01" } });
      return ctx.db.insert("agreements", { ...base, title: "Office cleaning agreement", lifecycle: { effectiveOn: "2026-03-20", termMonths: 12, renewalOn: "2027-03-20" }, terms: { autoRenew: true } });
    });
    expect(await t.mutation(internal.agreementRenewals.sweep, {})).toBe(1);
    const tasks = await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).filter((row) => row.key?.startsWith("agreement-renewal:")));
    expect(tasks.map((row) => row.key)).toEqual([`agreement-renewal:${current}:2027-03-20`]);
  });
});
