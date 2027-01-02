/**
 * One piece of AI work, from asking to settled charge.
 *
 *   open      (a mutation, in the request that asks for the work) checks release, plan, the work's price
 *             and the company's spending controls, and records the execution. The caller has already
 *             checked the person's role and the work's own prerequisites.
 *   reserve   (an action, reserve.ts) has Autumn hold the credits atomically with an expiring lock.
 *   run       the caller does the work and saves its output.
 *   finish    (a mutation) records how many units were completed. Completed units are confirmed once;
 *             nothing completed means the hold is released. Settlement is retried on its own, so a
 *             failed settlement never repeats the work or anything the work did.
 *
 * Nothing is charged for work that did not complete. A lock that is never finalized expires and Autumn
 * returns the credits; Selestial never sets a lock without an expiry.
 */
import { deniedWords } from "../aiBudget/policy";
import { hasRoom } from "../aiBudget/ledger";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { accountFor, agentVerdict, featureVerdict, platformVerdict, pricing, verifiedPlan } from "./access";
import { returnAllowance, takeRecruiterSetupAllowance } from "./allowance";
import type { AgentId, PlanFeature } from "./catalog";
import type { Task, Variant } from "./rateCards";
import type { Block } from "./schema";

const MINUTE = 60_000;

/** How long Autumn holds credits for each kind of work before returning them unasked. */
export const HOLD_MS: Record<Task, number> = {
  chat_response_standard: 15 * MINUTE,
  chat_response_advanced: 15 * MINUTE,
  hiring_message_reading: 5 * MINUTE,
  image_generation: 30 * MINUTE,
  image_edit: 30 * MINUTE,
  video_generation: 3 * 60 * MINUTE,
  applicant_evaluation: 10 * MINUTE,
  follow_up_draft: 10 * MINUTE,
  dispatch_exception_analysis: 10 * MINUTE,
  retention_assessment: 10 * MINUTE,
  quality_review: 15 * MINUTE,
  agreement_draft: 15 * MINUTE,
  campaign_generation: 60 * MINUTE,
  research_brief: 15 * MINUTE,
  sales_message_reading: 5 * MINUTE,
  /** Up to three drafts, each with the drafter's own retries. */
  hiring_reply_draft: 10 * MINUTE,
  care_message_reading: 5 * MINUTE,
  knowledge_document_draft: 30 * MINUTE,
  knowledge_page_reading: 30 * MINUTE,
  knowledge_preview_answer: 15 * MINUTE,
  knowledge_transcription: 30 * MINUTE,
  applicant_document_reading: 10 * MINUTE,
  prospector_account_research: 10 * MINUTE,
  prospector_email_lookup: 10 * MINUTE,
  prospector_email_verification: 10 * MINUTE,
  prospector_message_draft: 10 * MINUTE,
  prospector_reply_reading: 10 * MINUTE,
  walkthrough_reading: 10 * MINUTE,
  inbox_reply_assist: 5 * MINUTE,
  // An agent run is capped at 8 minutes (intelligence/router.ts level 4); the hold outlasts it with room to settle.
  agent_run: 15 * MINUTE,
  // A finished ad waits for its clips, its voice and its render. Longer than all of their own limits together.
  layout_ad: 3 * 60 * MINUTE,
  static_ad: 3 * 60 * MINUTE,
  carousel_ad: 3 * 60 * MINUTE,
  before_after_ad: 3 * 60 * MINUTE,
  animated_ad: 3 * 60 * MINUTE,
  narrated_ad: 6 * 60 * MINUTE,
  presenter_ad: 3 * 60 * MINUTE,
  cinematic_ad: 6 * 60 * MINUTE,
};

/** Work that uses credits but no AI provider: an address looked up in Hunter, an ad put together by Selestial's own renderer. */
const WITHOUT_AI: ReadonlySet<Task> = new Set<Task>(["prospector_email_lookup", "prospector_email_verification", "layout_ad", "before_after_ad"]);

export type Opened = { ok: true; executionId: Id<"aiExecutions">; credits: number; repeated: boolean } | { ok: false; block: Block; message: string };

