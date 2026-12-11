/**
 * Configuration plans: prepare, approve, carry out, pause, cancel (lib/plans/schema.ts,
 * docs/chat/configuration-actions.md "Plans").
 *
 * Preparing checks every step the way it will be checked when it runs (the action exists, this person and this
 * agent may ask for it, its input is valid), reads what each step will change from the records now, and changes
 * nothing else. Approval binds to the plan's version, each selected step's action and input, each exact preview and
 * each domain's revision; the approver must be allowed to do every step they select, and a step's dependencies must
 * be selected too or already done. A model saying "the owner approved" is never an approval: only `approvePlan`,
 * called by a signed-in person from the plan's own controls, approves.
 *
 * Carrying out: the executor (convex/configurationPlans.ts) claims one approved step at a time, then applies it in
 * its own transaction: authorize again with the approver's current role, check the agent's permission is still on,
 * check nobody else changed the domain since (the plan's own steps move its expected revision forward), check an
 * exact preview is unchanged, execute, verify against what was saved. Anything short of that throws, so the step's
 * writes are rolled back with it and the reason is recorded separately. A completed step is never run again.
 */
import { ConvexError } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorize, checkActionInput, configurationPaused, leastRole, PAUSED_WORDS, roleAtLeast, type ActionCtx, type AppAction, type Effects, type Origin } from "../actions/contract";
import { ACTION_BY_ID, ACTION_BY_TOOL } from "../actions/registry";
import { setupFor } from "../actions/recruiterSetup";
import { stableHash } from "../chat/fields";
import { recordEvent, type EventData } from "../events";
import { allow } from "../rateLimit";
import { actionDef, initialLevel } from "../permissionCatalog";
import type { Role } from "../roles";
import type { Agent } from "../statuses";
import type { PlanState, StepState } from "./schema";

export const MAX_STEPS = 12;
export const MAX_ATTEMPTS = 3;
export const LEASE_MS = 60_000;
/** A running plan with no heartbeat for this long has lost its executor; the sweep picks it up again. */
export const STALL_MS = 2 * 60_000;
/** A plan nobody approved or changed for this long is canceled: what it was prepared from is likely out of date. */
export const IDLE_MS = 14 * 24 * 60 * 60_000;
/** How many plans one person may prepare or revise in an hour. */
export const PREPARE_LIMIT = 30;

const USAGE = {
  credits: 0,
  note: "Carrying out these steps uses no AI credits: they are saved settings. Preparing the plan was part of the chat's answer.",
};
const REVISABLE: readonly PlanState[] = ["needs_information", "ready_for_review", "partially_completed", "blocked", "failed", "paused"];
const APPROVABLE: readonly PlanState[] = ["ready_for_review", "partially_completed", "blocked", "failed"];
const STOPPABLE: readonly PlanState[] = ["approved", "running"];
const FINAL: readonly PlanState[] = ["completed", "canceled"];

export type StepSpec = {
  key: string;
  tool: string;
  input?: Record<string, unknown>;
  dependsOn?: string[];
};
export type QuestionSpec = {
  key: string;
  question: string;
  options: string[];
  answer?: string;
};

type Plan = Doc<"configurationPlans">;
type Step = Doc<"configurationPlanSteps">;
type Member = { company: Doc<"companies">; member: Doc<"members">; role: Role };

/** One line in the company's activity log for a plan: who (a person, or Selestial carrying out an approval) and what. */
async function planEvent(ctx: MutationCtx, plan: Pick<Plan, "_id" | "companyId">, type: string, memberId: Id<"members"> | null, data: EventData) {
  await recordEvent(ctx, {
    companyId: plan.companyId,
    type: `configuration_plan.${type}`,
    actor: memberId ? { kind: "member", memberId } : { kind: "system" },
    subject: { table: "configurationPlans", id: plan._id },
    data,
  });
}

/** A step stopped short of applying. Thrown inside the step's transaction so its writes roll back with it. */
export function planStop(kind: "blocked" | "failed" | "stopped", why: string): ConvexError<{ code: "plan_stop"; kind: string; why: string }> {
  return new ConvexError({ code: "plan_stop", kind, why });
}

function asActionCtx(ctx: MutationCtx, who: Member, origin: Origin): ActionCtx {
  return Object.assign(Object.create(null), ctx, {
    db: ctx.db,
    scheduler: ctx.scheduler,
    storage: ctx.storage,
    auth: ctx.auth,
    company: who.company,
    member: who.member,
    role: who.role,
    origin,
  }) as ActionCtx;
}

function planOrigin(plan: Pick<Plan, "_id" | "origin">): Origin {
  return {
    kind: "plan",
    planId: plan._id,
    ...(plan.origin.kind === "agent_chat" ? { agent: plan.origin.agent } : {}),
  };
}

