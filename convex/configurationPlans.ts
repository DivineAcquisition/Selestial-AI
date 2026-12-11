/**
 * Configuration plans, for the plan panel beside a chat (lib/plans/engine.ts, docs/chat/configuration-actions.md).
 *
 * A person reads a plan here and approves the steps they choose; that approval is the only one there is. The
 * executor below carries out approved steps one at a time, each in its own transaction, and everything the panel
 * shows (which step is running, what was done, what was verified, what stopped and why) is read from these rows.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation } from "./_generated/server";
import { companyMutation, companyQuery } from "./lib/builders";
import { roleAtLeast } from "./lib/actions/contract";
import { applyStep, approvePlan, cancelPlan, claimNext, expireIdle, pausePlan, recordOutcome, recoverStalled, resumePlan, stepsOf, type Claim, type Next } from "./lib/plans/engine";
import type { Role } from "./lib/roles";

/** Who may see a plan: whoever asked for it, and the company's Owners and Managers, who may be the ones to approve it. */
function maySee(plan: Doc<"configurationPlans">, member: Doc<"members">, role: Role): boolean {
  return plan.requestedBy === member._id || roleAtLeast(role, "manager");
}

export const get = companyQuery({
  args: { planId: v.id("configurationPlans") },
  handler: async (ctx, args) => {
    const plan = await ctx.db.get(args.planId);
    if (!plan || plan.companyId !== ctx.company._id || !maySee(plan, ctx.member, ctx.role)) return null;
    const steps = await stepsOf(ctx, plan._id);
    const names = new Map<Id<"members">, string>();
    for (const id of [plan.requestedBy, ...(plan.approval ? [plan.approval.memberId] : []), ...steps.flatMap((step) => (step.approvedBy ? [step.approvedBy] : []))]) {
      if (names.has(id)) continue;
      const member = await ctx.db.get(id);
      names.set(id, member?.name || "A teammate");
    }
    return {
      _id: plan._id,
      goal: plan.goal,
      state: plan.state,
      version: plan.version,
      scope: plan.scope,
      origin: plan.origin.kind === "agent_chat" ? { kind: "agent_chat" as const, agent: plan.origin.agent } : { kind: "company_chat" as const },
      requestedBy: {
        name: names.get(plan.requestedBy)!,
        isYou: plan.requestedBy === ctx.member._id,
      },
      approval: plan.approval
        ? {
            name: names.get(plan.approval.memberId)!,
            at: plan.approval.at,
            version: plan.approval.version,
            stepKeys: plan.approval.stepKeys,
          }
        : null,
      questions: plan.questions,
      usage: plan.usage,
      remains: plan.remains ?? [],
      note: plan.note ?? null,
      updatedAt: plan.updatedAt,
      viewer: { role: ctx.role, isSupport: ctx.support !== null },
      /** Where the person's answers go: their own Company Chat conversation. An agent's chat supplies its own. */
      answerTo: plan.origin.kind === "company_chat" && plan.requestedBy === ctx.member._id ? plan.origin.conversationId : null,
      steps: steps.map((step) => ({
        key: step.key,
        label: step.label,
        domain: step.domain,
        agent: step.agent ?? null,
        state: step.state,
        dependsOn: step.dependsOn,
        dependencyNote: step.dependencyNote ?? null,
        preview: step.preview,
        approverRole: step.approverRole,
        mayApprove: roleAtLeast(ctx.role, step.approverRole) && ctx.support === null,
        approvedBy: step.approvedBy ? (names.get(step.approvedBy) ?? null) : null,
        approvedAt: step.approvedAt ?? null,
        attempts: step.attempts,
        startedAt: step.startedAt ?? null,
        finishedAt: step.finishedAt ?? null,
        why: step.why ?? null,
        result: step.result ?? null,
        reversal: step.reversal,
      })),
    };
  },
});

