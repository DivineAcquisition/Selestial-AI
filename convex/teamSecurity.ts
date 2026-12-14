/**
 * Team sign-in rules the Owner can choose. Today one: require two-step verification for everyone in the
 * company. It is off unless the Owner turns it on; a company that never opens it sees nothing new.
 *
 * Enforced in convex/lib/access.ts requireMember, on every company read and write by a member, so hiding
 * screens is not what protects anything. Scheduled agent work, link pages (cleaners, applicants,
 * customers) and Selestial support sessions do not sign in as a member and are not affected; staff have
 * their own rule (requireStaffSecondFactor).
 */
import { v } from "convex/values";

import { ownerQuery, ownerMutation, signedInQuery } from "./lib/builders";
import { hasSecondFactor } from "./lib/access";
import { withFactorEvidence } from "./lib/signInFactors";
import { userError } from "./lib/errors";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { byMember, recordEvent } from "./lib/events";

/** What a member's own screens need to know: whether the rule is on, and whether their sign-in meets it. */
export const mine = signedInQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const member = await ctx.db
      .query("members")
      .withIndex("by_company_user", (q) => q.eq("companyId", args.companyId).eq("userId", ctx.userId))
      .unique();
    const company = member?.status === "active" ? await ctx.db.get(args.companyId) : null;
    if (!company) return null;
    const identity = await ctx.auth.getUserIdentity();
    return { requireTwoStep: company.security?.requireTwoStep === true, satisfied: identity ? hasSecondFactor(await withFactorEvidence(ctx, identity)) : false };
  },
});

/** For Settings › Security: the rule, and whether the Owner's own sign-in already uses two-step. */
export const settings = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    return { requireTwoStep: ctx.company.security?.requireTwoStep === true, changedAt: ctx.company.security?.changedAt ?? null, ownerHasTwoStep: identity ? hasSecondFactor(await withFactorEvidence(ctx, identity)) : false };
  },
});

export const setRequireTwoStep = ownerMutation({
  args: { required: v.boolean() },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner can change the team's sign-in rules.", "not_allowed");
    const identity = await ctx.auth.getUserIdentity();
    // The Owner must already use two-step, so turning the rule on can't lock them out.
    if (args.required && !(identity && hasSecondFactor(await withFactorEvidence(ctx, identity)))) throw userError("Turn on two-step verification for your own account first, then sign in again.", "not_allowed");
    if ((ctx.company.security?.requireTwoStep === true) === args.required) return null;
    // Turning the rule off weakens every member's sign-in: the Owner confirms it's them first. Turning it on never asks.
    if (!args.required) await requireRecentSignIn(ctx, "turn off the two-step rule");
    const now = Date.now();
    await ctx.db.patch(ctx.companyId, { security: { requireTwoStep: args.required, changedAt: now, changedBy: ctx.member._id } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.required ? "security.two_step_required" : "security.two_step_optional", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});