const shown = (value: unknown): string => (Array.isArray(value) ? value.join(", ") : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value));
const NO_EFFECTS: Effects = {
  becomesPublic: false,
  sendsMessages: false,
  spendsMoney: false,
  affects: [],
  irreversible: [],
};

/** The record a step's revision is of: its domain, or one record in it (one service, one booking form). */
export function scopeKey(action: AppAction, input: Record<string, unknown>): string {
  return action.scope ? `${action.domain}:${action.scope(input)}` : action.domain;
}

function stripRevision(input: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...input };
  delete copy.revision;
  return copy;
}

export async function stepsOf(ctx: Pick<QueryCtx, "db">, planId: Id<"configurationPlans">): Promise<Step[]> {
  return ctx.db
    .query("configurationPlanSteps")
    .withIndex("by_plan_order", (q) => q.eq("planId", planId))
    .take(MAX_STEPS * 4);
}

// ── Preparing ────────────────────────────────────────────────────────────────────────────────────

export type PrepareInput = {
  planId?: Id<"configurationPlans">;
  goal: string;
  steps: StepSpec[];
  questions?: QuestionSpec[];
};

/**
 * Prepares a new plan, or a new version of one this person asked for. Nothing outside the plan's own rows changes.
 * `ctx.origin` is the conversation asking (Company Chat or an agent's chat).
 */
