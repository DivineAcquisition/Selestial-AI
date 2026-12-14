/**
 * Every change to who is staff and what they may do is written here: the staff audit row (read by the staff
 * console's Team page) and the same change as a security event (./catalog.ts). An admin's typed reason for a
 * capability stays in the audit row only.
 */
import type { WithoutSystemFields } from "convex/server";

import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { SecuritySignal } from "./catalog";
import { noteSecuritySignal } from "./record";

const SIGNALS: Record<Doc<"staffAudit">["kind"], SecuritySignal> = {
  added: "staff.added",
  removed: "staff.removed",
  role: "staff.role_changed",
  granted: "staff.capability_granted",
  revoked: "staff.capability_revoked",
  alert_phone_set: "staff.alert_phone_changed",
  alert_phone_removed: "staff.alert_phone_changed",
};

export async function auditStaff(ctx: MutationCtx, row: WithoutSystemFields<Doc<"staffAudit">>): Promise<void> {
  await ctx.db.insert("staffAudit", row);
  // "added" and "role" carry the role in `reason`; a capability's reason is typed by an admin and is not copied.
  const detail = row.capability ? `capability=${row.capability}` : (row.kind === "added" || row.kind === "role") && row.reason ? `role=${row.reason}` : row.kind;
  await noteSecuritySignal(ctx, { signal: SIGNALS[row.kind], actor: row.by === "console" ? { kind: "console" } : { kind: "staff", id: row.by }, subject: { table: "staff", id: row.staffId }, detail });
}
