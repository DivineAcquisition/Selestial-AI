/**
 * The records the API accepted, as the API shows them, and keeping their status current.
 *
 * A connection reads back only what it sent: an inquiry or application is found by its API id within the
 * connection and mode of the key asking. A status is worked out from the record it became, in the coarse
 * words of contract.ts; nothing else about the record is shown.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import { sha256 } from "../agreements/hash";
import { applicationStatusOf, inquiryStatusOf, type ApplicationStatus, type InquiryStatus } from "./contract";
import { emitEvent } from "./webhooks";

type Ctx = QueryCtx | MutationCtx;

/**
 * The Sales agent's stage of a pipeline row (as convex/lib/sales/agentOpportunity.ts agentStage reads it), in the
 * API's words. Worked out here rather than imported, because the event log imports this file.
 */
export function inquiryStatusOfRow(row: Pick<Doc<"salesOpportunities">, "stage" | "milestone">): InquiryStatus {
  if (row.stage === "won") return inquiryStatusOf("won");
  if (row.stage === "lost") return inquiryStatusOf("closed_lost");
  if (row.milestone === "deferred") return inquiryStatusOf("deferred");
  return inquiryStatusOf(row.stage === "new" ? "new" : "qualifying");
}

/** A role's id in the API: stable, different in every company, and not the database's own id. */
export function roleIdFor(companyId: Id<"companies">, needId: Id<"hiringNeeds">): string {
  return `role_${sha256(`selestial-role:${companyId}:${needId}`).slice(0, 20)}`;
}

/** The company's roles that are open, with their API ids. */
export async function openRoles(ctx: Ctx, companyId: Id<"companies">): Promise<{ id: string; need: Doc<"hiringNeeds"> }[]> {
  const needs = await ctx.db
    .query("hiringNeeds")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "open"))
    .take(200);
  return needs.map((need) => ({ id: roleIdFor(companyId, need._id), need }));
}

/** The status the API would show for this record now. A record that no longer exists reads as closed. */
export async function currentStatus(ctx: Ctx, record: Doc<"apiRecords">): Promise<InquiryStatus | ApplicationStatus> {
  if (record.mode === "test") return record.status as InquiryStatus | ApplicationStatus;
  if (record.type === "inquiry") {
    const opportunity = record.opportunityId ? await ctx.db.get(record.opportunityId) : null;
    return opportunity && opportunity.companyId === record.companyId ? inquiryStatusOfRow(opportunity) : "closed";
  }
  const application = record.applicationId ? await ctx.db.get(record.applicationId) : null;
  return application && application.companyId === record.companyId ? applicationStatusOf(application.stage) : "closed";
}

const isFinal = (status: string) => status === "closed" || status === "booked";

/** The record as the API returns it. */
export function recordView(record: Doc<"apiRecords">, status: string): Record<string, string | boolean | null> {
  return {
    object: record.type,
    id: record.publicId,
    external_id: record.externalId ?? null,
    ...(record.type === "application" ? { role_id: record.roleId ?? null } : {}),
    status,
    status_changed_at: new Date(status === record.status ? (record.changedAt ?? record.statusAt) : Date.now()).toISOString(),
    created_at: new Date(record.createdAt).toISOString(),
    livemode: record.mode === "live",
  };
}

/** The event payload's data for a record: ids and status only. */
export function eventData(record: Doc<"apiRecords">, status: string, previous: string | null): Record<string, string | null> {
  return {
    object: record.type,
    id: record.publicId,
    external_id: record.externalId ?? null,
    ...(record.type === "application" ? { role_id: record.roleId ?? null } : {}),
    status,
    ...(previous !== null ? { previous_status: previous } : {}),
  };
}

/**
 * Called from recordEvent for every event about an opportunity or application: when the API sent it, its status
 * is checked once this transaction commits. The check is scheduled in the same transaction, so it cannot be lost.
 */
export async function noteRecordChange(ctx: MutationCtx, subject: { table: "salesOpportunities"; id: Id<"salesOpportunities"> } | { table: "applications"; id: Id<"applications"> }): Promise<void> {
  const records =
    subject.table === "salesOpportunities"
      ? await ctx.db
          .query("apiRecords")
          .withIndex("by_opportunity", (q) => q.eq("opportunityId", subject.id))
          .take(5)
      : await ctx.db
          .query("apiRecords")
          .withIndex("by_application", (q) => q.eq("applicationId", subject.id))
          .take(5);
  for (const record of records) {
    if (record.open) await ctx.scheduler.runAfter(0, internal.developerWebhooks.syncRecord, { recordId: record._id });
  }
}

/** Brings one record's status up to date, and tells its connection's endpoints when it changed. */
export async function syncRecord(ctx: MutationCtx, record: Doc<"apiRecords">): Promise<boolean> {
  const status = await currentStatus(ctx, record);
  if (status === record.status) {
    if (record.open && isFinal(status)) await ctx.db.patch(record._id, { open: false });
    return false;
  }
  const now = Date.now();
  await ctx.db.patch(record._id, { status, statusAt: now, changedAt: now, open: !isFinal(status) });
  const fresh = (await ctx.db.get(record._id))!;
  await emitEvent(ctx, fresh, record.type === "inquiry" ? "inquiry.status_changed" : "application.status_changed", eventData(fresh, status, record.status));
  return true;
}