export async function preparePlan(ctx: ActionCtx, input: PrepareInput): Promise<{ ok: true; plan: Plan; steps: Step[] } | { ok: false; why: string }> {
  if (ctx.origin.kind !== "company_chat" && ctx.origin.kind !== "agent_chat")
    return {
      ok: false,
      why: "A plan is prepared from a person's request in a chat.",
    };
  if (!roleAtLeast(ctx.role, "manager")) return { ok: false, why: "Only Owners and Managers prepare setup plans." };
  if (input.steps.length === 0) return { ok: false, why: "A plan needs at least one step." };
  if (configurationPaused()) return { ok: false, why: PAUSED_WORDS };
  if (!(await allow(ctx, `configuration-plan:prepare:${ctx.member._id}`, PREPARE_LIMIT, 60 * 60_000))) return { ok: false, why: `That's ${PREPARE_LIMIT} plans in the last hour. Wait a little, or finish one of the open plans first.` };

  let existing: Plan | null = null;
  let kept: Step[] = [];
  if (input.planId) {
    existing = await ctx.db.get(input.planId);
    if (!existing || existing.companyId !== ctx.company._id) return { ok: false, why: "That plan isn't in this company." };
    if (existing.requestedBy !== ctx.member._id)
      return {
        ok: false,
        why: "Only the person who asked for this plan can change it. Start a new one.",
      };
    if (!REVISABLE.includes(existing.state))
      return {
        ok: false,
        why: existing.state === "running" || existing.state === "approved" ? "This plan is running. Pause it before changing it." : `This plan is ${existing.state.replace("_", " ")} and can't be changed. Start a new one.`,
      };
    kept = (await stepsOf(ctx, existing._id)).filter((step) => step.state === "done");
  }
  if (kept.length + input.steps.length > MAX_STEPS) return { ok: false, why: `A plan has at most ${MAX_STEPS} steps.` };

  const doneKeys = new Set(kept.map((step) => step.key));
  const seen = new Set<string>();
  type Ready = {
    spec: StepSpec;
    action: AppAction;
    input: Record<string, unknown>;
  };
  const ready: Ready[] = [];
  for (const spec of input.steps) {
    if (!/^[a-z0-9_-]{1,40}$/.test(spec.key))
      return {
        ok: false,
        why: `Step key "${spec.key}" must be 1–40 lowercase letters, digits, - or _.`,
      };
    if (seen.has(spec.key)) return { ok: false, why: `Two steps are called "${spec.key}".` };
    if (doneKeys.has(spec.key))
      return {
        ok: false,
        why: `Step "${spec.key}" is already done. Give a new change its own key.`,
      };
    seen.add(spec.key);
    const action = ACTION_BY_TOOL.get(spec.tool);
    if (!action)
      return {
        ok: false,
        why: `Step "${spec.key}": ${spec.tool} isn't something a plan can do.`,
      };
    if (action.risk === "read")
      return {
        ok: false,
        why: `Step "${spec.key}": ${spec.tool} only reads. Call it directly; plans hold changes.`,
      };
    const checked = checkActionInput(action, stripRevision(spec.input ?? {}));
    if (!checked.ok) return { ok: false, why: `Step "${spec.key}": ${checked.why}` };
    // The person asking may prepare a step only the Owner may approve; everything else is checked as for running it.
    const blocked = authorize(ctx, action, checked.input, { ignoreRole: true });
    if (blocked) return { ok: false, why: `Step "${spec.key}": ${blocked}` };
    for (const dep of spec.dependsOn ?? []) {
      if (!doneKeys.has(dep) && !ready.some((row) => row.spec.key === dep))
        return {
          ok: false,
          why: `Step "${spec.key}" depends on "${dep}", which isn't an earlier step.`,
        };
    }
    ready.push({ spec, action, input: checked.input });
  }

  // What each step will change, read now. A live step after earlier steps of its domain is previewed exactly once they are done.
  const rows: Omit<Step, "_id" | "_creationTime" | "planId">[] = [];
  const domains: string[] = [];
  const revisions: { domain: string; revision: number | string | null }[] = [];
  let order = kept.length ? Math.max(...kept.map((step) => step.order)) + 1 : 0;
  for (const { spec, action, input: stepInput } of ready) {
    const earlierSameDomain = ready
      .slice(
        0,
        ready.findIndex((row) => row.spec.key === spec.key),
      )
      .filter((row) => scopeKey(row.action, row.input) === scopeKey(action, stepInput));
    if (!domains.includes(action.domain)) domains.push(action.domain);
    if (!revisions.some((row) => row.domain === scopeKey(action, stepInput))) {
      revisions.push({
        domain: scopeKey(action, stepInput),
        revision: action.revision ? await action.revision(ctx, stepInput) : null,
      });
    }
    let preview: Step["preview"];
    const dependsOn = [...(spec.dependsOn ?? [])];
    let dependencyNote: string | undefined;
    if (action.approval === "exact_preview") {
      for (const row of earlierSameDomain) if (!dependsOn.includes(row.spec.key)) dependsOn.push(row.spec.key);
      // Also a step that depends on another one not done yet: its preview would describe the state before that step.
      const waitsOnDependency = (spec.dependsOn ?? []).some((dep) => !doneKeys.has(dep));
      if (earlierSameDomain.length || waitsOnDependency) {
        dependencyNote = earlierSameDomain.length ? "Waits for the earlier steps of this setup, so it uses what they save." : "Waits for the steps it depends on, so its preview shows what they change.";
        preview = {
          kind: "after_dependencies",
          summary: action.label,
          lines: ["Its exact preview is shown for your approval once the steps before it are done.", "Nothing changes for applicants or customers until you approve that preview."],
          effects: {
            ...NO_EFFECTS,
            becomesPublic: action.risk === "live",
            affects: [action.label],
          },
        };
      } else {
        const exact = await action.preview!(ctx, stepInput);
        if (!exact.ok) return { ok: false, why: `Step "${spec.key}": ${exact.why}` };
        preview = {
          kind: "exact",
          summary: exact.preview.summary,
          lines: exact.preview.lines,
          effects: exact.preview.effects,
          bindsTo: exact.preview.bindsTo,
        };
      }
    } else if (action.describe) {
      const described = await action.describe(ctx, stepInput);
      preview = { kind: "planned", ...described };
    } else {
      preview = {
        kind: "planned",
        summary: action.label,
        lines: Object.entries(stepInput).map(([key, value]) => `${key}: ${shown(value).slice(0, 160)}`),
        effects: NO_EFFECTS,
      };
    }
    if (dependsOn.length && !dependencyNote) dependencyNote = "Runs after the steps it depends on.";
    rows.push({
      companyId: ctx.company._id,
      key: spec.key,
      order: order++,
      actionId: action.id,
      tool: action.tool,
      domain: action.domain,
      label: action.label,
      ...(action.agents.length ? { agent: action.agents[0] } : {}),
      input: stepInput,
      inputHash: stableHash({ action: action.id, input: stepInput }),
      dependsOn,
      ...(dependencyNote ? { dependencyNote } : {}),
      preview,
      approverRole: leastRole(action, stepInput),
      reversal: action.reversal,
      state: "proposed",
      attempts: 0,
    });
  }

  const questions = (input.questions ?? []).slice(0, 6).map((row) => ({
    key: row.key.slice(0, 40),
    question: row.question.slice(0, 300),
    options: row.options.slice(0, 6).map((option) => option.slice(0, 80)),
    ...(row.answer ? { answer: row.answer.slice(0, 200) } : {}),
  }));
  const state: PlanState = questions.some((row) => !row.answer) ? "needs_information" : "ready_for_review";
  const recruiterSetup = ready.some((row) => row.action.domain === "recruiter") ? await setupFor(ctx) : null;
  const now = Date.now();
  const origin =
    ctx.origin.kind === "company_chat"
      ? {
          kind: "company_chat" as const,
          conversationId: ctx.origin.conversationId,
          chatRunId: ctx.origin.chatRunId,
        }
      : {
          kind: "agent_chat" as const,
          agent: ctx.origin.agent,
          agentRunId: ctx.origin.agentRunId,
        };

  let planId: Id<"configurationPlans">;
  if (existing) {
    planId = existing._id;
    for (const step of await stepsOf(ctx, planId)) if (step.state !== "done") await ctx.db.delete(step._id);
    await ctx.db.patch(planId, {
      goal: input.goal.slice(0, 300),
      scope: [...new Set([...existing.scope, ...domains])],
      version: existing.version + 1,
      state,
      questions,
      revisions,
      targets: {
        recruiterSetupId: recruiterSetup?._id ?? existing.targets.recruiterSetupId,
      },
      approval: undefined,
      runToken: undefined,
      heartbeatAt: undefined,
      note: undefined,
      updatedAt: now,
    });
  } else {
    planId = await ctx.db.insert("configurationPlans", {
      companyId: ctx.company._id,
      requestedBy: ctx.member._id,
      origin,
      goal: input.goal.slice(0, 300),
      scope: domains,
      version: 1,
      state,
      questions,
      revisions,
      targets: { recruiterSetupId: recruiterSetup?._id },
      usage: USAGE,
      createdAt: now,
      updatedAt: now,
    });
  }
  for (const row of rows) await ctx.db.insert("configurationPlanSteps", { ...row, planId });
  const prepared = (await ctx.db.get(planId))!;
  await planEvent(ctx, prepared, existing ? "revised" : "prepared", ctx.member._id, { version: prepared.version, steps: rows.map((row) => row.key).join(","), state: prepared.state });
  return {
    ok: true,
    plan: prepared,
    steps: await stepsOf(ctx, planId),
  };
}

