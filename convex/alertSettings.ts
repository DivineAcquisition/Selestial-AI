/**
 * Staff › Operations › Alerts (section 33): who Selestial's staff alerts reach and when. Every staff member can read
 * the settings and who receives alerts; only a staff admin changes them, and each change is a security event. The
 * rules themselves live in convex/lib/operations/alertSettings.ts.
 */
import { v } from "convex/values";

import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { ALERT_SEVERITIES, alertRecipients, alertSettings, MAX_COOLDOWN_MINUTES } from "./lib/operations/alertSettings";
import { literals } from "./lib/statuses";
import { noteSecuritySignal } from "./lib/security/record";

export const view = staffQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await alertSettings(ctx);
    const staff = await ctx.db.query("staff").take(200);
    const receiving = new Set<string>(alertRecipients(staff, settings).map((row) => row._id));
    const updatedBy = settings.updatedBy ? ((await ctx.db.get(settings.updatedBy))?.name ?? "Former staff") : null;
    return {
      minSeverity: settings.minSeverity,
      textCritical: settings.textCritical,
      cooldownMinutes: settings.cooldownMinutes,
      chosen: settings.recipients !== null,
      updatedBy,
      updatedAt: settings.updatedAt,
      canEdit: ctx.staff.role === "admin",
      staff: staff
        .filter((row) => row.status === "active")
        .map((row) => ({ id: row._id, name: row.name, role: row.role, receiving: receiving.has(row._id), phoneConfirmed: Boolean(row.alertPhone && row.alertPhoneVerifiedAt) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

export const update = staffMutation({
  adminOnly: true,
  args: {
    minSeverity: literals(ALERT_SEVERITIES),
    textCritical: v.boolean(),
    cooldownMinutes: v.number(),
    /** Null: every active admin and support member. */
    recipients: v.union(v.null(), v.array(v.id("staff"))),
  },
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.cooldownMinutes) || args.cooldownMinutes < 0 || args.cooldownMinutes > MAX_COOLDOWN_MINUTES) throw userError("Choose a cooldown between 0 minutes and 24 hours.");
    let recipients: typeof args.recipients = null;
    if (args.recipients !== null) {
      const unique = [...new Set(args.recipients)];
      if (unique.length === 0) throw userError("Choose at least one person, or send alerts to every admin and support member.");
      if (unique.length > 50) throw userError("Choose at most 50 people.");
      for (const id of unique) {
        const person = await ctx.db.get(id);
        if (!person || person.status !== "active") throw userError("One of the people chosen is no longer active staff.");
      }
      recipients = unique;
    }
    const now = Date.now();
    const row = await ctx.db.query("alertSettings").first();
    const next = { minSeverity: args.minSeverity, textCritical: args.textCritical, cooldownMinutes: args.cooldownMinutes, recipients: recipients ?? undefined, updatedBy: ctx.staff._id, updatedAt: now };
    if (row) await ctx.db.replace(row._id, next);
    else await ctx.db.insert("alertSettings", next);
    await noteSecuritySignal(ctx, {
      signal: "staff.alert_settings_changed",
      actor: { kind: "staff", id: ctx.staff._id },
      detail: `min=${args.minSeverity} text=${args.textCritical ? "on" : "off"} cooldown=${args.cooldownMinutes} recipients=${recipients ? recipients.length : "default"}`,
    });
    return null;
  },
});
