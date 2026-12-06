/**
 * Helpers for the presenter demo's Recruiter scenario (convex/lib/presenter/scenarios/recruiter.ts).
 * Internal only: nothing here is reachable from a browser.
 *
 * The reads tell Advance where the scenario's application stands. The one write, `interviewHeld`, is history for
 * a reset only: an interview that already took place before the demo began. The product books an interview only
 * for a time still to come (lib/recruiter/interviews.ts bookSlot), so a past one has no door of its own; it is
 * written here in the shape bookSlot and confirm leave it (a booked slot, a confirmed interview), for this run's
 * company only and only while the run is being built. The interviewer's notes are then recorded through the
 * product's own door (api.interviews.feedback).
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordEvent } from "./lib/events";
import { settleTask } from "./lib/recruiter/applications";

/** Where one applicant's application stands, by the email they applied with. Null when they have none. */
export const progress = internalQuery({
  args: { companyId: v.id("companies"), email: v.string() },
  handler: async (ctx, args) => {
    const people = await ctx.db
      .query("applicants")
      .withIndex("by_company_email", (q) => q.eq("companyId", args.companyId).eq("email", args.email.trim().toLowerCase()))
      .take(10);
    let application: Doc<"applications"> | null = null;
    for (const person of people) {
      const rows = await ctx.db
        .query("applications")
        .withIndex("by_company_applicant", (q) => q.eq("companyId", args.companyId).eq("applicantId", person._id))
        .order("desc")
        .take(10);
      for (const row of rows) if (!application || row.createdAt > application.createdAt) application = row;
    }
    if (!application) return null;
    const applicationId = application._id;
    const screening = await ctx.db
      .query("screenings")
      .withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", applicationId))
      .first();
    const decisions = await ctx.db
      .query("hiringDecisions")
      .withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", applicationId))
      .take(20);
    const interviews = await ctx.db
      .query("interviews")
      .withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", applicationId))
      .take(20);
    const offers = await ctx.db
      .query("hiringOffers")
      .withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", applicationId))
      .take(20);
    const handoff = await ctx.db
      .query("onboardingHandoffs")
      .withIndex("by_company_application", (q) => q.eq("companyId", args.companyId).eq("applicationId", applicationId))
      .first();
    const interview = interviews.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    const offer = offers.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    return {
      applicationId,
      stage: application.stage,
      submitted: application.submittedAt !== undefined,
      screened: screening !== null,
      /** Decisions a person made (an Owner or Manager), oldest first. */
      decisions: decisions
        .filter((row) => row.decidedBy !== undefined)
        .sort((a, b) => a.at - b.at)
        .map((row) => row.decision),
      interview: interview ? { interviewId: interview._id, status: interview.status, startsAt: interview.startsAt ?? null } : null,
      offer: offer ? { offerId: offer._id, status: offer.status, approvedByPerson: offer.approvedBy !== undefined } : null,
      handoff: handoff ? { handoffId: handoff._id, status: handoff.status, cleanerId: handoff.cleanerId } : null,
    };
  },
});

/** Which of these addresses already belong to an applicant of the company. */
export const knownApplicants = internalQuery({
  args: { companyId: v.id("companies"), emails: v.array(v.string()) },
  handler: async (ctx, args) => {
    const known: string[] = [];
    for (const email of args.emails) {
      const found = await ctx.db
        .query("applicants")
        .withIndex("by_company_email", (q) => q.eq("companyId", args.companyId).eq("email", email.trim().toLowerCase()))
        .first();
      if (found) known.push(email);
    }
    return known;
  },
});

/**
 * History, for a reset: an interview the Owner asked for (through applications.decide) took place before the demo
 * began, at `startsAt`. Written as bookSlot and confirm leave a reserved time: the interviewer's slot booked for
 * it and the interview confirmed for that time. No email goes: it is the past.
 */
export const interviewHeld = internalMutation({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns"), interviewId: v.id("interviews"), interviewerId: v.id("members"), startsAt: v.number(), endsAt: v.number() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "seeding" || run.companyId !== args.companyId) throw new Error("History is written only while this run is being built.");
    const interview = await ctx.db.get(args.interviewId);
    const interviewer = await ctx.db.get(args.interviewerId);
    if (!interview || interview.companyId !== args.companyId) throw new Error("An interview of another company.");
    if (!interviewer || interviewer.companyId !== args.companyId) throw new Error("An interviewer of another company.");
    if (interview.status !== "awaiting_slots" && interview.status !== "proposed") throw new Error("Only an interview not yet booked is given a past time.");
    if (!(args.startsAt < args.endsAt && args.endsAt <= Date.now())) throw new Error("A past interview ends before now.");
    const slotId = await ctx.db.insert("interviewSlots", { companyId: args.companyId, interviewerId: args.interviewerId, startsAt: args.startsAt, endsAt: args.endsAt, status: "booked", interviewId: interview._id });
    await ctx.db.patch(interview._id, { status: "confirmed", slotId, interviewerId: args.interviewerId, startsAt: args.startsAt, endsAt: args.endsAt });
    await recordEvent(ctx, { companyId: args.companyId, type: "interview.confirmed", actor: { kind: "member", memberId: args.interviewerId }, subject: { table: "interviews", id: interview._id }, data: { applicationId: interview.applicationId, startsAt: args.startsAt } });
    // As bookSlot does: the "schedule an interview" task is settled once a time is reserved.
    await settleTask(ctx, { _id: interview.applicationId, companyId: args.companyId }, "interview", "An interview time is reserved.");
    return null;
  },
});
