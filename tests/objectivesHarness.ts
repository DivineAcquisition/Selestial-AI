/** The Recruiter hiring objective's scenario helpers, shared by convex/objectives*.test.ts. Never bundled into a deployment. */
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { TUESDAY } from "./harness";
import type { Setup } from "./recruiterHarness";

export async function recruiterOnly(s: Setup) {
  await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan: "recruiter" }));
}

/** A cleaner in Austin who works Tuesdays, marked ready by a person. `hiredFrom` links them to an application. */
export async function readyCleaner(s: Setup, name: string, hiredFrom?: Id<"applications">) {
  const cleanerId = await s.as.mutation(api.cleaners.create, { companyId: s.companyId, name, engagement: "contractor", skills: [] });
  await s.t.run((ctx) => ctx.db.patch(cleanerId, { serviceAreas: ["78701"], ...(hiredFrom ? { hiredFrom } : {}) }));
  await s.as.mutation(api.availability.setWeek, { companyId: s.companyId, cleanerId, windows: [{ weekday: TUESDAY, startMinute: 8 * 60, endMinute: 17 * 60 }] });
  await s.as.mutation(api.cleaners.setStatus, { companyId: s.companyId, cleanerId, status: "ready" });
  return cleanerId;
}

export async function application(s: Setup, stage: "invited" | "application_submitted" | "interview" = "application_submitted") {
  return s.t.run(async (ctx) => {
    const applicantId = await ctx.db.insert("applicants", { companyId: s.companyId, name: `Applicant ${Math.random().toString(36).slice(2, 7)}`, createdAt: Date.now() } as never);
    return ctx.db.insert("applications", { companyId: s.companyId, applicantId, needId: s.needId, source: "manual", appliedAt: Date.now(), stage, contact: { status: "direct", address: "applicant@example.test", evidence: [] }, facts: [], followUpsSent: 0, createdAt: Date.now() } as never);
  });
}

export async function propose(s: Setup, extra: Record<string, unknown> = {}) {
  return s.as.mutation(api.objectives.prepare, { companyId: s.companyId, kind: "recruiter.ready_cleaners", request: "Get two weekday cleaners ready within 21 days", mode: "add", amount: 2, days: 21, weekdays: [1, 2, 3, 4, 5], submission: "one", ...extra } as never);
}

export async function start(s: Setup, objectiveId: Id<"objectives">) {
  const plan = (await s.as.query(api.objectives.plan, { companyId: s.companyId, objectiveId }))!;
  await s.as.mutation(api.objectives.activate, { companyId: s.companyId, objectiveId, revision: plan.shown.revision, bindsTo: plan.shown.bindsTo });
  return plan;
}

export const evaluate = (s: Setup, objectiveId: Id<"objectives">) => s.t.mutation(internal.objectives.evaluate, { objectiveId, reason: "test" });
export const detail = (s: Setup, objectiveId: Id<"objectives">) => s.as.query(api.objectives.detail, { companyId: s.companyId, objectiveId });

