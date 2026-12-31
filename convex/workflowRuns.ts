/**
 * The background work of the company's own workflows (lib/workflows/custom/runner.ts): a run's next look, the AI part
 * of a message, the sweep for a run whose moment passed, and holding, resuming or stopping many records at once.
 * Nothing here is public: people act through workflowStudio.ts.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";
import { finishExecution, openExecution } from "./lib/billing/executions";
import { reserveExecution } from "./lib/billing/reserve";
import { aiTextProblem, MESSAGE_SPECS } from "./lib/workflows/messageDesign";
import { messageWriter, type WriteInput, type WritingAgent } from "./lib/workflows/messageWriter";
import { actionOf } from "./lib/workflows/custom/catalog";
import { writingFor } from "./lib/workflows/custom/effects";
import { loadRecord } from "./lib/workflows/custom/records";
import { hold, look, resume, wrote } from "./lib/workflows/custom/runner";
import { WRITING_TASK, writingKey } from "./lib/workflows/custom/results";
import { count, finish, revisionOf } from "./lib/workflows/custom/runs";
import { stepById } from "./lib/workflows/custom/types";

const BATCH = 50;

/** A run's own appointment. One for an earlier moment than the run's latest does nothing. */
export const tick = internalMutation({
  args: { runId: v.id("customWorkflowRuns"), epoch: v.number() },
  handler: async (ctx, args) => {
    await look(ctx, args.runId, args.epoch);
    return null;
  },
});

/** Something happened to a record the run listens to. */
export const poke = internalMutation({
  args: { runId: v.id("customWorkflowRuns") },
  handler: async (ctx, args) => {
    await look(ctx, args.runId);
    return null;
  },
});

/** Runs whose moment passed and nobody came: a lost job, a deploy, a step that threw. Each is looked at in its own transaction. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const late = await ctx.db
      .query("customWorkflowRuns")
      .withIndex("by_status_next", (q) => q.eq("status", "active").gt("nextAt", 0).lt("nextAt", Date.now() - 2 * 60_000))
      .take(200);
    for (const run of late) await ctx.scheduler.runAfter(0, internal.workflowRuns.poke, { runId: run._id });
    return late.length;
  },
});

/** Holds, resumes or ends every run inside a workflow, a batch at a time. What they may do is already decided by the workflow's own state. */
export const applyToRuns = internalMutation({
  args: { workflowId: v.id("customWorkflows"), change: v.union(v.literal("hold"), v.literal("resume"), v.literal("stop")), words: v.string(), by: v.optional(v.id("members")), after: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const workflow = await ctx.db.get(args.workflowId);
    // Changed again since: the newer choice is the one that counts.
    if (!workflow || (args.change === "hold" && workflow.state !== "held") || (args.change === "resume" && workflow.state === "held") || (args.change === "stop" && workflow.state !== "stopped" && workflow.state !== "deleted")) return 0;
    const statuses = args.change === "hold" ? (["active"] as const) : args.change === "resume" ? (["held"] as const) : (["active", "held", "needs_person"] as const);
    let done = 0;
    for (const status of statuses) {
      const rows = await ctx.db
        .query("customWorkflowRuns")
        .withIndex("by_workflow_status", (q) => q.eq("workflowId", args.workflowId).eq("status", status))
        // A record a person put on hold by itself stays there until they resume it.
        .filter((q) => (args.change === "resume" ? q.neq(q.field("heldAlone"), true) : true))
        .take(BATCH);
      for (const run of rows) {
        if (done >= BATCH) break;
        if (args.change === "hold") await hold(ctx, run, args.words);
        else if (args.change === "stop") await finish(ctx, run, "stopped", args.words, args.by);
        else await resume(ctx, run);
        done += 1;
      }
    }
    if (done > 0) await ctx.scheduler.runAfter(0, internal.workflowRuns.applyToRuns, args);
    return done;
  },
});

// ── The AI part of a message ───────────────────────────────────────────────────────────────────────

/** What the writer is given for one step of one run: approved facts and the owner's own words. Null: nothing is to be written any more. */
export const writeInput = internalQuery({
  args: { runId: v.id("customWorkflowRuns"), opKey: v.string() },
  handler: async (ctx, args): Promise<{ companyId: Id<"companies">; agent: WritingAgent; input: WriteInput; approved: string } | null> => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "active" || run.doing !== "writing" || run.pending?.opKey !== args.opKey) return null;
    const company = await ctx.db.get(run.companyId);
    const revision = await revisionOf(ctx, run.workflowId, run.revision);
    const step = revision ? stepById(revision.definition, run.pending.stepId) : undefined;
    const action = step?.kind === "action" ? actionOf(step.action) : undefined;
    if (!company || step?.kind !== "action" || !action) return null;
    const loaded = await loadRecord(ctx, company, run.record.kind, run.record.id, run.startedAt);
    const writing = loaded ? await writingFor(ctx, company, step, action, loaded) : null;
    return writing ? { companyId: company._id, ...writing } : null;
  },
});

