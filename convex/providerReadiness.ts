/**
 * Provider readiness for Settings and Selestial Support (agent autonomy brief, workstream 6). Owners and Managers see
 * it in Settings; Selestial Support sees the same through a support session, as the Owner would. The rules are in
 * lib/providers/readiness.ts; nothing here calls a provider, spends, or shows a secret.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { managerMutation, managerQuery } from "./lib/builders";
import { presenterEnvironment } from "./lib/presenter/identity";
import { applications, readinessReport, STATE_WORDS, type ReadinessItem } from "./lib/providers/readiness";

async function withChecks(ctx: QueryCtx, company: Doc<"companies">, items: ReadinessItem[]) {
  const out = [];
  for (const item of items) {
    const last = await ctx.db
      .query("providerChecks")
      .withIndex("by_company_key_at", (q) => q.eq("companyId", company._id).eq("key", item.key))
      .order("desc")
      .first();
    out.push({ ...item, stateWords: STATE_WORDS[item.state], lastCheckedAt: Math.max(item.lastCheckedAt ?? 0, last?.at ?? 0) || null });
  }
  return out;
}

export const report = managerQuery({
  args: {},
  handler: async (ctx) => withChecks(ctx, ctx.company, await readinessReport(ctx, ctx.company, process.env, presenterEnvironment().state !== "off")),
});

/** A safe retest: reads the records and settings again and records the answer. No provider call, no spend, no message. */
export const retest = managerMutation({
  args: { key: v.string() },
  handler: async (ctx, args) => {
    const items = await readinessReport(ctx, ctx.company, process.env, presenterEnvironment().state !== "off");
    const item = items.find((i) => i.key === args.key);
    if (!item || !item.retest) return null;
    await ctx.db.insert("providerChecks", { companyId: ctx.companyId, key: item.key, state: item.state, words: item.words.slice(0, 400), by: ctx.member._id, at: Date.now() });
    return { key: item.key, state: item.state, stateWords: STATE_WORDS[item.state], words: item.words };
  },
});

/** What each outstanding vendor review needs, with callback URLs on this deployment's own address. */
export const vendorApplications = managerQuery({
  args: {},
  handler: async () => {
    const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "") ?? null;
    return applications().map((app) => ({ ...app, requested: [...app.requested], callbackUrl: app.callbackPath && site ? `${site}${app.callbackPath}` : null }));
  },
});
