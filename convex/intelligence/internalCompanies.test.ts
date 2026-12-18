/**
 * @vitest-environment edge-runtime
 *
 * Internal test companies (internal.ts, the Owner's decision of December 13, 2026): a company a staff admin marked
 * internal runs its unpriced agent work in production as test work, uncharged, and raises no unmetered-work alert.
 * Nothing else changes: unreleased agents stay unreleased, and any other company is still blocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { releaseAgentForTests, resetAgentReleasesForTests } from "../lib/billing/catalog";
import { detectorFor } from "../lib/operations/detectors";
import { openRunCharge } from "./charging";
import { mayRun } from "./router";

const RUN = "k57run0000000000000000000000000" as Id<"agentRuns">;
const LIVE = "https://stoic-gazelle-731.convex.cloud";
const ADMIN = { subject: "user_admin", email: "admin@selestial.example", emailVerified: true, name: "Ada Admin", fva: [1, 1] };
const SUPPORT = { subject: "user_support", email: "support@selestial.example", emailVerified: true, name: "Sam Support", fva: [1, 1] };

async function addStaff(t: T, who: typeof ADMIN, role: "admin" | "support") {
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: NOW, addedBy: "console" }));
  return t.withIdentity(who);
}

async function world() {
  vi.stubEnv("CONVEX_CLOUD_URL", LIVE);
  // A rate card with no agent_run price: production blocks this work for customers.
  vi.stubEnv("BILLING_RATE_CARD", "2026-11");
  const t = start();
  const ours = await company(t, "owner-a", "Selestial Test Co");
  const customer = await company(t, "owner-b", "Beta Cleaning");
  for (const { companyId } of [ours, customer]) {
    billing.seed(companyId, { plan: "operate" });
    await t.action(internal.billing.syncCompany, { companyId });
  }
  const admin = await addStaff(t, ADMIN, "admin");
  return { t, ours: ours.companyId, customer: customer.companyId, admin };
}

describe("internal test companies", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("runs a marked company's unpriced production work as test work, and still blocks every other company", async () => {
    const { t, ours, customer, admin } = await world();
    expect(await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId: ours, agent: "dispatch" }))).toMatchObject({ ok: false, funding: "blocked" });

    await admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "Selestial's own demo company" });
    const charge = await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId: ours, agent: "dispatch" }));
    expect(charge).toMatchObject({ ok: true, funding: "test", executionId: null, credits: 0 });
    expect(charge.ok && charge.funding === "test" ? charge.why : "").toMatch(/^Internal test company/);
    expect(await t.run((ctx) => mayRun(ctx, ours, "dispatch"))).toMatchObject({ ok: true, checked: "unchecked", why: expect.stringMatching(/^Internal test company/) });

    // A customer on the same deployment is still blocked, at the charge and before every model call.
    expect(await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId: customer, agent: "dispatch" }))).toMatchObject({ ok: false, funding: "blocked", block: "not_approved" });
    expect((await t.run((ctx) => mayRun(ctx, customer, "dispatch"))).ok).toBe(false);

    // Taking the mark off blocks it again.
    await admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: false, note: "Demo finished" });
    expect(await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId: ours, agent: "dispatch" }))).toMatchObject({ ok: false, funding: "blocked" });
    const status = await admin.query(api.intelligence.api.internalStatus, { companyId: ours });
    expect(status).toMatchObject({ internal: false });
    expect(status.history.map((row) => [row.internal, row.by, row.note])).toEqual([
      [false, "Ada Admin", "Demo finished"],
      [true, "Ada Admin", "Selestial's own demo company"],
    ]);
  });

  it("never runs an unreleased agent for an internal company: a release flag isn't funding", async () => {
    const { t, ours, admin } = await world();
    await admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "Internal tests" });
    // Prospector held back as if it were built but not released.
    releaseAgentForTests("prospector", false);
    try {
      expect(await t.run((ctx) => openRunCharge(ctx, { runId: RUN, companyId: ours, agent: "prospector" }))).toMatchObject({ ok: false, funding: "blocked" });
      expect((await t.run((ctx) => mayRun(ctx, ours, "prospector"))).ok).toBe(false);
    } finally {
      resetAgentReleasesForTests();
    }
  });

  it("raises no unmetered-work alert for an internal company's test runs, and still does for a customer's", async () => {
    const { t, ours, customer, admin } = await world();
    await admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "Internal tests" });
    const seed = (companyId: Id<"companies">) =>
      t.run((ctx) =>
        ctx.db.insert("agentRuns", {
          companyId,
          agent: "dispatch",
          trigger: { kind: "event", name: "job.created" },
          entityKey: "jobs:1",
          dedupKey: `d:${companyId}`,
          goal: "Cover the visit",
          status: "done",
          transcript: "[]",
          steps: 2,
          turns: 2,
          inputTokens: 0,
          outputTokens: 0,
          costMicros: 1200,
          limits: { maxSteps: 8, maxCostMicros: 150_000, timeoutMs: 300_000 },
          createdAt: NOW - 60_000,
          startedAt: NOW - 60_000,
          heartbeatAt: NOW - 30_000,
          chargeOpenedAt: NOW - 60_000,
        }),
      );
    const ourRun = await seed(ours);
    const theirRun = await seed(customer);
    const detector = detectorFor("ai_billing");
    const evaluated = await t.run(async (ctx) => {
      const plain = (row: Awaited<ReturnType<typeof detector.evaluate>>) => (row ? { kind: row.kind, companyId: row.companyId } : null);
      return { ours: plain(await detector.evaluate(ctx, { table: "agentRuns", id: ourRun }, NOW)), theirs: plain(await detector.evaluate(ctx, { table: "agentRuns", id: theirRun }, NOW)) };
    });
    expect(evaluated.ours).toBeNull();
    expect(evaluated.theirs).toMatchObject({ kind: "agent_run_unmetered", companyId: customer });
    // The test work is reported on the company's staff panel instead.
    expect((await admin.query(api.intelligence.api.internalStatus, { companyId: ours })).testWork).toMatchObject({ runs: 1, costMicros: 1200 });
  });

  it("is a staff admin's decision, with a note; support staff see it but can't change it", async () => {
    const { t, ours, admin } = await world();
    const support = await addStaff(t, SUPPORT, "support");
    expect(await refusal(admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "  " }))).toContain("Say why");
    expect(await refusal(support.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "Mine" }))).toBeTruthy();
    expect(await support.query(api.intelligence.api.internalStatus, { companyId: ours })).toMatchObject({ internal: false, testWork: { costMicros: null } });
    await admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "Internal tests" });
    expect(await refusal(admin.mutation(api.intelligence.api.setInternal, { companyId: ours, internal: true, note: "Again" }))).toContain("already marked internal");
  });
});
