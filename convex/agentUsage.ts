/**
 * Records what an agent's model calls used (lib/ai/meter.ts) as aiUsage rows: Selestial's own cost record,
 * read only by staff (convex/economics.ts). Internal only; no company-facing function returns these rows'
 * costs. The estimate uses Selestial's published rates for the model the provider says answered, and is null
 * when Selestial has no rate for it: an unknown cost is recorded as unknown, never as zero.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { UsageMeter } from "./lib/ai/meter";
import { capabilityOf, knownModel, RATES_VERSION, type Capability } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";
import type { Feature } from "./lib/ai/schema";
import { billingState } from "./lib/billing/access";

const callValidator = v.object({
  provider: v.literal("anthropic"),
  model: v.string(),
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheReadTokens: v.number(),
  cacheWriteTokens: v.number(),
  ok: v.boolean(),
  status: v.number(),
  requestId: v.optional(v.string()),
});

export const record = internalMutation({
  args: {
    /** The company, or the credit charge the work belongs to, from which the company is read. */
    companyId: v.optional(v.id("companies")),
    agent: v.string(),
    task: v.string(),
    feature: v.optional(v.union(v.literal("agent_work"), v.literal("setup_read"), v.literal("recruiter_mail"))),
    executionId: v.optional(v.id("aiExecutions")),
    calls: v.array(callValidator),
    /** The routing rule and path that chose the models (lib/ai/routing.ts `routeLabel`), when one did. */
    route: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const execution = args.executionId ? await ctx.db.get(args.executionId) : null;
    const companyId = args.companyId ?? execution?.companyId;
    if (!companyId) return;
    const state = billingState();
    const env = execution?.env ?? (state.connected ? state.env : undefined);
    for (const call of args.calls.slice(0, 50)) {
      const entry = knownModel(call.provider, call.model);
      const rates = entry?.rates ?? { inputPerMTok: null, outputPerMTok: null };
      const id = await recordUsage(ctx, {
        companyId,
        feature: (args.feature ?? "agent_work") as Feature,
        // The capability the answering model serves, so an advanced reading is never filed as classification.
        capability: capabilityOf(call.provider, call.model) ?? ("classify" as Capability),
        model: { provider: call.provider, model: call.model, rates },
        units: call.ok ? { inputTokens: call.inputTokens, outputTokens: call.outputTokens, cacheReadTokens: call.cacheReadTokens } : {},
        outcome: call.ok ? "ok" : "error",
        errorKind: call.ok ? undefined : `http_${call.status}`,
      });
      // Cache writes are billed above the input rate; with no published write rate the estimate can't include them.
      const estimate = call.cacheWriteTokens > 0 ? null : undefined;
      await ctx.db.patch(id, {
        agent: args.agent,
        task: args.task,
        executionId: args.executionId,
        env,
        requestId: call.requestId,
        rateVersion: entry ? RATES_VERSION : undefined,
        route: args.route?.slice(0, 120),
        ...(estimate === null ? { estimatedMicros: null } : {}),
      });
    }
  },
});

/**
 * Records a run's meter after the work. Never throws: losing a cost record must not fail the Owner's work, and
 * a run whose record failed shows as missing cost in staff economics.
 */
export async function recordMeter(ctx: ActionCtx, meter: UsageMeter | undefined, input: { companyId?: Id<"companies">; agent: string; task: string; executionId?: Id<"aiExecutions">; feature?: "agent_work" | "setup_read" | "recruiter_mail"; route?: string }) {
  if (!meter || !meter.calls.length) return;
  try {
    await ctx.runMutation(internal.agentUsage.record, { ...input, calls: meter.calls.splice(0, meter.calls.length) });
  } catch {
    // See above.
  }
}
