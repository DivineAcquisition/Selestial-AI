/**
 * Assignments: one offer of one job to one cleaner. A job is covered only when the cleaner accepts.
 * The checks that protect a cleaner's time live in convex/lib/dispatch/offers.ts and are the same for a
 * person and for Dispatch: ready for work, has the skills, said they can work then, not on time off,
 * not already holding that time, and not closer to another job than the company's time between jobs.
 * Whenever an offer ends without an acceptance, Dispatch looks at the job again in the same step.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";

import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyMutation, type MemberAccess } from "./lib/builders";
import { answerOffer, endAssignment, tellCleanerEnded } from "./lib/dispatch/assignmentState";
import { expireOffer } from "./lib/dispatch/delivery";
import { reportWhenEveryoneHas } from "./lib/dispatch/live";
import { lateCover, offerProblem, personRules, placeOffer } from "./lib/dispatch/offers";
import { coverJob, holdForPerson } from "./lib/dispatch/workflow";
import { userError } from "./lib/errors";
import { byMember } from "./lib/events";
import { cents, instant, text } from "./lib/text";

const end = endAssignment;

/**
 * A person offers a job to a cleaner they chose. The time between jobs applies to them too; they may set
 * it aside for one offer by saying so, and the event records that they did.
 */
export const offer = companyMutation({
  fullPlan: true,
  args: {
    jobId: v.id("jobs"),
    cleanerId: v.id("cleaners"),
    respondBy: v.number(),
    payCents: v.number(),
    allowTightSchedule: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const job = await owned(ctx, args.jobId);
    const cleaner = await owned(ctx, args.cleanerId);
    const tight = args.allowTightSchedule === true;
    // A visit that has started can still be offered until it would end, as it can still be accepted.
    const afterStart = lateCover(job);
    const request = {
      company: ctx.company,
      job,
      cleaner,
      respondBy: instant(args.respondBy, "The response deadline"),
      payCents: cents(args.payCents, "The cleaner's pay"),
      rules: personRules(tight),
      afterStart,
    };
    const problem = await offerProblem(ctx, request);
    if (problem) throw userError(problem);
    const assignmentId = await placeOffer(ctx, request, byMember(ctx), tight ? { timeBetweenJobsSetAside: true } : {});
    await coverJob(ctx, job._id);
    return assignmentId;
  },
});

async function respond(ctx: MutationCtx & MemberAccess, assignmentId: Id<"assignments">, answer: "accepted" | "declined") {
  const assignment = await owned(ctx, assignmentId);
  const result = await answerOffer(ctx, assignment, answer, byMember(ctx), { recordedFor: "cleaner" });
  if (result.status === "refused") throw userError(result.message);
  return { status: result.status };
}

/**
 * Records the cleaner's own answer. Until cleaners have their own sign-in, a member of the office records
 * it for them, and the event says so.
 */
export const recordAnswer = companyMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments"), answer: v.union(v.literal("accepted"), v.literal("declined")) },
  handler: async (ctx, args) => respond(ctx, args.assignmentId, args.answer),
});

/**
 * Withdraws an offer, or releases a cleaner who accepted. The job is uncovered again, and says so.
 * Dispatch then looks for the next cleaner, unless the person keeps the visit (`keepWithMe`), for
 * example to move it to another time first.
 */
export const release = companyMutation({
  fullPlan: true,
  args: { assignmentId: v.id("assignments"), reason: v.string(), keepWithMe: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const assignment = await owned(ctx, args.assignmentId);
    await end(ctx, assignment, "cancelled", byMember(ctx), { endReason: text(args.reason, "The reason", 500), endCause: "released" });
    await tellCleanerEnded(ctx, assignment, byMember(ctx));
    if (args.keepWithMe) {
      const job = await ctx.db.get(assignment.jobId);
      if (job && job.status === "scheduled") {
        await holdForPerson(ctx, job, "You released the cleaner and kept this visit. Offer it to a cleaner yourself, or hand it back to Dispatch.", byMember(ctx));
      }
    }
    await coverJob(ctx, assignment.jobId);
    if (assignment.status === "accepted") await reportWhenEveryoneHas(ctx, ctx.company, { _id: assignment.jobId }, byMember(ctx));
    return null;
  },
});

/**
 * One offer's deadline, at the moment it passes (scheduled by Dispatch under an owner's callout rule,
 * convex/lib/dispatch/workflow.ts). The same expiry as the sweep below: if the deadline moved since (a text held
 * for quiet hours), it looks again at the new one. Running it twice, or after the sweep, changes nothing.
 */
export const expireOne = internalMutation({
  args: { assignmentId: v.id("assignments") },
  handler: async (ctx, args) => {
    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment || assignment.status !== "offered") return null;
    if (Date.now() <= assignment.respondBy) {
      await ctx.scheduler.runAt(assignment.respondBy + 1, internal.assignments.expireOne, args);
      return null;
    }
    await expireOffer(ctx, assignment);
    const after = await ctx.db.get(assignment._id);
    if (after?.status === "offered" && after.respondBy > Date.now()) await ctx.scheduler.runAt(after.respondBy + 1, internal.assignments.expireOne, args);
    return null;
  },
});

/**
 * Run on a schedule: offers nobody answered in time become expired, and Dispatch looks at each job again. Each offer is
 * its own step, so one visit's trouble never keeps every other company's offers from ending, and a long list goes on
 * where it left off rather than waiting for the next run.
 */
export const expireDue = internalMutation({
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args): Promise<number> => {
    // The first page's time, carried through: Convex refuses a cursor once the range it was given for has moved.
    const now = args.now ?? Date.now();
    const page = await ctx.db
      .query("assignments")
      .withIndex("by_status_respondBy", (q) => q.eq("status", "offered").lt("respondBy", now))
      .paginate({ numItems: 100, cursor: args.cursor ?? null });
    const [first, ...rest] = page.page;
    if (first) {
      try {
        await ctx.runMutation(internal.assignments.expireOne, { assignmentId: first._id });
      } catch {
        // Tried again in a step of its own, where its error is seen and stops nobody else's.
        rest.unshift(first);
      }
    }
    for (const assignment of rest) await ctx.scheduler.runAfter(0, internal.assignments.expireOne, { assignmentId: assignment._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.assignments.expireDue, { cursor: page.continueCursor, now });
    return page.page.length;
  },
});
