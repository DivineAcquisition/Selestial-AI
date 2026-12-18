/**
 * @vitest-environment edge-runtime
 *
 * The staff check on a company's AI cost (lib/operations/detectors.ts, usage_cost): at 85% of the month's margin
 * budget staff see it in Operations; past the budget they are alerted. The company is never told and nothing is
 * limited. Staff close it once reviewed; it opens again only when the cost crosses a higher threshold, and the next
 * month closes it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, start, type T } from "../tests/harness";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { REGISTRY } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";
import { resolveIncident } from "./lib/operations/incidents";

const NOW = Date.UTC(2026, 11, 14, 15, 0);
const sonnet = { provider: "anthropic" as const, model: REGISTRY.chat.primary.model, rates: REGISTRY.chat.primary.rates };

const open = (t: T) => t.run(async (ctx) => (await ctx.db.query("incidents").collect()).filter((row) => row.check === "usage_cost" && !row.resolvedAt));
const run = (t: T) => t.mutation(internal.operations.runCheck, { check: "usage_cost" });
/** Sonnet input at $2 per million tokens: `dollars` of known cost in one call. */
const spend = (t: T, companyId: Id<"companies">, dollars: number) =>
  t.run((ctx) => recordUsage(ctx, { companyId, feature: "chat", capability: "chat", model: sonnet, units: { inputTokens: dollars * 500_000, outputTokens: 0 }, outcome: "ok" }));

const original = process.env.COST_GOVERNOR;

describe("staff check on a company's AI cost", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.COST_GOVERNOR = "observe";
  });
  afterEach(() => {
    vi.useRealTimers();
    if (original === undefined) delete process.env.COST_GOVERNOR;
    else process.env.COST_GOVERNOR = original;
  });

  async function operate(t: T, subject: string) {
    const { companyId } = await company(t, subject, "Cost Cleaning");
    await t.run((ctx) => ctx.db.patch(companyId as Id<"companies">, { plan: "operate" }));
    return companyId as Id<"companies">;
  }

  it("tells staff, never the company, and grows more serious past the budget", { timeout: 30_000 }, async () => {
    const t = start();
    const companyId = await operate(t, "user_usage_a");
    // Operate's budget at 75% after fees (Scenario B, $349): $76.83. $50 is 65%: below the staff check.
    await spend(t, companyId, 50);
    await run(t);
    expect(await open(t)).toHaveLength(0);

    // $70 is 91%: staff see it in Operations (medium), and are not alerted at the default level (high).
    await spend(t, companyId, 20);
    await run(t);
    const [watch] = await open(t);
    expect(watch).toMatchObject({ kind: "usage_cost_high", area: "billing", companyId, severity: "medium", state: "needs_staff" });
    expect(watch.title).toContain("91.1%");
    expect(watch.impact).toContain("$70.00");
    expect(watch.impact).toContain("$76.83");
    expect(await t.run((ctx) => ctx.db.query("staffAlerts").collect())).toHaveLength(0);

    // $80 is past the budget: high, and staff are alerted.
    await spend(t, companyId, 10);
    await run(t);
    const [past] = await open(t);
    expect(past._id).toBe(watch._id);
    expect(past.severity).toBe("high");
    expect(past.title).toContain("past this month's budget");
    expect(await t.run((ctx) => ctx.db.query("staffAlerts").collect())).toHaveLength(1);

    // The company hears nothing: no notice to any member.
    const notices = await t.run((ctx) => ctx.db.query("memberNotices").collect());
    expect(notices.filter((notice) => notice.companyId === companyId)).toHaveLength(0);
  });

  it("stays closed after staff review until a higher threshold, and the next month starts clean", { timeout: 30_000 }, async () => {
    const t = start();
    const companyId = await operate(t, "user_usage_b");
    await spend(t, companyId, 70);
    await run(t);
    const [incident] = await open(t);
    const staffId = await t.run((ctx) => ctx.db.insert("staff", { userId: "user_staff_usage", email: "ops@example.com", name: "Ops", role: "admin", status: "active", addedAt: NOW, addedBy: "console" }));
    await t.run((ctx) => resolveIncident(ctx, incident, { by: staffId, resolution: "Reviewed.", evidence: "Expected seasonal use." }, Date.now()));

    vi.setSystemTime(NOW + 2 * 60 * 60_000);
    await run(t);
    expect(await open(t)).toHaveLength(0);

    // Crossing 95% ($74 is 96%) is a new threshold: it opens again.
    await spend(t, companyId, 4);
    await run(t);
    expect(await open(t)).toHaveLength(1);

    // A new month: the governor starts a new row and the check closes the old one.
    vi.setSystemTime(Date.UTC(2027, 0, 1, 1, 0));
    await run(t);
    expect(await open(t)).toHaveLength(0);
  });

  it("finds nothing while the governor is off", { timeout: 30_000 }, async () => {
    process.env.COST_GOVERNOR = "off";
    const t = start();
    const companyId = await operate(t, "user_usage_c");
    await spend(t, companyId, 90);
    await run(t);
    expect(await open(t)).toHaveLength(0);
  });
});