export async function openExecution(
  ctx: MutationCtx,
  input: {
    company: Doc<"companies">;
    key: string;
    /** The agent whose work this is; "chat" for Company Chat's own answers. */
    agent: AgentId | "chat" | "studio" | "services" | "knowledge";
    /** A plan feature the work also needs, such as Creative Studio. */
    feature?: PlanFeature;
    task: Task;
    units: number;
    autonomous: boolean;
    memberId?: Id<"members">;
    /** An Owner already approved going over the approval threshold for this exact work. */
    authorized?: boolean;
    source?: { table: string; id: string };
    /** How it started. Defaults to "automatic" for autonomous work and "member" otherwise. */
    origin?: "chat" | "member" | "automatic";
    /** Where its output can be opened. */
    link?: { label: string; path: string };
    /** The media setup, so the price matches exactly what will be made. */
    variant?: Variant;
    /** A Selestial-paid allowance that may pay for this work instead of credits (lib/billing/allowance.ts). */
    allowance?: "recruiter_setup";
    /**
     * Prospector's own credits pay for it (lib/prospector/wallet/ledger.ts), so none of the plan's are held or charged. It is still one piece of
     * work here, under the same plan check and the Owner's limits for one piece of work, at the price it has there.
     */
    wallet?: { credits: number; policyVersion: string };
  },
): Promise<Opened> {
  const existing = await ctx.db
    .query("aiExecutions")
    .withIndex("by_company_key", (q) => q.eq("companyId", input.company._id).eq("key", input.key))
    .first();
  if (existing) return existing.block ? { ok: false, block: existing.block, message: existing.message ?? "" } : { ok: true, executionId: existing._id, credits: existing.credits, repeated: true };

  const price = pricing(input.task, input.units, input.variant);
  if (!price.ok) return price;
  const account = await accountFor(ctx, input.company._id, price.env);
  // Before the first sync there is no copy of Autumn's record yet: the reservation fetches it and decides.
  const knowsPlan = account !== null || verifiedPlan(input.company) !== null;
  for (const verdict of [input.agent === "chat" || input.agent === "studio" || input.agent === "services" || input.agent === "knowledge" ? null : agentVerdict(input.company, input.agent), input.feature ? featureVerdict(input.company, input.feature) : null]) {
    if (verdict && !verdict.ok && (verdict.block !== "plan" || knowsPlan)) return verdict;
  }
  if (knowsPlan && (input.agent === "chat" || input.agent === "studio" || input.agent === "services" || input.agent === "knowledge")) {
    const verdict = platformVerdict(input.company, input.agent);
    if (!verdict.ok) return verdict;
  }

  // The month's AI ceiling, before any credit is held (lib/aiBudget/ledger.ts). It is asked again for the exact work before
  // each provider call; this only saves someone a hold and a wait for work that can't start.
  if (!WITHOUT_AI.has(input.task)) {
    const room = await hasRoom(ctx, input.company._id, Date.now());
    if (!room.ok) return { ok: false, block: "ai_limit", message: deniedWords(room.reason, Date.now()) };
  }

  // The free initial Recruiter setup: no credits are held or charged, so credit limits do not apply; the work is
  // recorded as the allowance's. Release and plan were checked above.
  const now = Date.now();
  if (input.allowance === "recruiter_setup") {
    const free = await takeRecruiterSetupAllowance(ctx, { company: input.company, env: price.env, task: input.task, now });
    if (free.ok) {
      const executionId = await ctx.db.insert("aiExecutions", {
        companyId: input.company._id,
        env: price.env,
        key: input.key,
        agent: input.agent,
        feature: input.feature,
        task: input.task,
        units: input.units,
        rateCardVersion: price.card.version,
        rate: 0,
        credits: 0,
        autonomous: input.autonomous,
        memberId: input.memberId,
        // Nothing to hold: the reservation step finds it reserved and asks billing nothing.
        state: "reserved",
        lockAttempts: 0,
        lockExpiresAt: now + HOLD_MS[input.task],
        settlement: "none",
        settleAttempts: 0,
        source: input.source,
        origin: input.origin ?? (input.autonomous ? "automatic" : "member"),
        link: input.link,
        variant: input.variant,
        allowance: "recruiter_setup",
        history: [{ at: now, kind: "allowance", credits: 0, note: `Free initial Recruiter setup (${free.used} of ${free.cap}). It would have cost ${price.credits} credits on rate card ${price.card.version}; no credits are used.` }],
        createdAt: now,
        updatedAt: now,
      });
      return { ok: true, executionId, credits: 0, repeated: false };
    }
  }
  const controls = account?.controls;
  // Hard limits first: nothing over them runs, approved or not.
  const asked = input.wallet?.credits ?? price.credits;
  if (controls?.maxPerExecution !== undefined && asked > controls.maxPerExecution) {
    return { ok: false, block: "budget", message: `This needs ${asked} credits, more than the ${controls.maxPerExecution}-credit maximum for one piece of work. Nothing was started. The Owner can raise the maximum in Plan & Usage.` };
  }
  const threshold = controls?.approvalThreshold ?? controls?.perRunLimit;
  if (threshold !== undefined && asked > threshold && !input.authorized) {
    return { ok: false, block: "needs_authorization", message: `This needs ${asked} credits, above the ${threshold}-credit approval threshold. The Owner can raise the threshold in Plan & Usage.` };
  }
  if (input.wallet) {
    const executionId = await ctx.db.insert("aiExecutions", {
      companyId: input.company._id,
      env: price.env,
      key: input.key,
      agent: input.agent,
      feature: input.feature,
      task: input.task,
      units: input.units,
      rateCardVersion: price.card.version,
      rate: 0,
      credits: 0,
      autonomous: input.autonomous,
      memberId: input.memberId,
      // Nothing of the plan's to hold: the reservation step finds it reserved and asks billing nothing.
      state: "reserved",
      lockAttempts: 0,
      lockExpiresAt: now + HOLD_MS[input.task],
      settlement: "none",
      settleAttempts: 0,
      source: input.source,
      origin: input.origin ?? (input.autonomous ? "automatic" : "member"),
      link: input.link,
      variant: input.variant,
      allowance: "prospector_wallet",
      history: [{ at: now, kind: "allowance", credits: 0, note: `Paid with ${input.wallet.credits} Prospector credits on ${input.wallet.policyVersion}. None of the plan's credits are used.` }],
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true, executionId, credits: input.wallet.credits, repeated: false };
  }
  const budget = controls?.agentBudgets?.[input.agent];
  if (budget !== undefined) {
    const spent = await monthSpend(ctx, input.company._id, Date.now(), (row) => row.agent === input.agent);
    if (spent + price.credits > budget) return { ok: false, block: "budget", message: `This agent has used ${spent} of its ${budget}-credit monthly budget. Its AI work is paused until next month or until the Owner raises the budget; everything else keeps working.` };
  }
  if (input.autonomous && controls?.autonomousMonthly !== undefined) {
    const spent = await autonomousSpend(ctx, input.company._id, Date.now());
    if (spent + price.credits > controls.autonomousMonthly) return { ok: false, block: "budget", message: `Work no one asked for has used ${spent} of this month's ${controls.autonomousMonthly}-credit budget. It is paused until next month or until the Owner raises the budget.` };
  }

  const executionId = await ctx.db.insert("aiExecutions", {
    companyId: input.company._id,
    env: price.env,
    key: input.key,
    agent: input.agent,
    feature: input.feature,
    task: input.task,
    units: input.units,
    rateCardVersion: price.card.version,
    rate: price.rate,
    credits: price.credits,
    autonomous: input.autonomous,
    memberId: input.memberId,
    state: "pending",
    lockAttempts: 0,
    settlement: "none",
    settleAttempts: 0,
    source: input.source,
    origin: input.origin ?? (input.autonomous ? "automatic" : "member"),
    link: input.link,
    variant: input.variant,
    history: [{ at: now, kind: "estimated", credits: price.credits, note: `${input.units} × ${price.rate} credits on rate card ${price.card.version}` }],
    createdAt: now,
    updatedAt: now,
  });
  return { ok: true, executionId, credits: price.credits, repeated: false };
}

/** How often one piece of work may be paid for afresh after an attempt that ended with nothing to show. */
const FRESH_TRIES = 5;

/** How long billing is given to answer a request for credits before the request counts as lost. */
export const ANSWER_MS = 2 * MINUTE;
/** An attempt that ended with nothing to show for it, and nothing charged. */
const CAME_TO_NOTHING: readonly Doc<"aiExecutions">["state"][] = ["failed", "canceled", "expired", "paused"];

/** Work that held credits and never reported back: Autumn gives them back when the hold ends, so nothing is charged for it. */
export async function endLapsedHold(ctx: MutationCtx, row: Doc<"aiExecutions">, now: number): Promise<void> {
  if (row.allowance) {
    // Free setup work: nothing was held, and its allowance unit is given back.
    await ctx.db.patch(row._id, { state: "expired", settlement: "none", charged: 0, updatedAt: now });
    await returnAllowance(ctx, row, now);
    await noteExecution(ctx, row._id, { kind: "expired", credits: 0, note: row.allowance === "prospector_wallet" ? "The work never reported back. Prospector's own receipt says what became of its credits." : "The work never reported back, so this free setup answer was given back." });
    return;
  }
  await ctx.db.patch(row._id, { state: "expired", settlement: "released", charged: 0, settleProblem: "The work did not finish before its hold expired; the credits went back.", updatedAt: now });
  await noteExecution(ctx, row._id, { kind: "expired", credits: 0, note: "The work never reported back, so the hold expired and its credits went back." });
}

/** A request for credits whose answer never came back: the hold it may have made is released. */
export async function endUnansweredHold(ctx: MutationCtx, row: Doc<"aiExecutions">, now: number): Promise<void> {
  await ctx.db.patch(row._id, { state: "paused", block: "billing_unavailable", message: "The credit hold was not confirmed in time. Nothing was charged.", settlement: "pending_release", nextSettleAt: now, charged: 0, updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.billing.settle, { executionId: row._id });
}

/**
 * Opens the execution for work that is tried again after its job was lost or its provider failed. An attempt that ended
 * with nothing (failed, canceled, never given its credits, or its hold ran out) isn't an answer, so the next one gets a
 * charge of its own; asked under the same key it used to read as "already done", and the reading was never made. An
 * attempt whose credits are still held is handed back to go on with, and one that completed is `done`: never read, or
 * paid for, twice. A hold that has run out since is ended here: read under it, the answer could no longer be charged.
 */
export async function openRetry(ctx: MutationCtx, input: Parameters<typeof openExecution>[1]): Promise<(Extract<Opened, { ok: true }> & { done: boolean }) | Extract<Opened, { ok: false }>> {
  let key = input.key;
  for (let attempt = 1; attempt <= FRESH_TRIES; attempt += 1) {
    const earlier = await ctx.db
      .query("aiExecutions")
      .withIndex("by_company_key", (q) => q.eq("companyId", input.company._id).eq("key", key))
      .first();
    if (!earlier) break;
    const now = Date.now();
    if (earlier.state === "reserved" && (earlier.lockExpiresAt ?? 0) <= now) await endLapsedHold(ctx, earlier, now);
    else if (earlier.state === "reserving" && earlier.updatedAt < now - ANSWER_MS) await endUnansweredHold(ctx, earlier, now);
    else if (!CAME_TO_NOTHING.includes(earlier.state)) break;
    key = `${input.key}:again${attempt}`;
  }
  const opened = await openExecution(ctx, { ...input, key });
  if (!opened.ok) return opened;
  return { ...opened, done: opened.repeated && (await ctx.db.get(opened.executionId))?.state === "completed" };
}

/**
 * Pays for finished work from the free initial Recruiter setup instead of credits, when it turned out to be setup
 * work only once it ended (a run in Recruiter's own chat: lib/billing/allowance.ts). Takes one unit if one is left;
 * the credit hold is released, nothing is charged, and the row is marked as the allowance's with what it would have
 * cost. Returns false, changing nothing, when the allowance does not apply or is used up: the work is then charged.
 */
export async function payWithSetupAllowance(ctx: MutationCtx, executionId: Id<"aiExecutions">): Promise<boolean> {
  const execution = await ctx.db.get(executionId);
  if (!execution || execution.allowance || execution.state !== "reserved") return false;
  const company = await ctx.db.get(execution.companyId);
  if (!company) return false;
  const now = Date.now();
  const free = await takeRecruiterSetupAllowance(ctx, { company, env: execution.env, task: execution.task, now });
  if (!free.ok) return false;
  await ctx.db.patch(executionId, {
    state: "completed",
    completedUnits: execution.units,
    rate: 0,
    credits: 0,
    charged: 0,
    allowance: "recruiter_setup",
    settlement: execution.lockId ? "pending_release" : "none",
    nextSettleAt: now,
    updatedAt: now,
  });
  await noteExecution(ctx, executionId, { kind: "allowance", credits: 0, note: `Setup work in Recruiter's chat, paid by the free initial Recruiter setup (${free.used} of ${free.cap}). It would have cost ${execution.credits} credits; the hold is released and nothing is charged.` });
  if (execution.lockId) await ctx.scheduler.runAfter(0, internal.billing.settle, { executionId });
  return true;
}

/** Adds one step to an execution's charge history. */
export async function noteExecution(ctx: MutationCtx, executionId: Id<"aiExecutions">, step: { kind: string; credits?: number; note?: string }): Promise<void> {
  const row = await ctx.db.get(executionId);
  if (!row) return;
  await ctx.db.patch(executionId, { history: [...(row.history ?? []), { at: Date.now(), ...step }].slice(-20) });
}

/**
 * Credits held or charged this calendar month (UTC) by the executions `which` selects. Work that was opened
 * and has not held its credits yet counts at its estimate, so several pieces opened together cannot each
 * pass a budget only the first of them fits in. Work that never starts is canceled and stops counting.
 */
export async function monthSpend(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">, now: number, which: (row: Doc<"aiExecutions">) => boolean): Promise<number> {
  const date = new Date(now);
  const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const rows = await ctx.db
    .query("aiExecutions")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", monthStart))
    .take(5000);
  return rows.filter(which).reduce((sum, row) => sum + (row.state === "completed" ? (row.charged ?? 0) : row.state === "reserved" || row.state === "reserving" || row.state === "pending" ? row.credits : 0), 0);
}

/** Credits held or charged this calendar month (UTC) for autonomous work. */
export function autonomousSpend(ctx: MutationCtx, companyId: Id<"companies">, now: number): Promise<number> {
  return monthSpend(ctx, companyId, now, (row) => row.autonomous);
}

/**
 * Records how the work ended. `completedUnits` are charged at the rate stored when the work was priced;
 * zero completed units releases the hold. Safe to call more than once: only the first call counts.
 */
export async function finishExecution(ctx: MutationCtx, executionId: Id<"aiExecutions">, outcome: { completedUnits: number } | { ended: "failed" | "canceled" }): Promise<void> {
  const execution = await ctx.db.get(executionId);
  if (!execution) return;
  const now = Date.now();
  if (execution.allowance && execution.state === "reserved") {
    // Paid by an allowance: nothing was held, so there is nothing to settle. A failed answer gives its unit back.
    const completed = "completedUnits" in outcome ? Math.max(0, Math.min(execution.units, Math.floor(outcome.completedUnits))) : 0;
    await ctx.db.patch(executionId, { state: completed > 0 ? "completed" : "ended" in outcome ? outcome.ended : "failed", completedUnits: completed, charged: 0, settlement: "none", updatedAt: now });
    if (completed === 0) await returnAllowance(ctx, execution, now);
    if (execution.allowance === "prospector_wallet") return noteExecution(ctx, executionId, { kind: completed > 0 ? "completed" : "ended" in outcome ? outcome.ended : "failed", credits: 0, note: "None of the plan's credits were used. Prospector's own receipt says what it cost." });
    await noteExecution(ctx, executionId, completed > 0 ? { kind: "completed", credits: 0, note: "Completed under the free initial Recruiter setup. No credits were charged." } : { kind: "ended" in outcome ? outcome.ended : "failed", credits: 0, note: "Nothing was completed, so this free setup answer was given back." });
    return;
  }
  if (execution.state === "reserved" || execution.state === "reserving") {
    // Work only runs after its hold is confirmed; an unconfirmed hold is always released.
    const completed = "completedUnits" in outcome && execution.state === "reserved" ? Math.max(0, Math.min(execution.units, Math.floor(outcome.completedUnits))) : 0;
    if (completed > 0) {
      await ctx.db.patch(executionId, { state: "completed", completedUnits: completed, charged: completed * execution.rate, settlement: "pending_confirm", nextSettleAt: now, updatedAt: now });
      await noteExecution(ctx, executionId, { kind: "completed", credits: completed * execution.rate, note: completed < execution.units ? `${completed} of ${execution.units} units completed; only those are charged and the rest is released.` : undefined });
    } else {
      await ctx.db.patch(executionId, { state: "ended" in outcome ? outcome.ended : "failed", completedUnits: 0, charged: 0, settlement: execution.lockId ? "pending_release" : "none", nextSettleAt: now, updatedAt: now });
      await noteExecution(ctx, executionId, { kind: "ended" in outcome ? outcome.ended : "failed", credits: 0, note: "Nothing was completed, so the hold is released and nothing is charged." });
    }
    if (execution.lockId) await ctx.scheduler.runAfter(0, internal.billing.settle, { executionId });
    return;
  }
  if (execution.state === "pending") {
    await ctx.db.patch(executionId, { state: "ended" in outcome ? outcome.ended : "failed", charged: 0, updatedAt: now });
    await noteExecution(ctx, executionId, { kind: "ended" in outcome ? outcome.ended : "failed", credits: 0, note: "Ended before any credits were held." });
  }
}
