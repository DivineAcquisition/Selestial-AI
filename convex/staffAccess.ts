/**
 * Staff › Finance › a company › Effective access (the plan-access brief, section 8): what this company can use and why,
 * read only. The same answers the company's own screens and server checks read (lib/billing/entitlements.ts,
 * lib/billing/access.ts, lib/subscriptions/limits.ts), never a second opinion. Nothing here changes access: there is no
 * override, and no staff bypass.
 *
 * Staff see internal prices (Expand's) here, as on the rest of Staff › Finance. No message body, applicant or payment
 * detail is read.
 */
import { v } from "convex/values";

import { accountFor, agentVerdict, billingState, featureVerdict, planEnded, planRequired, verifiedPlan } from "./lib/billing/access";
import { AGENT_CATALOG, PLAN_FEATURES, PLANS, type PlanFeature } from "./lib/billing/catalog";
import { accessContextFor, agentAccessFor } from "./lib/billing/entitlements";
import { staffQuery } from "./lib/builders";
import { limitStateOf, objectiveRoom, usageOf } from "./lib/subscriptions/limits";
import { isCorePlan, LIMITED_RESOURCES, OBJECTIVES } from "./lib/subscriptions/plans";

/** Billing sync older than this reads as stale here: worth a "Read Stripe again" before answering a customer. */
const STALE_MS = 24 * 60 * 60_000;

export const effectiveAccess = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return null;
    const now = Date.now();
    const plan = verifiedPlan(company);
    const state = billingState();
    const account = state.connected ? await accountFor(ctx, company._id, state.env) : null;
    const context = await accessContextFor(ctx, company);
    const ended = await planEnded(ctx, company);

    // What the company is, commercially, and how fresh that is.
    const lifecycle = company.billingLockedAt !== undefined ? "locked_unpaid" : plan ? (account?.subscription.trialEndsAt && account.subscription.trialEndsAt > now ? "trial" : account?.subscription.pastDue ? "past_due" : account?.subscription.endsAt ? "cancelling" : "active") : ended ? "ended" : !state.connected ? "billing_not_connected" : account ? "no_plan" : "never_synced";
    const sync = account ? { at: account.syncedAt, stale: now - account.syncedAt > STALE_MS, problem: account.syncProblem ?? null } : null;

    const agents = (Object.keys(AGENT_CATALOG) as (keyof typeof AGENT_CATALOG)[]).map((agent) => {
      const access = agentAccessFor(company, agent, true, context);
      const verdict = agentVerdict(company, agent);
      const grant = (company.agentBonuses ?? []).find((bonus) => bonus.agent === agent) ?? null;
      return {
        agent,
        name: AGENT_CATALOG[agent].name,
        state: access.state,
        executable: access.executable,
        reason: verdict.ok ? (grant && !AGENT_CATALOG[agent].plans.includes(plan ?? ("" as never)) ? `Opened by a grant (${grant.reason})` : "On the plan") : verdict.message,
        target: access.plan ? access.plan.name : null,
      };
    });
    const features = (Object.keys(PLAN_FEATURES) as PlanFeature[]).map((feature) => {
      const verdict = featureVerdict(company, feature);
      return { feature, name: PLAN_FEATURES[feature].name, ok: verdict.ok, reason: verdict.ok ? "On the plan" : verdict.message };
    });

    const limits = await limitStateOf(ctx, company);
    const usage = await usageOf(ctx, company._id);
    const objectives = await objectiveRoom(ctx, company, 0);
    return {
      company: company.name,
      plan: plan ? { id: plan, name: PLANS[plan].name, monthlyCents: PLANS[plan].monthlyCents } : null,
      autumnPlanId: account?.autumnPlanId ?? null,
      lifecycle,
      noPlanRule: context.noPlan ?? null,
      planRequired: planRequired(),
      sync,
      bonuses: (company.agentBonuses ?? []).map((bonus) => ({ agent: bonus.agent, reason: bonus.reason, since: bonus.since, version: null as string | null })),
      agents,
      features,
      limits: {
        inForceSince: limits.inForceSince,
        exemption: limits.exemption,
        rows: LIMITED_RESOURCES.map((resource) => ({ resource, used: usage[resource], limit: limits.limits?.[resource] ?? null, planLimit: limits.planLimits?.[resource] ?? null })),
        objectives: { limit: limits.limits && plan && isCorePlan(plan) ? (limits.objectives ?? OBJECTIVES.limits[plan]) : null, over: !objectives.ok },
        enterprise: limits.enterprise === true,
      },
      releases: context.releases ?? null,
    };
  },
});
