/**
 * Generates the call brief (convex/lib/prospects/brief.ts). Facts are saved even when the model can't run, so the
 * brief is never empty for lack of AI; the state says what happened (queued, working, completed, needs_attention,
 * failed).
 */
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { REGISTRY } from "./lib/ai/registry";
import { briefFacts, inferBrief } from "./lib/prospects/brief";

export const material = internalQuery({
  args: { briefId: v.id("prospectBriefs") },
  handler: async (ctx, args) => {
    const brief = await ctx.db.get(args.briefId);
    if (!brief || (brief.state !== "queued" && brief.state !== "working")) return null;
    const p = await ctx.db.get(brief.prospectId);
    if (!p) return null;
    const appointment = p.currentAppointmentId ? await ctx.db.get(p.currentAppointmentId) : null;
    const notes = await ctx.db
      .query("prospectNotes")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .order("desc")
      .take(5);
    return { facts: briefFacts(p, appointment, notes) };
  },
});

export const save = internalMutation({
  args: {
    briefId: v.id("prospectBriefs"),
    state: v.union(v.literal("working"), v.literal("completed"), v.literal("needs_attention"), v.literal("failed")),
    facts: v.optional(v.array(v.string())),
    inference: v.optional(v.object({ priority: v.string(), workflows: v.array(v.string()), openQuestions: v.array(v.string()), setup: v.array(v.string()) })),
    model: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const brief = await ctx.db.get(args.briefId);
    if (!brief) return;
    await ctx.db.patch(brief._id, {
      state: args.state,
      ...(args.facts ? { facts: args.facts } : {}),
      ...(args.inference ? { priority: args.inference.priority || undefined, workflows: args.inference.workflows, openQuestions: args.inference.openQuestions, setup: args.inference.setup } : {}),
      ...(args.model ? { model: args.model } : {}),
      ...(args.error ? { error: args.error.slice(0, 300) } : {}),
      ...(args.state !== "working" ? { generatedAt: Date.now() } : {}),
    });
  },
});

export const generate = internalAction({
  args: { briefId: v.id("prospectBriefs") },
  handler: async (ctx, args): Promise<string> => {
    const m = await ctx.runQuery(internal.prospectBrief.material, { briefId: args.briefId });
    if (!m) return "missing";
    await ctx.runMutation(internal.prospectBrief.save, { briefId: args.briefId, state: "working", facts: m.facts });
    const model = REGISTRY.chat.primary;
    try {
      const inference = await inferBrief(paidAi(ctx, { payer: { platform: "prospect_brief" }, agent: "platform", what: "platform.prospect_brief" }), model, m.facts);
      await ctx.runMutation(internal.prospectBrief.save, { briefId: args.briefId, state: "completed", inference, model: model.model });
      return "completed";
    } catch (error) {
      const message = error instanceof Error ? error.message : "The brief couldn't be generated.";
      const notConfigured = /ANTHROPIC_API_KEY/.test(message);
      await ctx.runMutation(internal.prospectBrief.save, { briefId: args.briefId, state: notConfigured ? "needs_attention" : "failed", error: notConfigured ? message : "The AI model couldn't produce the brief. The recorded facts are still shown." });
      return notConfigured ? "not_configured" : "failed";
    }
  },
});