/** What the model reads back about a plan. It never says the plan is approved unless a person approved it. */
export function planForModel(plan: Plan, steps: Step[]) {
  return {
    planId: plan._id,
    version: plan.version,
    state: plan.state,
    goal: plan.goal,
    openQuestions: plan.questions
      .filter((row) => !row.answer)
      .map((row) => ({
        key: row.key,
        question: row.question,
        options: row.options,
      })),
    steps: steps.map((step) => ({
      key: step.key,
      tool: step.tool,
      state: step.state,
      change: step.preview.summary,
      details: step.preview.lines.slice(0, 6),
      approvedBy: step.approverRole === "owner" ? "the Owner" : "an Owner or Manager",
      ...(step.why ? { why: step.why } : {}),
      ...(step.result ? { result: step.result.summary } : {}),
    })),
    usage: plan.usage.note,
    note: "Nothing has changed yet. The person reviews this plan in the panel beside the chat and approves the steps they choose there. Never say it is approved or done until its state says so.",
  };
}

// ── Approving ────────────────────────────────────────────────────────────────────────────────────

export type Approver = Member & { support: unknown };

export async function approvePlan(
  ctx: MutationCtx,
  who: Approver,
  args: {
    planId: Id<"configurationPlans">;
    version: number;
    stepKeys: string[];
  },
): Promise<{ token: string }> {
  const plan = await ctx.db.get(args.planId);
  if (!plan || plan.companyId !== who.company._id) throw planError("That plan isn't in this company.");
  if (who.support) throw planError("Selestial Support can't approve changes for the company. A person in the company approves them.");
  if (plan.state === "needs_information") throw planError("Answer the open questions first, so the plan says what will really change.");
  if (!APPROVABLE.includes(plan.state)) throw planError(plan.state === "running" || plan.state === "approved" ? "This plan is already running." : `This plan is ${plan.state.replace("_", " ")}.`);
  if (args.version !== plan.version) throw planError("This plan changed since you opened it. Review the new version before approving.");
  const keys = [...new Set(args.stepKeys)];
  if (keys.length === 0) throw planError("Choose at least one step to approve.");
  const steps = await stepsOf(ctx, plan._id);
  const byKey = new Map(steps.map((step) => [step.key, step]));
  const actx = asActionCtx(ctx, who, planOrigin(plan));
  const selected: Step[] = [];
  for (const key of keys) {
    const step = byKey.get(key);
    if (!step) throw planError(`There's no step "${key}" in this plan.`);
    if (step.state !== "proposed" && step.state !== "failed") throw planError(`"${step.preview.summary}" is ${step.state === "done" ? "already done" : step.state}.`);
    if (step.preview.kind === "after_dependencies") throw planError(`"${step.label}" is approved from its exact preview, shown once the steps before it are done.`);
    const action = ACTION_BY_ID.get(step.actionId);
    if (!action) throw planError(`"${step.label}" is no longer something Selestial does.`);
    const blocked = authorize(actx, action, step.input);
    if (blocked) throw planError(`${step.preview.summary}: ${blocked}`);
    for (const dep of step.dependsOn) {
      const before = byKey.get(dep);
      if (before && before.state !== "done" && !keys.includes(dep)) throw planError(`"${step.preview.summary}" needs "${before.preview.summary}" first. Select it too.`);
    }
    selected.push(step);
  }
  // Fresh: nobody changed what the plan was prepared from, and every exact preview is still what was shown.
  for (const step of selected) {
    const action = ACTION_BY_ID.get(step.actionId)!;
    const expected = plan.revisions.find((row) => row.domain === scopeKey(action, step.input));
    if (action.revision && expected && expected.revision !== null && (await action.revision(actx, step.input)) !== expected.revision) {
      throw planError("Something this plan changes was edited after it was prepared. Ask for the plan again, so you approve what will really change.");
    }
    if (step.preview.kind === "exact") {
      const now = await action.preview!(actx, step.input);
      if (!now.ok || now.preview.bindsTo !== step.preview.bindsTo) throw planError(`The preview of "${step.preview.summary}" changed. Ask for the plan again to see the new one.`);
    }
  }
  const at = Date.now();
  const binding = stableHash({
    version: plan.version,
    steps: selected.map((step) => [step.key, step.actionId, step.inputHash, step.preview.bindsTo ?? null]),
  });
  for (const step of selected)
    await ctx.db.patch(step._id, {
      state: "approved",
      approvedBy: who.member._id,
      approvedAt: at,
      approvedVersion: plan.version,
      attempts: 0,
      why: undefined,
    });
  const token = newToken(at);
  await ctx.db.patch(plan._id, {
    state: "approved",
    approval: {
      memberId: who.member._id,
      role: who.role,
      at,
      version: plan.version,
      stepKeys: keys,
      binding,
    },
    runToken: token,
    heartbeatAt: at,
    updatedAt: at,
    note: undefined,
  });
  await planEvent(ctx, plan, "approved", who.member._id, { version: plan.version, steps: keys.join(",") });
  return { token };
}

