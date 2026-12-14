import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { company, refusal, start, type T } from "../tests/harness";

const admin = { subject: "user_rel_admin", email: "rel@selestial.example", emailVerified: true, name: "Rel Admin", fva: [1, 1] };
const HOUR = 3_600_000;

type Metrics = Awaited<ReturnType<typeof read>>;
async function read(t: T) {
  return t.withIdentity(admin).query(api.reliabilityOverview.overview, {});
}
const metric = (data: Metrics, key: string) => data.metrics.find((row) => row.key === key)!;

async function message(t: T, companyId: Id<"companies">, key: string, status: "delivered" | "failed", attemptedAt: number) {
  return t.run((ctx) => ctx.db.insert("messages", { companyId, purpose: "reminder", body: "See you tomorrow", dedupeKey: key, status, attempts: 1, provider: "telnyx", queuedAt: attemptedAt, attemptedAt }));
}

describe("Staff › Operations reliability figures (section 28)", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = admin.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  test("members get Not found.; with nothing recorded, nothing is shown as healthy", async () => {
    const t = start();
    const { as } = await company(t, "owner_a", "Alpha");
    expect(await refusal(as.query(api.reliabilityOverview.overview, {}))).toBe("Not found.");

    const data = await read(t);
    // Not recorded here at all: said so, with where it is measured.
    expect(metric(data, "availability")).toMatchObject({ status: "unavailable" });
    expect(metric(data, "availability").detail).toContain("uptime");
    expect(metric(data, "sessions")).toMatchObject({ status: "unavailable" });
    // Too little behind it: collecting, never a 100%.
    expect(metric(data, "operations")).toMatchObject({ status: "collecting" });
    expect(metric(data, "agents")).toMatchObject({ status: "collecting" });
    expect(metric(data, "integrations")).toMatchObject({ status: "collecting" });
    expect(metric(data, "companies")).toMatchObject({ status: "measured", value: 1 });
    // Every figure has somewhere to go next, except the ones only measured elsewhere.
    for (const row of data.metrics) expect(row.href === null || row.href.startsWith("/staff/")).toBe(true);
    expect(data.trend).toHaveLength(24);
    expect(data.deployment.selfCheck.ok).toBe(false);
  });

  test("counts sends, open incidents, unconfirmed money and provider checks from their records", async () => {
    const t = start();
    const { companyId } = await company(t, "owner_a", "Alpha");
    const now = Date.now();
    await message(t, companyId, "a", "delivered", now - HOUR);
    await message(t, companyId, "b", "delivered", now - 2 * HOUR);
    await message(t, companyId, "c", "failed", now - 30 * 60_000);
    // A day and a half ago: outside the window.
    await message(t, companyId, "d", "failed", now - 36 * HOUR);
    await t.run(async (ctx) => {
      await ctx.db.insert("billingRequests", { companyId, env: "sandbox", kind: "pay_invoice", target: "in_1", status: "unconfirmed", checks: 2, createdAt: now - HOUR, updatedAt: now - HOUR });
      await ctx.db.insert("incidents", { key: "mailbox:x", check: "mailboxes", kind: "mailbox_reconnect", area: "connections", companyId, severity: "medium", state: "waiting_owner", title: "Inbox disconnected", impact: "Recruiter cannot read applications.", nextAction: "Reconnect.", occurrences: 1, recoveryAttempts: 0, related: [], firstSeenAt: now - HOUR, lastSeenAt: now, lastCheckedAt: now, openedAt: now - HOUR, resolvedAt: 0, updatedAt: now });
      await ctx.db.insert("opsSignals", { kind: "provider_probe", source: "telnyx", detail: "ok", at: now - HOUR, outcome: "ok" });
      await ctx.db.insert("opsSignals", { kind: "provider_probe", source: "resend", detail: "refused", at: now - HOUR, outcome: "refused" });
      await ctx.db.insert("opsSignals", { kind: "client_failure", source: "app:server:/jobs", detail: "server", at: now - 10 * 60_000 });
    });

    const data = await read(t);
    expect(metric(data, "communications")).toMatchObject({ status: "measured", value: 1 });
    expect(metric(data, "communications").detail).toContain("2 sent or delivered");
    expect(metric(data, "affected")).toMatchObject({ value: 1, tone: "warning" });
    expect(metric(data, "money")).toMatchObject({ value: 1, tone: "warning" });
    expect(metric(data, "integrations")).toMatchObject({ status: "measured", value: 1, tone: "bad" });
    expect(data.providers.map((row) => [row.provider, row.outcome])).toEqual([["resend", "refused"], ["telnyx", "ok"]]);
    // One failed send and one screen failure against two delivered.
    expect(metric(data, "failed")).toMatchObject({ value: 2 });
    expect(metric(data, "operations")).toMatchObject({ status: "measured", value: 50 });
    expect(data.bySeverity.medium).toBe(1);
    const lastHours = data.trend.slice(-2);
    expect(lastHours.reduce((sum, row) => sum + row.sends + row.screens, 0)).toBe(2);
  });
});
