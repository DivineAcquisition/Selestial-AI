/**
 * Read-only helpers for the presenter demo's Care scenario (convex/lib/presenter/scenarios/care.ts).
 * Internal only: nothing here is reachable from a browser. They read where a demo company's records stand, so a
 * scenario step can tell whether Care or Dispatch has done its part. Nothing here writes.
 */
import { v } from "convex/values";

import { internalQuery } from "./_generated/server";
import { planMove } from "./lib/dispatch/reschedule";

/** A client's visits in a span and how many Care requests they have ever had: where a fresh scenario visit fits. */
export const clientCalendar = internalQuery({
  args: { companyId: v.id("companies"), customerId: v.id("customers"), from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    const visits = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", args.companyId).eq("customerId", args.customerId).gte("startsAt", args.from).lt("startsAt", args.to))
      .take(50);
    const requests = await ctx.db
      .query("careRequests")
      .withIndex("by_company_customer", (q) => q.eq("companyId", args.companyId).eq("customerId", args.customerId))
      .take(5);
    return { visits: visits.filter((row) => row.status !== "cancelled").map((row) => ({ startsAt: row.startsAt, endsAt: row.endsAt })), careRequests: requests.length };
  },
});

/** Where the scenario's visit and the client's Care request about it stand. */
export const progress = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.companyId !== args.companyId) return null;
    const requests = await ctx.db
      .query("careRequests")
      .withIndex("by_company_customer", (q) => q.eq("companyId", args.companyId).eq("customerId", job.customerId))
      .order("desc")
      .take(10);
    const request = requests.find((row) => row.jobId === job._id) ?? null;
    const steps = request
      ? await ctx.db
          .query("careSteps")
          .withIndex("by_request", (q) => q.eq("requestId", request._id))
          .take(50)
      : [];
    const crew = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id))
      .collect();
    return {
      job: { startsAt: job.startsAt, endsAt: job.endsAt, status: job.status },
      request: request ? { requestId: request._id, status: request.status, pending: request.pending ? { kind: request.pending.kind, options: request.pending.options.map((o) => ({ label: o.label, startsAt: o.startsAt ?? null })) } : null } : null,
      steps: steps.map((row) => ({ kind: row.kind, status: row.status, permission: row.permission, startsAt: row.payload.startsAt ?? null })),
      crew: crew.map((row) => ({ cleanerId: row.cleanerId, status: row.status, jobStartsAt: row.jobStartsAt ?? null })),
    };
  },
});

/** The visit an earlier start of the Care scenario made in this run, if it was started before. */
export const earlierVisit = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const state = await ctx.db
      .query("presenterScenarios")
      .withIndex("by_company_scenario", (q) => q.eq("companyId", args.companyId).eq("scenario", "care"))
      .first();
    const jobId = state?.refs.jobId ? ctx.db.normalizeId("jobs", state.refs.jobId) : null;
    return jobId;
  },
});

/**
 * Whether moving the visit to a new start keeps everyone who accepted it: Dispatch's own move plan (the one the
 * approval carries out), read without committing. The scenario picks a time the cleaner can still work, so the
 * story stays "same cleaner, new time".
 */
export const moveKeepsCrew = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs"), startsAt: v.number() },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    const company = await ctx.db.get(args.companyId);
    if (!job || !company || job.companyId !== args.companyId) return false;
    const { plan } = await planMove(ctx, company, job, { startsAt: args.startsAt, endsAt: args.startsAt + (job.endsAt - job.startsAt), hardDeadlineAt: job.hardDeadlineAt ?? null });
    return plan.problems.length === 0 && plan.crew.length > 0 && plan.crew.every((row) => row.outcome === "asked_again");
  },
});