function planError(message: string) {
  return new ConvexError({ code: "invalid", message });
}

function newToken(at: number): string {
  return `${at.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ── Carrying out ─────────────────────────────────────────────────────────────────────────────────

export type Claim = { kind: "step"; stepId: Id<"configurationPlanSteps"> } | { kind: "stopped" } | { kind: "finished"; state: PlanState };

const UNFINISHED: readonly StepState[] = ["blocked", "failed", "canceled", "skipped"];

export async function claimNext(ctx: MutationCtx, planId: Id<"configurationPlans">, token: string): Promise<Claim> {
  const plan = await ctx.db.get(planId);
  if (!plan || plan.runToken !== token || !STOPPABLE.includes(plan.state)) return { kind: "stopped" };
  const now = Date.now();
  // Paused by Selestial: claim nothing. The sweep tries again, so approved steps carry on once it is lifted.
  if (configurationPaused()) {
    if (plan.note !== PAUSED_WORDS) await ctx.db.patch(planId, { note: PAUSED_WORDS, updatedAt: now });
    return { kind: "stopped" };
  }
  const steps = await stepsOf(ctx, planId);
  const byKey = new Map(steps.map((step) => [step.key, step]));
  for (const step of steps) {
    if (step.state === "running" && (step.leaseUntil ?? 0) > now) return { kind: "stopped" };
    if (step.state !== "approved" && step.state !== "running") continue;
    const unmet = step.dependsOn.map((key) => byKey.get(key)).find((dep) => dep && dep.state !== "done");
    if (unmet && UNFINISHED.includes(unmet.state)) {
      await ctx.db.patch(step._id, {
        state: "blocked",
        why: `Waits for "${unmet.preview.summary}", which didn't finish.`,
        finishedAt: now,
        leaseUntil: undefined,
      });
      step.state = "blocked";
      continue;
    }
    if (unmet) continue;
    await ctx.db.patch(step._id, {
      state: "running",
      attempts: step.attempts + 1,
      leaseUntil: now + LEASE_MS,
      startedAt: step.startedAt ?? now,
    });
    await ctx.db.patch(planId, {
      state: "running",
      heartbeatAt: now,
      updatedAt: now,
      ...(plan.note === PAUSED_WORDS ? { note: undefined } : {}),
    });
    return { kind: "step", stepId: step._id };
  }
  return {
    kind: "finished",
    state: await settle(ctx, plan, await stepsOf(ctx, planId)),
  };
}

