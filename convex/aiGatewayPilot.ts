/**
 * The Cloudflare AI Gateway pilot, run by hand on a development backend (docs/website/03-cloudflare-rollout.md §5):
 *
 *   npx convex run aiGatewayPilot:compare
 *
 * Internal: no page, client or HTTP route can call it. It refuses on the production backend and whenever the pilot's
 * settings are incomplete, and it reads only made-up messages (lib/ai/gatewayPilot.ts). Its model calls belong to no
 * company, so they are not written to a company's usage records; the result carries their token counts instead.
 */
import { paidAi } from "./lib/aiBudget/paid";
import { internalAction } from "./_generated/server";
import { runGatewayPilot } from "./lib/ai/gatewayPilot";

export const compare = internalAction({
  args: {},
  handler: async (ctx) => runGatewayPilot({ spend: paidAi(ctx, { payer: { platform: "evaluation" }, agent: "platform", what: "platform.gateway_pilot" }) }),
});
