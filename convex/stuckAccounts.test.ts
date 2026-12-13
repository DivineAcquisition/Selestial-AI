/**
 * @vitest-environment edge-runtime
 *
 * The staff list of accounts that stopped moving (setupProgress.stuck): in signup, billing, setup or the first
 * action, with no progress for a day. One row per company, never a company being deleted, staff only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const STAFF = { subject: "user_staff", email: "ops@selestial.example", emailVerified: true, name: "Ops", fva: [1, 1] };
const DAY = 86_400_000;

async function milestones(t: T, companyId: Id<"companies">, patch: Record<string, number>) {
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("companySetups").collect()).find((setup) => setup.companyId === companyId)!;
    await ctx.db.patch(row._id, { milestones: { ...row.milestones, ...patch } });
  });
}

describe("stuck accounts", () => {
  let t: T;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.stubEnv("STAFF_BOOTSTRAP_EMAIL", STAFF.email);
    t = start();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("lists accounts with no progress for a day, at the step they're waiting on, longest-waiting first", async () => {
    const setupStalled = await company(t, "owner-a", "Alpha");
    const working = await company(t, "owner-b", "Beta");
    const firstAction = await company(t, "owner-c", "Gamma");
    const unpaid = await company(t, "owner-d", "Delta");
    const closing = await company(t, "owner-e", "Epsilon");
    const noSetup = await company(t, "owner-f", "Zeta");
    await milestones(t, working.companyId, { contextConfirmedAt: NOW + DAY, firstUsableAt: NOW + DAY, firstReviewedAt: NOW + DAY, firstActionAt: NOW + DAY });
    await milestones(t, firstAction.companyId, { contextConfirmedAt: NOW + 1000, firstUsableAt: NOW + 2000, firstReviewedAt: NOW + 3000 });
    await t.run(async (ctx) => {
      await ctx.db.insert("billingDunning", { companyId: unpaid.companyId, env: "sandbox", invoiceId: "in_1", attempts: 2, amountCents: 29_900, currency: "usd", hostedUrl: null, firstFailedAt: NOW, lastFailedAt: NOW, nextAttemptAt: null, lockedAt: NOW + DAY, events: [], updatedAt: NOW });
      await ctx.db.patch(closing.companyId, { closingAt: NOW + 1 });
      for (const row of await ctx.db.query("companySetups").collect()) if (row.companyId === noSetup.companyId) await ctx.db.delete(row._id);
    });

    // Within the first day nothing is stuck except the unpaid renewal.
    vi.setSystemTime(NOW + 2 * 3_600_000);
    expect((await t.withIdentity(STAFF).query(api.setupProgress.stuck, {})).rows.map((row) => row.name)).toEqual(["Delta"]);

    vi.setSystemTime(NOW + 2 * DAY);
    const { rows, total } = await t.withIdentity(STAFF).query(api.setupProgress.stuck, {});
    expect(total).toBe(4);
    const byName = Object.fromEntries(rows.map((row) => [row.name, row]));
    expect(byName.Alpha).toMatchObject({ stage: "setup", waiting: "Essential context confirmed", lastStep: "Setup started", billing: null });
    expect(byName.Gamma).toMatchObject({ stage: "first_action", waiting: "First authorized operational action", lastStep: "First decision on agent work" });
    expect(byName.Delta).toMatchObject({ stage: "billing", waiting: "Renewal unpaid; account locked" });
    expect(byName.Zeta).toMatchObject({ stage: "signup", waiting: "Setup never started", lastStep: null });
    expect(byName.Beta).toBeUndefined();
    expect(byName.Epsilon).toBeUndefined();
    expect(rows[rows.length - 1].name).toBe("Gamma");
    void setupStalled;
  });

  it("is for Selestial staff only", async () => {
    const a = await company(t, "owner-a", "Alpha");
    expect(await refusal(a.as.query(api.setupProgress.stuck, {}))).toBeTruthy();
  });
});