/** Nothing approved is left to run: say where the plan stands, and show any exact preview that is now ready. */
async function settle(ctx: MutationCtx, plan: Plan, steps: Step[]): Promise<PlanState> {
  const now = Date.now();
  const byKey = new Map(steps.map((step) => [step.key, step]));
  let reviewReady = false;
  const requester = await ctx.db.get(plan.requestedBy);
  const company = (await ctx.db.get(plan.companyId))!;
  for (const step of steps) {
    if (step.state !== "proposed" || step.preview.kind !== "after_dependencies") continue;
    if (!step.dependsOn.every((key) => byKey.get(key)?.state === "done")) continue;
    const action = ACTION_BY_ID.get(step.actionId);
    if (!action?.preview || !requester) continue;
    const actx = asActionCtx(ctx, { company, member: requester, role: requester.role as Role }, planOrigin(plan));
    const exact = await action.preview(actx, step.input);
    if (!exact.ok) {
      await ctx.db.patch(step._id, {
        state: "blocked",
        why: exact.why,
        finishedAt: now,
      });
      step.state = "blocked";
      continue;
    }
    await ctx.db.patch(step._id, {
      preview: {
        kind: "exact",
        summary: exact.preview.summary,
        lines: exact.preview.lines,
        effects: exact.preview.effects,
        bindsTo: exact.preview.bindsTo,
      },
    });
    reviewReady = true;
  }
  const done = steps.filter((step) => step.state === "done");
  let state: PlanState;
  if (reviewReady) state = "ready_for_review";
  else if (done.length === steps.length) state = "completed";
  else if (steps.some((step) => step.state === "failed")) state = done.length ? "partially_completed" : "failed";
  else if (steps.some((step) => step.state === "blocked")) state = "blocked";
  else state = done.length ? "partially_completed" : "ready_for_review";
  await ctx.db.patch(plan._id, {
    state,
    // A newly shown exact preview is a material change: it needs its own approval, so the version moves.
    ...(reviewReady
      ? {
          version: plan.version + 1,
          note: "The steps before it are done. Review the exact preview of what's left.",
        }
      : {}),
    runToken: undefined,
    heartbeatAt: undefined,
    remains: done.map((step) => ({
      step: step.key,
      summary: step.result?.summary ?? step.preview.summary,
      reversal: step.reversal,
    })),
    updatedAt: now,
  });
  await planEvent(ctx, plan, "settled", null, { state, done: done.length, steps: steps.length });
  return state;
}

/** Whether the agent a plan came from may still do this: not paused, and the Owner hasn't switched the action off. */
async function agentRefusal(ctx: MutationCtx, company: Doc<"companies">, agent: Agent, catalogAction: string | undefined): Promise<string | null> {
  if (company.pausedAgents.includes(agent)) return "This agent is paused, so its plan stopped. Nothing more was changed.";
  if (!catalogAction) return null;
  const def = actionDef(catalogAction);
  if (!def) return "That action is no longer allowed.";
  const row = await ctx.db
    .query("permissions")
    .withIndex("by_company_action", (q) => q.eq("companyId", company._id).eq("action", catalogAction))
    .unique();
  const level = row?.level ?? initialLevel(def);
  return level === "off" ? "The Owner switched this off for the agent, so it wasn't done." : null;
}

/** Applies one claimed step, all or nothing. Throws planStop (or any error) to roll the step's writes back. */
export async function applyStep(ctx: MutationCtx, planId: Id<"configurationPlans">, stepId: Id<"configurationPlanSteps">, token: string): Promise<void> {
  const plan = await ctx.db.get(planId);
  const step = await ctx.db.get(stepId);
  if (!plan || !step || step.planId !== planId) throw planStop("stopped", "The plan is gone.");
  if (plan.runToken !== token || plan.state !== "running" || step.state !== "running") throw planStop("stopped", "The plan was paused or canceled.");
  const company = (await ctx.db.get(plan.companyId))!;
  const member = step.approvedBy ? await ctx.db.get(step.approvedBy) : null;
  if (!member) throw planStop("blocked", "The person who approved this is no longer in the company.");
  const action = ACTION_BY_ID.get(step.actionId);
  if (!action) throw planStop("blocked", "This is no longer something Selestial does.");
  const actx = asActionCtx(ctx, { company, member, role: member.role as Role }, planOrigin(plan));
  const blocked = authorize(actx, action, step.input);
  if (blocked) throw planStop("blocked", blocked);
  if (plan.origin.kind === "agent_chat") {
    const refusal = await agentRefusal(ctx, company, plan.origin.agent, action.catalogAction);
    if (refusal) throw planStop("blocked", refusal);
  }
  const expected = plan.revisions.find((row) => row.domain === scopeKey(action, step.input));
  if (action.revision && expected && expected.revision !== null && (await action.revision(actx, step.input)) !== expected.revision) {
    throw planStop("blocked", "Someone changed this setup after the plan was approved, so this step wasn't applied over their change. Ask for the rest of the plan again.");
  }
  if (step.preview.kind === "exact") {
    const now = await action.preview!(actx, step.input);
    if (!now.ok) throw planStop("blocked", now.why);
    if (now.preview.bindsTo !== step.preview.bindsTo) throw planStop("blocked", "What this step would change is different from the preview you approved, so it wasn't applied.");
  }
  const result = await action.execute(actx, step.input);
  if (!result.ok) throw planStop("blocked", result.why);
  const verified = action.verify ? await action.verify(actx, step.input, result) : undefined;
  if (verified && !verified.ok) throw planStop("failed", `It was checked after saving and didn't match: ${verified.detail} Nothing of it was kept.`);
  const at = Date.now();
  if (action.revision && expected) {
    const after = await action.revision(actx, step.input);
    await ctx.db.patch(planId, {
      revisions: plan.revisions.map((row) => (row.domain === scopeKey(action, step.input) ? { domain: row.domain, revision: after } : row)),
      heartbeatAt: at,
      updatedAt: at,
    });
  } else {
    await ctx.db.patch(planId, { heartbeatAt: at, updatedAt: at });
  }
  await ctx.db.patch(stepId, {
    state: "done",
    finishedAt: at,
    leaseUntil: undefined,
    why: undefined,
    result: {
      summary: result.summary.slice(0, 300),
      ...(result.link ? { link: result.link } : {}),
      ...(verified ? { verified } : {}),
    },
  });
  await planEvent(ctx, plan, "step_done", member._id, { step: step.key, action: step.actionId, summary: result.summary.slice(0, 200), verified: verified ? verified.ok : null });
}

