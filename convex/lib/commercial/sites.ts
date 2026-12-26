/**
 * Active commercial sites: how many client buildings a company services under a contract today. Not operating locations
 * (lib/subscriptions/plans.ts `locations`), which are the places a company runs from.
 *
 * Measured only. The allowances below are proposed: nothing is refused, shown as a commitment or billed until the Owner
 * releases them by setting COMMERCIAL_SITE_LIMITS=enforce on the deployment.
 *
 * A property counts once however many contracts, shifts or scopes cover it. It counts while its service is in force,
 * a temporary pause included, by the date where the plan runs. Accepted work that hasn't started is planned, not active.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { verifiedPlan } from "../billing/access";
import { userError } from "../errors";
import { PLAN_NAMES } from "../subscriptions/names";

type Ctx = QueryCtx | MutationCtx;

export const SITE_ALLOWANCE = { essentials: 3, operate: 20, expand: 75 } as const;
export type SiteLimitMode = "measure" | "enforce";
export const siteLimitMode = (env: Record<string, string | undefined> = process.env): SiteLimitMode => (env.COMMERCIAL_SITE_LIMITS?.trim().toLowerCase() === "enforce" ? "enforce" : "measure");

const dateIn = (timezone: string, at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

/** A recurring plan that came from an accepted commercial or office proposal. Homes and turnovers are not sites. */
async function isCommercialPlan(ctx: Ctx, plan: Doc<"recurringPlans">, seen: Map<string, boolean>): Promise<boolean> {
  if (plan.contractId) return true;
  if (!plan.setupId) return false;
  const known = seen.get(plan.setupId);
  if (known !== undefined) return known;
  const setup = await ctx.db.get(plan.setupId);
  const proposal = setup ? await ctx.db.get(setup.proposalId) : null;
  const answer = proposal?.template === "commercial" || proposal?.template === "office";
  seen.set(plan.setupId, answer);
  return answer;
}

export async function siteUsage(ctx: Ctx, company: Doc<"companies">, at = Date.now()) {
  const active = new Set<Id<"properties">>();
  const planned = new Set<Id<"properties">>();
  const seen = new Map<string, boolean>();
  for (const status of ["active", "paused"] as const) {
    const plans = await ctx.db
      .query("recurringPlans")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status))
      .take(2_000);
    for (const plan of plans) {
      const today = dateIn(plan.timezone, at);
      if ((plan.endDate && plan.endDate < today) || !(await isCommercialPlan(ctx, plan, seen))) continue;
      (plan.startDate <= today ? active : planned).add(plan.propertyId);
    }
  }
  const contracts = await ctx.db
    .query("serviceContracts")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id))
    .take(1_000);
  for (const contract of contracts) {
    const setup = await ctx.db.get(contract.setupId);
    if (setup && setup.status !== "cancelled") for (const site of setup.sites) if (!site.planId) planned.add(site.propertyId);
  }
  for (const id of active) planned.delete(id);
  const plan = verifiedPlan(company);
  const allowance = plan && plan !== "recruiter" ? SITE_ALLOWANCE[plan] : null;
  return { active, planned, allowance, plan, mode: siteLimitMode() };
}

/**
 * Refuses a start that would go over the allowance, when it is enforced. Runs inside the mutation that starts the site,
 * so two starts at once can't both take the last place. The accepted proposal and signed agreement stay as they are.
 */
export async function assertSiteRoom(ctx: MutationCtx, company: Doc<"companies">, propertyId: Id<"properties">): Promise<void> {
  if (siteLimitMode() !== "enforce") return;
  const usage = await siteUsage(ctx, company);
  if (usage.allowance === null || usage.active.has(propertyId)) return;
  // A site already committed to a future start holds its place.
  const committed = new Set([...usage.active]);
  const plans = await ctx.db
    .query("recurringPlans")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "active"))
    .take(2_000);
  const seen = new Map<string, boolean>();
  for (const plan of plans) if (usage.planned.has(plan.propertyId) && (await isCommercialPlan(ctx, plan, seen))) committed.add(plan.propertyId);
  if (committed.has(propertyId) || committed.size < usage.allowance) return;
  throw userError(`You manage ${committed.size} active commercial site${committed.size === 1 ? "" : "s"}, and ${PLAN_NAMES[usage.plan!]} includes ${usage.allowance}. The signed agreement is kept: change plan, or end service at another site, then start this one.`, "plan");
}
