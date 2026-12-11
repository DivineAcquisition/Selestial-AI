/**
 * Configuration plans (docs/chat/configuration-actions.md, "Plans"). A plan is one reviewable package of shared
 * actions (lib/actions) that a person asked for in Company Chat or in an agent's chat: what will change, in what
 * order, by which agent, with its before and after. Preparing a plan changes nothing. A person approves the steps
 * they choose, bound to the plan's version and each step's input; the executor then carries out each approved step
 * once, checking it again first, and records exactly what happened. Progress on screen is read from these rows.
 */
import { defineTable } from "convex/server";
import { v } from "convex/values";

import { roleValidator } from "../roles";
import { agentValidator } from "../statuses";

export const PLAN_STATES = ["preparing", "needs_information", "ready_for_review", "approved", "running", "paused", "partially_completed", "completed", "blocked", "failed", "canceled"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export const planStateValidator = v.union(...PLAN_STATES.map((state) => v.literal(state)));

/**
 * proposed: in the plan, not approved. approved: approved, waiting its turn. running: claimed by the executor now.
 * done: carried out and verified. blocked: refused when checked again (nothing of it was applied). failed: an
 * error after its retries (nothing of it was applied). canceled: the plan was canceled before it ran. skipped:
 * left out when the rest of the plan finished.
 */
export const STEP_STATES = ["proposed", "approved", "running", "done", "blocked", "failed", "canceled", "skipped"] as const;
export type StepState = (typeof STEP_STATES)[number];
export const stepStateValidator = v.union(...STEP_STATES.map((state) => v.literal(state)));

export const effectsValidator = v.object({
  becomesPublic: v.boolean(),
  sendsMessages: v.boolean(),
  spendsMoney: v.boolean(),
  affects: v.array(v.string()),
  irreversible: v.array(v.string()),
});

/**
 * exact: the preview the action itself made, bound to the records (`bindsTo`); the step runs only while it is unchanged.
 * planned: a draft change, described from the records now; the step runs only while the domain's revision is unchanged.
 * after_dependencies: a live change whose exact preview depends on earlier steps. It is shown for approval once they are done.
 */
export const stepPreviewValidator = v.object({
  kind: v.union(v.literal("exact"), v.literal("planned"), v.literal("after_dependencies")),
  summary: v.string(),
  lines: v.array(v.string()),
  effects: effectsValidator,
  bindsTo: v.optional(v.string()),
});

export const planOriginValidator = v.union(
  v.object({
    kind: v.literal("company_chat"),
    conversationId: v.id("conversations"),
    chatRunId: v.id("chatRuns"),
  }),
  v.object({
    kind: v.literal("agent_chat"),
    agent: agentValidator,
    agentRunId: v.id("agentRuns"),
  }),
);

export const planTables = {
  configurationPlans: defineTable({
    companyId: v.id("companies"),
    /** The person who asked. Preparing a plan acts for them; approving acts for whoever approves. */
    requestedBy: v.id("members"),
    origin: planOriginValidator,
    goal: v.string(),
    /** The domains its steps change, in order of first use. */
    scope: v.array(v.string()),
    /** Raised by every change to its steps. An approval names the version it was given for. */
    version: v.number(),
    state: planStateValidator,
    /** Decisions only a person can make, offered as choices. A plan with an open question can't be approved. */
    questions: v.array(
      v.object({
        key: v.string(),
        question: v.string(),
        options: v.array(v.string()),
        answer: v.optional(v.string()),
      }),
    ),
    /**
     * The revision each domain (or each record in it, "services:<id>") must still have for the next step to apply: read when the plan was prepared, and
     * moved forward by each of the plan's own steps. Anyone else's change in between blocks the plan.
     */
    revisions: v.array(v.object({ domain: v.string(), revision: v.union(v.number(), v.string(), v.null()) })),
    /** The records the plan works on, fixed when it is prepared (the requester's setup workspace). */
    targets: v.object({
      recruiterSetupId: v.optional(v.id("recruiterSetups")),
    }),
    /** The last approval: who, with what role, when, for which version and steps, bound to what. */
    approval: v.optional(
      v.object({
        memberId: v.id("members"),
        role: roleValidator,
        at: v.number(),
        version: v.number(),
        stepKeys: v.array(v.string()),
        binding: v.string(),
      }),
    ),
    /** The executor holding the plan now. A driver with another token stops at its next step. */
    runToken: v.optional(v.string()),
    heartbeatAt: v.optional(v.number()),
    /** Configuration steps are deterministic saved settings: no AI credits. Preparing the plan was the chat's answer. */
    usage: v.object({ credits: v.number(), note: v.string() }),
    /** For a canceled or finished plan: what was done and stays in effect, with how to undo it. */
    remains: v.optional(
      v.array(
        v.object({
          step: v.string(),
          summary: v.string(),
          reversal: v.string(),
        }),
      ),
    ),
    note: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_company_updated", ["companyId", "updatedAt"])
    .index("by_state_heartbeat", ["state", "heartbeatAt"])
    .index("by_state_updated", ["state", "updatedAt"])
    .index("by_conversation", ["companyId", "origin.conversationId"]),

  configurationPlanSteps: defineTable({
    companyId: v.id("companies"),
    planId: v.id("configurationPlans"),
    /** Stable within the plan, given by whoever prepared it ("role", "application"). */
    key: v.string(),
    order: v.number(),
    actionId: v.string(),
    tool: v.string(),
    domain: v.string(),
    label: v.string(),
    /** The agent whose work this is, shown beside the step. */
    agent: v.optional(agentValidator),
    /** The checked input, frozen when the plan was prepared or revised. */
    input: v.any(),
    inputHash: v.string(),
    dependsOn: v.array(v.string()),
    /** Why it waits for the steps it depends on, in words. */
    dependencyNote: v.optional(v.string()),
    preview: stepPreviewValidator,
    /** The least role that may approve it. */
    approverRole: roleValidator,
    reversal: v.string(),
    state: stepStateValidator,
    approvedBy: v.optional(v.id("members")),
    approvedAt: v.optional(v.number()),
    approvedVersion: v.optional(v.number()),
    attempts: v.number(),
    leaseUntil: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    why: v.optional(v.string()),
    result: v.optional(
      v.object({
        summary: v.string(),
        link: v.optional(v.object({ href: v.string(), label: v.string() })),
        verified: v.optional(v.object({ ok: v.boolean(), detail: v.string() })),
      }),
    ),
  })
    .index("by_plan_order", ["planId", "order"])
    .index("by_company", ["companyId"]),
};