export const openWriting = internalMutation({
  args: { runId: v.id("customWorkflowRuns"), opKey: v.string(), agent: v.union(v.literal("recruiter"), v.literal("sales"), v.literal("customer-care"), v.literal("retention")) },
  handler: async (ctx, args): Promise<{ executionId: Id<"aiExecutions"> | null; why: string }> => {
    const run = await ctx.db.get(args.runId);
    const company = run ? await ctx.db.get(run.companyId) : null;
    if (!run || !company) return { executionId: null, why: "The workflow run is gone." };
    const opened = await openExecution(ctx, {
      company,
      key: writingKey(run._id, args.opKey),
      agent: args.agent,
      task: "follow_up_draft",
      units: 1,
      autonomous: true,
      origin: "automatic",
      link: { label: "Workflow", path: `/app/workflows/${run.workflowId}?run=${run._id}` },
    });
    if (!opened.ok) return { executionId: null, why: opened.block === "not_approved" ? "AI writing has no approved credit price yet." : opened.message || "AI writing can't be charged right now." };
    return opened.repeated ? { executionId: null, why: "This message was already written." } : { executionId: opened.executionId, why: "" };
  },
});

/** Settles what was written: the step goes on with it, or with the owner's fallback words. Charged only when AI's words are used. */
export const settleWriting = internalMutation({
  args: { runId: v.id("customWorkflowRuns"), opKey: v.string(), executionId: v.optional(v.id("aiExecutions")), written: v.optional(v.object({ line: v.optional(v.string()), body: v.optional(v.string()) })), byModel: v.boolean(), why: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<null> => {
    const run = await ctx.db.get(args.runId);
    const used = run ? await wrote(ctx, run, args.opKey, { written: args.written ?? null, why: args.why, executionId: args.executionId }) : false;
    const charged = args.executionId && used && args.byModel ? await ctx.db.get(args.executionId) : null;
    // Work a free allowance paid for keeps what it would have cost, which the company never spent.
    if (run && charged && !charged.allowance && charged.credits) await count(ctx, run._id, "credits", charged.credits);
    if (args.executionId) await finishExecution(ctx, args.executionId, used && args.byModel ? { completedUnits: 1 } : { ended: "failed" });
    return null;
  },
});

export const write = internalAction({
  args: { runId: v.id("customWorkflowRuns"), opKey: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const loaded = await ctx.runQuery(internal.workflowRuns.writeInput, args);
    if (!loaded) return null;
    const without = (why: string, executionId?: Id<"aiExecutions">): Promise<null> => ctx.runMutation(internal.workflowRuns.settleWriting, { ...args, ...(executionId ? { executionId } : {}), byModel: false, why });
    const meter = usageMeter(paidAi(ctx, { payer: { companyId: loaded.companyId }, agent: loaded.agent, what: WRITING_TASK }));
    const writer = messageWriter(loaded.agent, meter);
    if (!writer) return without("AI writing isn't set up for this agent yet.");
    const opened = await ctx.runMutation(internal.workflowRuns.openWriting, { ...args, agent: loaded.agent });
    if (!opened.executionId) return without(opened.why);
    const executionId = opened.executionId;
    const held = await reserveExecution(ctx, executionId);
    if (!held.ok) return without("Credits for AI writing could not be reserved.", executionId);
    let written: Awaited<ReturnType<typeof writer.write>>;
    try {
      written = await writer.write(loaded.input);
    } catch {
      written = { text: null, why: "AI didn't answer in time.", byModel: false };
    }
    await recordMeter(ctx, meter, { agent: loaded.agent, task: WRITING_TASK, executionId });
    // Code decides whether the words may be used: no invented price, link, promise or fact (lib/workflows/messageDesign.ts).
    const problem = written.text ? aiTextProblem(written.text, MESSAGE_SPECS[loaded.input.kind], loaded.input.part, loaded.approved, loaded.input.company) : (written.why ?? "AI wrote nothing usable.");
    if (!written.text || problem) return without(problem ?? "AI wrote nothing usable.", executionId);
    await ctx.runMutation(internal.workflowRuns.settleWriting, { ...args, executionId, written: { [loaded.input.part]: written.text.trim() }, byModel: written.byModel, why: null });
    return null;
  },
});
