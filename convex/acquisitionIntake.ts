/**
 * After a verified purchase: what the new customer told us before their call, for the Owner to review and correct
 * (docs/sales/acquisition.md, "Purchase to onboarding"). It only prefills and orders the setup conversation. It never
 * switches on an agent, grants a permission, or authorizes sending a message or changing a schedule: those stay in
 * the product's own setup and controls.
 */
import { v } from "convex/values";

import { ownerMutation, ownerQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { answerLabel, QUESTIONS, type QuestionId } from "./lib/prospects/scoring";

const AGENT_WORDS: Record<string, string> = { sales: "Sales", recruiter: "Recruiter", dispatch: "Dispatch", retention: "Retention" };

export const intake = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("companyIntakes")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .first();
    if (!row) return null;
    const field = (id: QuestionId, value: string | undefined) => ({
      id,
      question: QUESTIONS[id].label,
      value: value ?? null,
      label: value ? answerLabel(id, { raw: value, value }) : null,
      options: QUESTIONS[id].options.map((option) => ({ value: option.value, label: option.label })),
    });
    return {
      state: row.state,
      fields: [field("time_drain", row.constraint), field("team_size", row.cleaners), field("current_system", row.platform)],
      priorities: row.priorities.filter((agent) => AGENT_WORDS[agent]).map((agent) => ({ id: agent, name: AGENT_WORDS[agent] })),
    };
  },
});

export const confirmIntake = ownerMutation({
  args: { constraint: v.optional(v.string()), cleaners: v.optional(v.string()), platform: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("companyIntakes")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .first();
    if (!row) throw userError("There's nothing to review.");
    const check = (id: QuestionId, value: string | undefined) => {
      if (value === undefined) return undefined;
      if (!QUESTIONS[id].options.some((option) => option.value === value)) throw userError("Choose one of the listed answers.");
      return value;
    };
    await ctx.db.patch(row._id, {
      ...(args.constraint !== undefined ? { constraint: check("time_drain", args.constraint) } : {}),
      ...(args.cleaners !== undefined ? { cleaners: check("team_size", args.cleaners) } : {}),
      ...(args.platform !== undefined ? { platform: check("current_system", args.platform) } : {}),
      state: "confirmed",
      confirmedAt: Date.now(),
      updatedAt: Date.now(),
    });
    return null;
  },
});
