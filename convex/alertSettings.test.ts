/**
 * Section 33: a staff admin sets which incidents alert staff, who receives them, whether critical ones are texted,
 * and a cooldown for incidents that keep coming back. Critical incidents always alert and are never held.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { afterIncidentChange } from "./lib/operations/notify";
import { company, refusal, start, type T } from "../tests/harness";

const admin = { subject: "user_alert_admin", email: "alerts@selestial.example", emailVerified: true, name: "Alert Admin", fva: [1, 1] };
const support = { subject: "user_alert_support", email: "support@selestial.example", emailVerified: true, name: "Sam Support", fva: [1, 1] };
const MINUTE = 60_000;

async function addAdmin(t: T) {
  return t.run((ctx) => ctx.db.insert("staff", { userId: admin.subject, email: admin.email, name: admin.name, role: "admin", status: "active", addedAt: Date.now(), addedBy: "console" }));
}

async function addSupport(t: T) {
  return t.run((ctx) => ctx.db.insert("staff", { userId: support.subject, email: support.email, name: support.name, role: "support", status: "active", addedAt: Date.now(), addedBy: "console" }));
}

/** Opens an incident needing staff and runs what happens after any incident change. */
async function raise(t: T, severity: "critical" | "high" | "medium", key = "k1"): Promise<Id<"incidents">> {
  return t.run(async (ctx) => {
    const now = Date.now();
    const id = await ctx.db.insert("incidents", { key, check: "google", kind: "google_job_failed", area: "connections", severity, state: "needs_staff", title: `Problem ${key}`, impact: "Work waits.", nextAction: "Look.", occurrences: 1, recoveryAttempts: 0, related: [], firstSeenAt: now, lastSeenAt: now, lastCheckedAt: now, openedAt: now, resolvedAt: 0, updatedAt: now });
    await afterIncidentChange(ctx, null, id, now);
    return id;
  });
}

/** The incident resolved and found again: a new open period, as upsertIncident reopens it. */
async function reopen(t: T, id: Id<"incidents">) {
  await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.patch(id, { notified: undefined, openedAt: now, resolvedAt: 0 });
    await afterIncidentChange(ctx, null, id, now);
  });
}

const alertsFor = (t: T, id: Id<"incidents">) => t.run((ctx) => ctx.db.query("staffAlerts").withIndex("by_incident_at", (q) => q.eq("incidentId", id)).collect());

describe("staff alert settings", () => {
  beforeEach(() => {
    process.env.STAFF_BOOTSTRAP_EMAIL = admin.email;
  });
  afterEach(() => {
    delete process.env.STAFF_BOOTSTRAP_EMAIL;
  });

  test("staff read them, only an admin changes them, each change is a security event; members get Not found.", async () => {
    const t = start();
    const { as } = await company(t, "owner_a", "Alpha");
    await addAdmin(t);
    await addSupport(t);
    expect(await refusal(as.query(api.alertSettings.view, {}))).toBe("Not found.");

    const seen = await t.withIdentity(support).query(api.alertSettings.view, {});
    expect(seen).toMatchObject({ minSeverity: "high", textCritical: true, cooldownMinutes: 60, chosen: false, canEdit: false });
    // By default every active admin and support member receives alerts.
    expect(seen.staff.filter((row) => row.receiving).map((row) => row.name).sort()).toEqual(["Alert Admin", "Sam Support"]);

    const settings = { minSeverity: "critical" as const, textCritical: false, cooldownMinutes: 30, recipients: null };
    expect(await refusal(t.withIdentity(support).mutation(api.alertSettings.update, settings))).toBe("Not allowed.");
    expect(await refusal(t.withIdentity(admin).mutation(api.alertSettings.update, { ...settings, cooldownMinutes: 5000 }))).toContain("cooldown");
    expect(await refusal(t.withIdentity(admin).mutation(api.alertSettings.update, { ...settings, recipients: [] }))).toContain("at least one");
    await t.withIdentity(admin).mutation(api.alertSettings.update, settings);
    expect(await t.withIdentity(admin).query(api.alertSettings.view, {})).toMatchObject({ minSeverity: "critical", textCritical: false, cooldownMinutes: 30, updatedBy: "Alert Admin", canEdit: true });
    const events = await t.run((ctx) => ctx.db.query("securityEvents").collect());
    expect(events.find((row) => row.type === "staff.alert_settings_changed")?.detail).toBe("min=critical text=off cooldown=30 recipients=default");
  });

  test("the threshold decides which incidents alert; critical always does and is never held by the cooldown", async () => {
    const t = start();
    await addAdmin(t);
    // Defaults: high alerts, medium doesn't.
    expect(await alertsFor(t, await raise(t, "high", "a"))).toHaveLength(1);
    expect(await alertsFor(t, await raise(t, "medium", "b"))).toHaveLength(0);

    await t.withIdentity(admin).mutation(api.alertSettings.update, { minSeverity: "medium", textCritical: true, cooldownMinutes: 60, recipients: null });
    expect(await alertsFor(t, await raise(t, "medium", "c"))).toHaveLength(1);
    await t.withIdentity(admin).mutation(api.alertSettings.update, { minSeverity: "critical", textCritical: true, cooldownMinutes: 60, recipients: null });
    const high = await raise(t, "high", "d");
    expect(await alertsFor(t, high)).toHaveLength(0);
    const critical = await raise(t, "critical", "e");
    expect(await alertsFor(t, critical)).toHaveLength(1);

    // Back within the hour: the flapping high one would stay quiet anyway; the critical one alerts again.
    await reopen(t, critical);
    expect(await alertsFor(t, critical)).toHaveLength(2);
  });

  test("an incident that reopens within the cooldown alerts once; after it, again", async () => {
    const t = start();
    await addAdmin(t);
    await t.withIdentity(admin).mutation(api.alertSettings.update, { minSeverity: "high", textCritical: true, cooldownMinutes: 30, recipients: null });
    const id = await raise(t, "high");
    await reopen(t, id);
    expect(await alertsFor(t, id)).toHaveLength(1);
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("staffAlerts").withIndex("by_incident_at", (q) => q.eq("incidentId", id)).collect();
      await ctx.db.patch(row._id, { at: Date.now() - 31 * MINUTE });
    });
    await reopen(t, id);
    expect(await alertsFor(t, id)).toHaveLength(2);
  });

  test("alerts go to the people chosen, texts only when switched on, and never to nobody", async () => {
    const t = start();
    await addAdmin(t);
    const supportId = await addSupport(t);
    await raise(t, "critical");

    let pending = await t.query(internal.operations.pendingAlerts, {});
    expect(pending?.recipients.map((row) => row.name).sort()).toEqual(["Alert Admin", "Sam Support"]);
    expect(pending?.textTo).toHaveLength(2);

    await t.withIdentity(admin).mutation(api.alertSettings.update, { minSeverity: "high", textCritical: false, cooldownMinutes: 60, recipients: [supportId] });
    pending = await t.query(internal.operations.pendingAlerts, {});
    expect(pending?.recipients.map((row) => row.name)).toEqual(["Sam Support"]);
    expect(pending?.textTo).toEqual([]);

    // The one person chosen leaves: alerts fall back to every admin and support member rather than nobody.
    await t.run((ctx) => ctx.db.patch(supportId, { status: "removed" }));
    pending = await t.query(internal.operations.pendingAlerts, {});
    expect(pending?.recipients.map((row) => row.name)).toEqual(["Alert Admin"]);
  });
});