export type Next = { next: "continue" } | { next: "stop" } | { next: "retry"; delayMs: number };

/** Records why a claimed step didn't apply. Its writes were already rolled back with it. */
export async function recordOutcome(ctx: MutationCtx, planId: Id<"configurationPlans">, stepId: Id<"configurationPlanSteps">, token: string, kind: string, why: string): Promise<Next> {
  const plan = await ctx.db.get(planId);
  const step = await ctx.db.get(stepId);
  if (!plan || !step || step.state !== "running") return { next: "stop" };
  const now = Date.now();
  const current = plan.runToken === token && STOPPABLE.includes(plan.state);
  if (kind === "stopped" || !current) {
    await ctx.db.patch(stepId, {
      state: plan.state === "canceled" ? "canceled" : "approved",
      leaseUntil: undefined,
      attempts: Math.max(0, step.attempts - 1),
    });
    return { next: "stop" };
  }
  if (kind === "blocked" || kind === "failed") {
    await ctx.db.patch(stepId, {
      state: kind,
      why: why.slice(0, 500),
      finishedAt: now,
      leaseUntil: undefined,
    });
    await planEvent(ctx, plan, "step_stopped", null, { step: step.key, action: step.actionId, state: kind, why: why.slice(0, 300) });
    return { next: "continue" };
  }
  if (step.attempts < MAX_ATTEMPTS) {
    await ctx.db.patch(stepId, {
      state: "approved",
      leaseUntil: undefined,
      why: "Retrying after an error inside Selestial.",
    });
    await ctx.db.patch(planId, { heartbeatAt: now, updatedAt: now });
    return { next: "retry", delayMs: 1000 * 2 ** step.attempts };
  }
  await ctx.db.patch(stepId, {
    state: "failed",
    why: `This step failed inside Selestial ${MAX_ATTEMPTS} times; nothing of it was applied.`,
    finishedAt: now,
    leaseUntil: undefined,
  });
  await planEvent(ctx, plan, "step_stopped", null, { step: step.key, action: step.actionId, state: "failed", why: why.slice(0, 300), attempts: step.attempts });
  return { next: "continue" };
}

// ── Pausing, resuming, canceling ─────────────────────────────────────────────────────────────────

function mayManage(plan: Plan, who: Member): boolean {
  return plan.requestedBy === who.member._id || plan.approval?.memberId === who.member._id || roleAtLeast(who.role, "manager");
}

export async function pausePlan(ctx: MutationCtx, who: Member, planId: Id<"configurationPlans">): Promise<void> {
  const plan = await ctx.db.get(planId);
  if (!plan || plan.companyId !== who.company._id) throw planError("That plan isn't in this company.");
  if (!mayManage(plan, who)) throw planError("Only the person who asked, the approver, or an Owner or Manager can pause this plan.");
  if (!STOPPABLE.includes(plan.state)) throw planError("This plan isn't running.");
  await ctx.db.patch(planId, {
    state: "paused",
    runToken: undefined,
    heartbeatAt: undefined,
    updatedAt: Date.now(),
    note: "Paused. A step that had already started finishes or is put back; nothing else runs until it's resumed.",
  });
  await planEvent(ctx, plan, "paused", who.member._id, {});
}

export async function resumePlan(ctx: MutationCtx, who: Member & { support: unknown }, planId: Id<"configurationPlans">): Promise<{ token: string }> {
  const plan = await ctx.db.get(planId);
  if (!plan || plan.companyId !== who.company._id) throw planError("That plan isn't in this company.");
  if (who.support) throw planError("Selestial Support can't resume a company's plan.");
  if (!roleAtLeast(who.role, "manager")) throw planError("Only Owners and Managers can resume a plan.");
  if (plan.state !== "paused") throw planError("This plan isn't paused.");
  const at = Date.now();
  const token = newToken(at);
  await ctx.db.patch(planId, {
    state: "approved",
    runToken: token,
    heartbeatAt: at,
    updatedAt: at,
    note: undefined,
  });
  await planEvent(ctx, plan, "resumed", who.member._id, {});
  return { token };
}

