/**
 * Helpers for the presenter demo's Quality scenario (convex/lib/presenter/scenarios/quality.ts). Internal only:
 * nothing here is reachable from a browser.
 *
 * The queries read where a demo company's records stand, and which link a simulated text carried for one
 * assignment or one Quality request (as the person would find it on their phone). The one write,
 * `recordPastPhotos`, exists only for a reset's background records: photos the crew added to visits that already
 * happened before the demo began, which no function can add after the fact. It writes them in the shape the job
 * link writes them (convex/lib/field/visit.ts attachPhoto), for the run's own company, while the run is being built.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";

/** The token in the newest simulated text sent for one message filter, as the person would tap it. */
async function linkIn(ctx: QueryCtx, companyId: Id<"companies">, path: string, wanted: (message: { assignmentId?: Id<"assignments">; qualityRequestId?: Id<"qualityRequests"> }) => boolean): Promise<string | null> {
  const rows = await ctx.db
    .query("presenterOutbox")
    .withIndex("by_company_at", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(400);
  const pattern = new RegExp(`${path.replace(/[/.]/g, (c) => `\\${c}`)}([A-Za-z0-9_.-]+)`);
  for (const row of rows) {
    if (row.direction !== "outbound" || !row.messageId) continue;
    const found = row.body.match(pattern);
    if (!found) continue;
    const message = await ctx.db.get(row.messageId);
    if (message && message.companyId === companyId && wanted(message)) return found[1].replace(/\.+$/, "");
  }
  return null;
}

/** The job link texted to the cleaner holding this assignment (her "you're confirmed" text). */
export const jobLink = internalQuery({
  args: { companyId: v.id("companies"), assignmentId: v.id("assignments") },
  handler: (ctx, args) => linkIn(ctx, args.companyId, "/c/job/", (message) => message.assignmentId === args.assignmentId),
});

/** The private link texted with this Quality request. */
export const requestLink = internalQuery({
  args: { companyId: v.id("companies"), requestId: v.id("qualityRequests") },
  handler: (ctx, args) => linkIn(ctx, args.companyId, "/c/quality/", (message) => message.qualityRequestId === args.requestId),
});

/** A client's visits from `from` to `to`, to place a fresh scenario visit where the client has none. */
export const clientVisits = internalQuery({
  args: { companyId: v.id("companies"), customerId: v.id("customers"), from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", args.companyId).eq("customerId", args.customerId).gte("startsAt", args.from).lt("startsAt", args.to))
      .take(20);
    return rows.filter((row) => row.status !== "cancelled").length;
  },
});

/** Where the scenario's visit stands: its crew, Quality's newest review of it, and Quality's requests about it. */
export const progress = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.companyId !== args.companyId) return null;
    const crew = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id))
      .collect();
    const reviews = (await ctx.db.query("qualityReviews").withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id)).take(20)).filter((row) => row.status !== "superseded");
    const review = reviews.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
    const requests = await ctx.db
      .query("qualityRequests")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id))
      .take(20);
    const photos = await ctx.db
      .query("evidence")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id))
      .take(100);
    return {
      job: { status: job.status, startsAt: job.startsAt, completionReportedAt: job.completionReportedAt ?? null },
      crew: await Promise.all(crew.map(async (row) => ({ assignmentId: row._id, cleanerId: row.cleanerId, name: (await ctx.db.get(row.cleanerId))?.name ?? "", status: row.status, checkedIn: row.checkIn !== undefined, submitted: row.completion !== undefined }))),
      review: review ? { reviewId: review._id, status: review.status, recommendation: review.recommendation ?? null, completeness: review.completeness } : null,
      requests: requests.map((row) => ({ requestId: row._id, purpose: row.purpose, status: row.status, evidence: row.evidence.map((e) => e.label) })),
      afterPhotos: photos.filter((row) => row.kind === "after").length,
    };
  },
});

/** Completed visits in a span, each with the cleaner who did it: the visits a reset can give background photos and reviews. */
export const pastVisits = internalQuery({
  args: { companyId: v.id("companies"), from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    const jobs = await ctx.db
      .query("jobs")
      .withIndex("by_company_start", (q) => q.eq("companyId", args.companyId).gte("startsAt", args.from).lt("startsAt", args.to))
      .take(200);
    const out = [];
    for (const job of jobs) {
      if (job.status !== "completed") continue;
      const crew = await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id))
        .take(10);
      const done = crew.find((row) => row.status === "accepted" && row.completion);
      if (done) out.push({ jobId: job._id, assignmentId: done._id, cleanerId: done.cleanerId, startsAt: job.startsAt, endsAt: job.endsAt, reviewedByOwner: job.completionReview !== undefined });
    }
    return out;
  },
});

const pastPhoto = v.object({ jobId: v.id("jobs"), assignmentId: v.id("assignments"), kind: v.union(v.literal("before"), v.literal("after")), storageId: v.id("_storage"), clientKey: v.string(), uploadedAt: v.number() });

/**
 * Photos the crew took on visits that happened before the demo began, written once at a reset, for this run's
 * company only, in the shape the job link records them. Only on a completed visit, against its own accepted crew.
 */
export const recordPastPhotos = internalMutation({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns"), photos: v.array(pastPhoto) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "seeding" || run.companyId !== args.companyId) throw new Error("Past photos are written only while this run is being built.");
    for (const photo of args.photos) {
      const job = await ctx.db.get(photo.jobId);
      const assignment = await ctx.db.get(photo.assignmentId);
      if (!job || job.companyId !== args.companyId || job.status !== "completed") throw new Error("Only a completed visit of this run's company.");
      if (!assignment || assignment.companyId !== args.companyId || assignment.jobId !== job._id || assignment.status !== "accepted") throw new Error("Only the visit's own crew.");
      const file = await ctx.db.system.get(photo.storageId);
      if (!file || !file.contentType?.startsWith("image/")) throw new Error("Only a stored image.");
      await ctx.db.insert("evidence", { companyId: args.companyId, jobId: job._id, assignmentId: assignment._id, cleanerId: assignment.cleanerId, kind: photo.kind, storageId: photo.storageId, clientKey: photo.clientKey, uploadedAt: photo.uploadedAt });
    }
    return null;
  },
});
