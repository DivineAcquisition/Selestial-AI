/**
 * Agent readiness for screens (convex/intelligence/readiness.ts): what each agent can do now and what stops more.
 * The agent pages, Settings, onboarding and Selestial Support (through a support session, as the Owner sees it) all
 * read these, so a blocker reads the same everywhere. Owners and Managers: it names plan, credits and permissions.
 */
import { v } from "convex/values";

import { managerQuery } from "./lib/builders";
import { agentValidator, AGENTS } from "./lib/statuses";
import { readinessOf } from "./intelligence/readiness";
import { agentReleased } from "./lib/billing/catalog";

/** Every released agent's readiness, for Settings and the agents overview. */
export const all = managerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const out = [];
    for (const agent of AGENTS) {
      if (!agentReleased(agent)) continue;
      out.push(await readinessOf(ctx, ctx.company, agent, now));
    }
    return out;
  },
});

/** One agent's readiness, for its page. */
export const forAgent = managerQuery({
  args: { agent: agentValidator },
  handler: async (ctx, args) => readinessOf(ctx, ctx.company, args.agent, Date.now()),
});