export async function cancelPlan(ctx: MutationCtx, who: Member, planId: Id<"configurationPlans">): Promise<{ remains: NonNullable<Plan["remains"]> }> {
  const plan = await ctx.db.get(planId);
  if (!plan || plan.companyId !== who.company._id) throw planError("That plan isn't in this company.");
  if (!mayManage(plan, who)) throw planError("Only the person who asked, the approver, or an Owner or Manager can cancel this plan.");
  if (FINAL.includes(plan.state)) throw planError(`This plan is already ${plan.state}.`);
  const now = Date.now();
  const steps = await stepsOf(ctx, planId);
  for (const step of steps) if (step.state === "proposed" || step.state === "approved") await ctx.db.patch(step._id, { state: "canceled", finishedAt: now });
  // A step mid-apply sees the plan canceled and is rolled back and marked canceled (recordOutcome).
  const remains = steps
    .filter((step) => step.state === "done")
    .map((step) => ({
      step: step.key,
      summary: step.result?.summary ?? step.preview.summary,
      reversal: step.reversal,
    }));
  await ctx.db.patch(planId, {
    state: "canceled",
    runToken: undefined,
    heartbeatAt: undefined,
    remains,
    updatedAt: now,
    note: remains.length ? "Canceled. The steps already done stay in effect; each says how to undo it." : "Canceled before anything changed.",
  });
  await planEvent(ctx, plan, "canceled", who.member._id, { done: remains.length });
  return { remains };
}

/**
 * Plans left waiting for a person's review or answer for IDLE_MS are canceled: the records they were prepared from have
 * likely moved, and an old card shouldn't stay one click from changing setup. Steps already done stay in effect.
 */
export async function expireIdle(ctx: MutationCtx, now = Date.now()): Promise<number> {
  let expired = 0;
  for (const state of ["needs_information", "ready_for_review"] as const) {
    const idle = await ctx.db
      .query("configurationPlans")
      .withIndex("by_state_updated", (q) => q.eq("state", state).lt("updatedAt", now - IDLE_MS))
      .take(25);
    for (const plan of idle) {
      const steps = await stepsOf(ctx, plan._id);
      for (const step of steps) if (step.state === "proposed" || step.state === "approved") await ctx.db.patch(step._id, { state: "canceled", finishedAt: now });
      const remains = steps.filter((step) => step.state === "done").map((step) => ({ step: step.key, summary: step.result?.summary ?? step.preview.summary, reversal: step.reversal }));
      await ctx.db.patch(plan._id, {
        state: "canceled",
        remains,
        updatedAt: now,
        note: `Closed after ${Math.round(IDLE_MS / (24 * 60 * 60_000))} days without a decision, so nothing more of it will run. Ask again for a fresh plan.${remains.length ? " The steps already done stay in effect." : ""}`,
      });
      await planEvent(ctx, plan, "expired", null, { state, done: remains.length });
      expired += 1;
    }
  }
  return expired;
}

/** Plans whose executor stopped answering: put a lapsed step back (or fail it after its tries) and start again. */
export async function recoverStalled(ctx: MutationCtx, now = Date.now()): Promise<{ planId: Id<"configurationPlans">; token: string }[]> {
  const restarted: { planId: Id<"configurationPlans">; token: string }[] = [];
  for (const state of STOPPABLE) {
    const stalled = await ctx.db
      .query("configurationPlans")
      .withIndex("by_state_heartbeat", (q) => q.eq("state", state).lt("heartbeatAt", now - STALL_MS))
      .take(25);
    for (const plan of stalled) {
      for (const step of await stepsOf(ctx, plan._id)) {
        if (step.state !== "running" || (step.leaseUntil ?? 0) > now) continue;
        // The step's own transaction either committed (it would read done) or rolled back: running again is safe.
        if (step.attempts >= MAX_ATTEMPTS)
          await ctx.db.patch(step._id, {
            state: "failed",
            why: `This step stopped answering ${MAX_ATTEMPTS} times; nothing of it was applied.`,
            finishedAt: now,
            leaseUntil: undefined,
          });
        else
          await ctx.db.patch(step._id, {
            state: "approved",
            leaseUntil: undefined,
          });
      }
      const token = newToken(now);
      await ctx.db.patch(plan._id, {
        runToken: token,
        heartbeatAt: now,
        updatedAt: now,
      });
      restarted.push({ planId: plan._id, token });
    }
  }
  return restarted;
}
