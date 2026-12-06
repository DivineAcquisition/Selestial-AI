/**
 * Staff › business and operating metrics across every company (docs/launch/technical-readiness.md, "Metrics").
 * Staff only, checked on the server; never returned by a company-facing function. It counts records: it holds
 * no provider cost or margin (those are Account Economics, staff admins only, convex/economics.ts), and no
 * customer's content.
 *
 * Every read is bounded. When a bound is reached the answer says so (`capped`), rather than presenting a
 * partial count as the whole.
 */
import { staffQuery } from "./lib/builders";
import { verifiedPlan } from "./lib/billing/access";
import { AGENTS, APPROVAL_STATUSES } from "./lib/statuses";

const DAY = 86_400_000;
const COMPANY_CAP = 2000;
const DECIDED_CAP = 5000;

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const companies = await ctx.db.query("companies").take(COMPANY_CAP + 1);
    const live = companies.slice(0, COMPANY_CAP).filter((row) => row.deletedAt === undefined && row.closingAt === undefined);
    const byPlan: Record<string, number> = { operate: 0, expand: 0, recruiter: 0, none: 0 };
    for (const row of live) byPlan[verifiedPlan(row) ?? "none"] += 1;

    // Activation: companies made 14 to 90 days ago that have scheduled at least one visit.
    const cohort = live.filter((row) => now - row._creationTime >= 14 * DAY && now - row._creationTime <= 90 * DAY);
    let activated = 0;
    for (const row of cohort) {
      const job = await ctx.db
        .query("jobs")
        .withIndex("by_company_start", (q) => q.eq("companyId", row._id))
        .first();
      if (job) activated += 1;
    }

    // What people did with agents' proposals whose decision time fell in the last 30 days.
    const decisions: Record<string, Record<string, number>> = Object.fromEntries(AGENTS.map((agent) => [agent, {}]));
    let decidedCapped = false;
    for (const status of APPROVAL_STATUSES) {
      if (status === "pending") continue;
      const rows = await ctx.db
        .query("approvals")
        .withIndex("by_status_decideBy", (q) => q.eq("status", status).gt("decideBy", now - 30 * DAY))
        .take(DECIDED_CAP + 1);
      if (rows.length > DECIDED_CAP) decidedCapped = true;
      for (const row of rows.slice(0, DECIDED_CAP)) {
        const counts = (decisions[row.agent] ??= {});
        counts[status] = (counts[status] ?? 0) + 1;
      }
    }
    const pending = await ctx.db
      .query("approvals")
      .withIndex("by_status_decideBy", (q) => q.eq("status", "pending"))
      .take(DECIDED_CAP + 1);

    return {
      at: now,
      companies: { live: live.length, byPlan, newLast30Days: live.filter((row) => now - row._creationTime <= 30 * DAY).length, capped: companies.length > COMPANY_CAP },
      activation: { cohort: cohort.length, scheduledAVisit: activated, definition: "Companies created 14 to 90 days ago that have at least one visit on the record." },
      agentProposals: { last30Days: decisions, pendingNow: Math.min(pending.length, DECIDED_CAP), capped: decidedCapped || pending.length > DECIDED_CAP, definition: "Proposals by agent and what a person did with them (approved, changed, skipped, or left to expire), by decision deadline in the last 30 days." },
    };
  },
});
