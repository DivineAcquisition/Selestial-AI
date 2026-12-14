/**
 * The Recruiter objective's scenario, shared by convex/objectives.test.ts and convex/objectivesScreens.test.ts: a
 * company with an open House Cleaner role in Baltimore, and cleaners as the records would hold them. Never bundled
 * into a deployment.
 */
import { internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { company, NOW, start, type T } from "./harness";
import { billing } from "./setupBilling";

export const ZIP = "21201";
export const MONTH = { kind: "days" as const, days: 21 };

export async function setup(options: { plan?: "recruiter" | "operate" | "expand" | null; enabled?: boolean } = {}) {
  options = { plan: "recruiter", ...options };
  const t = start();
  const owner = await company(t, "owner-obj", "Harbor Cleaning");
  if (options.plan !== undefined) {
    billing.seed(owner.companyId, { plan: options.plan, grant: 300 });
    await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  }
  // On for every company with no settings row. Staff's off switch (setAvailability) is written directly here, as
  // staff sign-in needs a second factor.
  if (options.enabled === false) await t.run((ctx) => ctx.db.insert("objectiveSettings", { companyId: owner.companyId, enabled: false, stopped: false, updatedAt: NOW }));
  const needId = await t.run(async (ctx) => {
    const member = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", owner.companyId)).first())!;
    return ctx.db.insert("hiringNeeds", {
      companyId: owner.companyId,
      title: "House Cleaner",
      titleAliases: [],
      responsibilities: "Clean homes.",
      serviceTypes: [],
      location: "Baltimore, MD",
      coverageAreas: [ZIP, "21202"],
      requiredAvailability: "Weekdays",
      requiredSkills: [],
      engagement: "contractor",
      openings: 3,
      questions: [],
      criteria: [],
      status: "open",
      createdBy: member._id,
      createdAt: NOW,
    });
  });
  return { t, ...owner, needId };
}

/** A cleaner as the records would hold one: in the area or not, available on these weekdays, ready or onboarding. */
export async function cleaner(s: { t: T; companyId: Id<"companies"> }, name: string, opts: { ready: boolean; zip?: string; weekdays?: number[] }) {
  return s.t.run(async (ctx) => {
    const id = await ctx.db.insert("cleaners", {
      companyId: s.companyId,
      name,
      engagement: "contractor",
      status: opts.ready ? "ready" : "onboarding",
      skills: [],
      serviceAreas: [opts.zip ?? ZIP],
      createdAt: Date.now(),
      statusChangedAt: Date.now(),
    } as never);
    for (const weekday of opts.weekdays ?? [1, 2, 3]) await ctx.db.insert("availabilityWindows", { companyId: s.companyId, cleanerId: id, weekday, startMinute: 480, endMinute: 1020 });
    return id;
  });
}

export const request = (needId: Id<"hiringNeeds">, extra: Record<string, unknown> = {}) => ({ kind: "recruiter.ready_cleaners" as const, target: 1, deadline: MONTH, needId, minWeekdays: 3, request: "Get a weekday cleaner ready in Baltimore", ...extra });

