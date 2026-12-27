/**
 * Provider readiness for Selestial's own team (agent autonomy brief, workstream 6): what each outside provider still
 * needs, including Selestial's own unfinished setup and the names of deployment settings. That is not for customers, so
 * nothing here can be reached from a browser (it left Settings › Connected apps on December 27, 2026). Run it from the
 * Convex dashboard, or with `npx convex run providerReadiness:report '{"companyId":"..."}'`. The rules are in
 * lib/providers/readiness.ts; nothing here calls a provider, spends, or shows a secret.
 */
import { v } from "convex/values";

import { internalQuery } from "./_generated/server";
import { presenterEnvironment } from "./lib/presenter/identity";
import { applications, readinessReport, STATE_WORDS } from "./lib/providers/readiness";

export const report = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return [];
    const items = await readinessReport(ctx, company, process.env, presenterEnvironment().state !== "off");
    return items.map((item) => ({ ...item, stateWords: STATE_WORDS[item.state] }));
  },
});

/** What each outstanding vendor review needs, with callback URLs on this deployment's own address. */
export const vendorApplications = internalQuery({
  args: {},
  handler: async () => {
    const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? null;
    return applications().map((app) => ({ ...app, requested: [...app.requested], callbackUrl: app.callbackPath && site ? `${site}${app.callbackPath}` : null }));
  },
});
