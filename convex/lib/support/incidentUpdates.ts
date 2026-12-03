/**
 * Shared incident updates (docs/support/00-architecture.md, Phase 4): one problem, many requests about it.
 *
 * - A staff update is written once and posted to every open request linked to the incident, and, for a shared
 *   provider outage, to every request linked to a company's part of it. Each copy is a reply on that company's
 *   own request: no company sees another's request, name or count. The person who asked is emailed only as
 *   their notice settings allow, as for any reply. It doesn't count as the request's first personal reply, and
 *   the request stays in the team's queue if it was waiting on them.
 * - When an incident's own check confirms the problem is gone, each linked open request says so, with the time,
 *   and waits on the customer to confirm. Only a person resolves a request: never the check, never silence.
 *
 * Posting runs in pages (convex/supportDesk.ts fanOut), so a large outage is posted to every request without one
 * oversized transaction. Each page is one transaction, run once.
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { audit, changeState, emailRequester, systemMessage } from "./requests";

export const incidentPostValidator = v.union(
  v.object({ kind: v.literal("update"), body: v.string(), staffId: v.id("staff"), staffName: v.string(), at: v.number() }),
  v.object({ kind: v.literal("fixed"), at: v.number() }),
);
export type IncidentPost = typeof incidentPostValidator.type;

export const FAN_OUT_PAGE = 50;

/** The incident and, for a shared outage, each company's part of it. */
export async function linkedIncidents(ctx: QueryCtx, incident: Doc<"incidents">): Promise<Id<"incidents">[]> {
  if (incident.kind !== "provider_outage") return [incident._id];
  const children = await ctx.db
    .query("incidents")
    .withIndex("by_parent", (q) => q.eq("parentId", incident._id))
    .take(1000);
  return [incident._id, ...children.map((child) => child._id)];
}

/** A request an incident post goes to: sent to the team, and not resolved. */
export function receives(request: Doc<"supportRequests">): boolean {
  return request.stage === "team" && request.state !== "resolved";
}

/** How many open requests a post would reach. Read for the staff member before they send. */
export async function countReceiving(ctx: QueryCtx, incidentIds: Id<"incidents">[]): Promise<number> {
  let total = 0;
  for (const incidentId of incidentIds) {
    const rows = await ctx.db
      .query("supportRequests")
      .withIndex("by_incident", (q) => q.eq("incidentId", incidentId))
      .take(1000);
    total += rows.filter(receives).length;
  }
  return total;
}

/** Starts posting to every linked request, one page at a time. */
export async function startFanOut(ctx: MutationCtx, incidentIds: Id<"incidents">[], post: IncidentPost) {
  if (incidentIds.length) await ctx.scheduler.runAfter(0, internal.supportDesk.fanOut, { incidentIds, position: 0, cursor: null, post });
}

const fixedAt = (company: Doc<"companies"> | null, at: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: company?.timezone ?? "UTC", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));

/** One post on one request. A request that was resolved or moved on since is left alone. */
export async function postTo(ctx: MutationCtx, request: Doc<"supportRequests">, post: IncidentPost): Promise<boolean> {
  if (!receives(request)) return false;
  const now = Date.now();
  if (post.kind === "update") {
    const messageId = await ctx.db.insert("supportMessages", { requestId: request._id, companyId: request.companyId, author: "staff", staffId: post.staffId, staffName: post.staffName, body: post.body, via: "app", attachmentIds: [], at: now });
    let current = request;
    // Someone at Selestial is on it now. A request waiting on the customer keeps waiting on them.
    if (request.state === "new" || request.state === "triaged") current = await changeState(ctx, request, "investigating", { kind: "staff", staffId: post.staffId }, now, { silent: true });
    await ctx.db.patch(request._id, { lastStaffAt: now, updatedAt: now });
    await audit(ctx, current, { kind: "staff", staffId: post.staffId }, "incident_update");
    await emailRequester(ctx, (await ctx.db.get(request._id))!, "support_reply", messageId);
    return true;
  }
  const company = await ctx.db.get(request.companyId);
  await systemMessage(ctx, request, `Selestial's checks confirmed the problem behind this request is fixed, as of ${fixedAt(company, post.at)}. Is it working for you now? Reply here if it isn't. A person at Selestial closes this request once you've had a chance to check.`, now);
  if (request.state !== "waiting_customer") await changeState(ctx, request, "waiting_customer", { kind: "system" }, now, { silent: true });
  await ctx.db.patch(request._id, { updatedAt: now });
  await audit(ctx, request, { kind: "system" }, "incident_fixed");
  return true;
}
