/**
 * Who Selestial's staff alerts reach and when (section 33), set by a staff admin on Staff › Operations. One row;
 * with none, the defaults below are what has always happened. Critical incidents always alert, whatever is set,
 * and are never held by the cooldown.
 *
 *  - minSeverity: the least serious incident needing staff that alerts them (high by default).
 *  - recipients: who gets the grouped email (and, for critical incidents, a text to a confirmed phone). Unset, every
 *    active admin and support member. If everyone chosen has since left, it falls back to that default rather than
 *    alert nobody.
 *  - textCritical: whether critical incidents are also texted.
 *  - cooldownMinutes: an incident that reopens within this long of its last alert does not alert again (a flapping
 *    check tells staff once, not every five minutes).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

export const ALERT_SEVERITIES = ["critical", "high", "medium"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];
export const MAX_COOLDOWN_MINUTES = 24 * 60;

export type AlertSettings = { minSeverity: AlertSeverity; recipients: Id<"staff">[] | null; textCritical: boolean; cooldownMinutes: number; updatedBy: Id<"staff"> | null; updatedAt: number | null };
export const ALERT_DEFAULTS: AlertSettings = { minSeverity: "high", recipients: null, textCritical: true, cooldownMinutes: 60, updatedBy: null, updatedAt: null };

export async function alertSettings(ctx: QueryCtx): Promise<AlertSettings> {
  const row = await ctx.db.query("alertSettings").first();
  if (!row) return ALERT_DEFAULTS;
  return { minSeverity: row.minSeverity, recipients: row.recipients ?? null, textCritical: row.textCritical, cooldownMinutes: row.cooldownMinutes, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
}

const defaultRecipient = (row: Doc<"staff">) => row.status === "active" && (row.role === "admin" || row.role === "support");

/** The staff an alert goes to, under these settings. Never empty while any admin or support member is active. */
export function alertRecipients(staff: Doc<"staff">[], settings: AlertSettings): Doc<"staff">[] {
  const fallback = staff.filter(defaultRecipient);
  if (!settings.recipients) return fallback;
  const chosen = new Set<string>(settings.recipients);
  const picked = staff.filter((row) => row.status === "active" && chosen.has(row._id));
  return picked.length ? picked : fallback;
}
