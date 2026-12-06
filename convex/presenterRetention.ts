/**
 * Helpers for the presenter demo's Retention scenario (convex/lib/presenter/scenarios/retention.ts).
 * Internal only: nothing here is reachable from a browser.
 *
 * One of them writes: `recordFirstVisit`, the crew's side of a visit that already happened (the cleaner's
 * acceptance, check-in and completion report, made the day before the scenario starts). Nothing in the product
 * makes that history after the fact, so it is written here in the shape the product records it (as convex/presenter.ts
 * `recordHistory` does for the seed), and the visit is left exactly where a real crew report leaves it: under way,
 * reported done, waiting for a person's review. Only a ready presenter demo company's own visit is ever touched.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { phoneKeyOf } from "./lib/compliance/recipients";
import { handOff } from "./lib/dispatch/handoffs";
import { reviewKey } from "./lib/dispatch/live";
import { coverJob, whenWords } from "./lib/dispatch/workflow";
import { isPresenterDemo } from "./lib/presenter/identity";

const MINUTE = 60_000;

/** The first of these numbers no client of the company has yet, so a restart follows a new client. */
export const freshNumber = internalQuery({
  args: { companyId: v.id("companies"), phones: v.array(v.string()) },
  handler: async (ctx, args) => {
    for (const [index, phone] of args.phones.entries()) {
      const taken = await ctx.db
        .query("customers")
        .withIndex("by_company_phone_key", (q) => q.eq("companyId", args.companyId).eq("phoneKey", phoneKeyOf(phone)))
        .first();
      if (!taken) return index;
    }
    return null;
  },
});

/**
 * The crew's report of a first visit that happened yesterday: the cleaner accepted it from her offer, checked in
 * when it started and reported it done just before it ended. The visit waits for a person's review, with the review
 * task the product opens when a crew reports (convex/lib/dispatch/live.ts submitCompletion).
 */
export const recordFirstVisit = internalMutation({
  args: { companyId: v.id("companies"), jobId: v.id("jobs"), cleanerId: v.id("cleaners"), payCents: v.number() },
  handler: async (ctx, args) => {
    if (!isPresenterDemo()) throw new Error("Only on the presenter demo.");
    const run = await ctx.db
      .query("presenterRuns")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .first();
    if (!run || run.status !== "ready") throw new Error("Only a ready presenter demo company.");
    const company = await ctx.db.get(args.companyId);
    const job = await ctx.db.get(args.jobId);
    const cleaner = await ctx.db.get(args.cleanerId);
    if (!company || !job || job.companyId !== args.companyId || !cleaner || cleaner.companyId !== args.companyId) throw new Error("Not this company's visit or cleaner.");
    if (job.status !== "scheduled" || job.endsAt > Date.now()) throw new Error("Only a visit that has already ended and was never worked.");
    const crew = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", job._id))
      .collect();
    if (crew.some((row) => row.status === "accepted" || row.status === "offered")) throw new Error("This visit already has a crew.");
    const offeredAt = job.startsAt - 3 * 86_400_000;
    const reportedAt = job.endsAt - 5 * MINUTE;
    const assignmentId = await ctx.db.insert("assignments", {
      companyId: args.companyId,
      jobId: job._id,
      cleanerId: cleaner._id,
      status: "accepted",
      scope: job.scope,
      payCents: args.payCents,
      offeredAt,
      respondBy: offeredAt + 86_400_000,
      respondedAt: offeredAt + 2 * 3_600_000,
      answeredVia: "link",
      offerKind: "initial",
      jobStartsAt: job.startsAt,
      checkIn: { at: job.startsAt + 4 * MINUTE },
      completion: { submittedAt: reportedAt, incomplete: false },
    });
    await ctx.db.patch(job._id, { status: "in_progress", completionReportedAt: reportedAt });
    // Dispatch sees the visit staffed, so it raises nothing about a visit nobody accepted.
    await coverJob(ctx, job._id);
    const customer = await ctx.db.get(job.customerId);
    await handOff(ctx, {
      companyId: args.companyId,
      to: "quality",
      key: reviewKey(job._id),
      title: `Review the completed visit for ${customer?.name ?? "a customer"} on ${whenWords(job.startsAt, company.timezone)}`,
      question: `The crew reported this visit complete. ${cleaner.name} submitted it as done. Review it, then close the visit or send it back. Nothing has been approved or paid.`,
      trigger: "Every cleaner on the visit submitted completion.",
      completionCondition: "A person reviewed the evidence and closed the visit or arranged corrective work",
      escalation: "The visit stays open and unpaid until someone reviews it.",
      dueAt: reportedAt + 24 * 60 * MINUTE,
      about: { table: "jobs", id: job._id },
      actor: { kind: "agent", agent: "dispatch" },
    });
    return assignmentId;
  },
});

async function caseByKey(ctx: QueryCtx, companyId: Id<"companies">, key: string) {
  return ctx.db
    .query("retentionCases")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .first();
}

async function actionsOf(ctx: QueryCtx, companyId: Id<"companies">, caseId: Id<"retentionCases">) {
  const rows = await ctx.db
    .query("retentionActions")
    .withIndex("by_company_case", (q) => q.eq("companyId", companyId).eq("caseId", caseId))
    .collect();
  return rows.map((row) => ({ id: row._id, kind: row.kind, status: row.status, approvalId: row.approvalId ?? null, handoff: row.handoff ? { to: row.handoff.to, status: row.handoff.status, taskId: row.handoff.taskId ?? null } : null }));
}

/** Where the client's first-service follow-through stands: the visit, the feedback request, the feedback, and the offer handed to Sales. */
export const followThrough = internalQuery({
  args: { companyId: v.id("companies"), customerId: v.id("customers"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    const follow = await caseByKey(ctx, args.companyId, `follow:${args.customerId}`);
    const offer = await caseByKey(ctx, args.companyId, `recurring:${args.customerId}`);
    const feedback = await ctx.db
      .query("retentionFeedback")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", args.jobId))
      .first();
    const offerActions = offer ? await actionsOf(ctx, args.companyId, offer._id) : [];
    const handed = offerActions.find((row) => row.kind === "recurring_offer")?.handoff ?? null;
    const task = handed?.taskId ? await ctx.db.get(handed.taskId) : null;
    return {
      job: job ? { status: job.status } : null,
      follow: follow ? { id: follow._id, status: follow.status, outcome: follow.outcome?.code ?? null, actions: await actionsOf(ctx, args.companyId, follow._id) } : null,
      feedback: feedback ? { rating: feedback.rating ?? null } : null,
      offer: offer ? { id: offer._id, status: offer.status, actions: offerActions } : null,
      salesTask: task ? { id: task._id, status: task.status, agent: task.agent } : null,
    };
  },
});
