/**
 * Settings › Connected apps. Everyone in the company sees where each integration stands; only the Owner
 * starts one (the owner's decision of November 16, 2026).
 *
 * Built integrations are set up where they already live (Gmail under Recruiting rules, the texting
 * number under Compliance), so this only reports their state. A planned integration can be asked for:
 * the request is recorded for Selestial and promises no date.
 */
import { v } from "convex/values";

import { areaBuilders } from "./lib/builders";
import { publicApiOrigin } from "./lib/environment";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { BUILT, isIntegrationId } from "./lib/integrations";
import { integrationStates } from "./lib/integrationState";
import { jobberHealth } from "./jobberSync";
import { quickbooksApp, syncOffered } from "./lib/quickbooks/oauth";
import { connectionOf as quickbooksOf } from "./quickbooksSync";

/** Admin area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { companyQuery, ownerMutation } = areaBuilders("admin");

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const live = await integrationStates(ctx, ctx.companyId);
    const requests = await ctx.db
      .query("integrationRequests")
      .withIndex("by_company_integration", (q) => q.eq("companyId", ctx.companyId))
      .take(100);
    const jobber = (await jobberHealth(ctx, ctx.companyId)).health;
    const quickbooks = await quickbooksOf(ctx, ctx.companyId);
    return {
      /** The address people see for Selestial's HTTP routes: integration webhooks today, the API and MCP later. */
      publicApi: publicApiOrigin(),
      live,
      /** Whether QuickBooks can be written to for this company. Until it can, its card says it only connects. */
      quickbooksCopies: syncOffered({ environment: quickbooks?.environment ?? quickbooksApp()?.environment ?? "production" }),
      /** Jobber isn't offered to anyone new. A company that has it finds it here, with where it stands. */
      jobber: jobber === "not_connected" || jobber === "disconnected" ? null : jobber,
      // Requests for something no longer in the catalog (an old "Moving in" card) aren't shown.
      requested: requests.filter((row) => isIntegrationId(row.integrationId)).map((row) => ({ integrationId: row.integrationId, requestedAt: row.requestedAt })),
    };
  },
});

/** The Owner asks Selestial for an integration that is not built yet. Asking twice keeps the first request. */
export const request = ownerMutation({
  args: { integrationId: v.string() },
  handler: async (ctx, args) => {
    if (!isIntegrationId(args.integrationId)) notFound();
    if (BUILT.includes(args.integrationId)) throw userError("This one is already built. Set it up from its card.");
    const existing = await ctx.db
      .query("integrationRequests")
      .withIndex("by_company_integration", (q) => q.eq("companyId", ctx.companyId).eq("integrationId", args.integrationId))
      .unique();
    if (existing) return { requestedAt: existing.requestedAt, repeated: true };
    const requestedAt = Date.now();
    await ctx.db.insert("integrationRequests", { companyId: ctx.companyId, integrationId: args.integrationId, requestedBy: ctx.member._id, requestedAt });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "integration.requested", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { integrationId: args.integrationId } });
    return { requestedAt, repeated: false };
  },
});