export const approve = companyMutation({
  args: {
    planId: v.id("configurationPlans"),
    version: v.number(),
    stepKeys: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const { token } = await approvePlan(
      ctx,
      {
        company: ctx.company,
        member: ctx.member,
        role: ctx.role,
        support: ctx.support,
      },
      args,
    );
    await ctx.scheduler.runAfter(0, internal.configurationPlans.drive, {
      planId: args.planId,
      token,
    });
    return { ok: true as const };
  },
});

export const pause = companyMutation({
  args: { planId: v.id("configurationPlans") },
  handler: async (ctx, args) => {
    await pausePlan(ctx, { company: ctx.company, member: ctx.member, role: ctx.role }, args.planId);
    return { ok: true as const };
  },
});

export const resume = companyMutation({
  args: { planId: v.id("configurationPlans") },
  handler: async (ctx, args) => {
    const { token } = await resumePlan(
      ctx,
      {
        company: ctx.company,
        member: ctx.member,
        role: ctx.role,
        support: ctx.support,
      },
      args.planId,
    );
    await ctx.scheduler.runAfter(0, internal.configurationPlans.drive, {
      planId: args.planId,
      token,
    });
    return { ok: true as const };
  },
});

export const cancel = companyMutation({
  args: { planId: v.id("configurationPlans") },
  handler: async (ctx, args) => cancelPlan(ctx, { company: ctx.company, member: ctx.member, role: ctx.role }, args.planId),
});

// ── The executor ─────────────────────────────────────────────────────────────────────────────────

export const claim = internalMutation({
  args: { planId: v.id("configurationPlans"), token: v.string() },
  handler: async (ctx, args): Promise<Claim> => claimNext(ctx, args.planId, args.token),
});

export const apply = internalMutation({
  args: {
    planId: v.id("configurationPlans"),
    stepId: v.id("configurationPlanSteps"),
    token: v.string(),
  },
  handler: async (ctx, args) => applyStep(ctx, args.planId, args.stepId, args.token),
});

export const outcome = internalMutation({
  args: {
    planId: v.id("configurationPlans"),
    stepId: v.id("configurationPlanSteps"),
    token: v.string(),
    kind: v.string(),
    why: v.string(),
  },
  handler: async (ctx, args): Promise<Next> => recordOutcome(ctx, args.planId, args.stepId, args.token, args.kind, args.why),
});

/** Why a step's transaction threw: a planned stop with its reason, or an unexpected error (retried). */
function stopOf(error: unknown): { kind: string; why: string } {
  const data = (error as { data?: unknown }).data;
  if (data && typeof data === "object" && (data as { code?: unknown }).code === "plan_stop")
    return {
      kind: String((data as { kind: unknown }).kind),
      why: String((data as { why: unknown }).why),
    };
  return {
    kind: "error",
    why: "An error inside Selestial stopped this step; nothing of it was applied.",
  };
}

/** Carries out a plan's approved steps in order, one transaction each, until none is left or the plan is stopped. */
export const drive = internalAction({
  args: { planId: v.id("configurationPlans"), token: v.string() },
  handler: async (ctx, args) => {
    for (let round = 0; round < 30; round++) {
      const next: Claim = await ctx.runMutation(internal.configurationPlans.claim, args);
      if (next.kind !== "step") return;
      try {
        await ctx.runMutation(internal.configurationPlans.apply, {
          ...args,
          stepId: next.stepId,
        });
      } catch (error) {
        const stop = stopOf(error);
        const after: Next = await ctx.runMutation(internal.configurationPlans.outcome, { ...args, stepId: next.stepId, kind: stop.kind, why: stop.why });
        if (after.next === "stop") return;
        if (after.next === "retry") {
          await ctx.scheduler.runAfter(after.delayMs, internal.configurationPlans.drive, args);
          return;
        }
      }
    }
    await ctx.scheduler.runAfter(0, internal.configurationPlans.drive, args);
  },
});

/** Closes plans left without a decision too long, and picks up plans whose executor stopped answering (cron). */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    await expireIdle(ctx);
    for (const { planId, token } of await recoverStalled(ctx))
      await ctx.scheduler.runAfter(0, internal.configurationPlans.drive, {
        planId,
        token,
      });
  },
});
