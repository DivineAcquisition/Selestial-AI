/**
 * Starting a run of the Sales workflow. A run is a row first (queued), so it survives a restart and can
 * be found, retried or shown; the work itself is convex/salesAgent.ts. `key` names the event that
 * started it, so the same inquiry, reply or reminder never starts two.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Trigger } from "./agentSchema";

export async function runByKey(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, key: string): Promise<Doc<"salesRuns"> | null> {
  return ctx.db
    .query("salesRuns")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .first();
}

/** Whether a planned reminder will still be looked at: its run has not started, or waits. One whose run met a person holding the texts, or a plan without Sales, is not started again. */
export async function reminderComing(ctx: QueryCtx | MutationCtx, followUp: Doc<"salesFollowUps">): Promise<boolean> {
  if (followUp.status !== "scheduled") return false;
  const run = await runByKey(ctx, followUp.companyId, `follow-up:${followUp._id}`);
  return !run || run.status === "queued" || run.status === "running" || run.heldForPause === true;
}

export async function enqueueRun(ctx: MutationCtx, opportunity: Pick<Doc<"salesOpportunities">, "_id" | "companyId">, input: { trigger: Trigger; key: string; messageId?: Id<"salesMessages">; followUpId?: Id<"salesFollowUps">; delayMs?: number }): Promise<Id<"salesRuns"> | null> {
  const existing = await runByKey(ctx, opportunity.companyId, input.key);
  // A run that only met a pause is the same piece of work, still owed: it starts again rather than blocking its key.
  if (existing && existing.status === "skipped" && existing.heldForPause) return restart(ctx, existing, input.delayMs ?? 0);
  if (existing) return null;
  const runId = await ctx.db.insert("salesRuns", { companyId: opportunity.companyId, opportunityId: opportunity._id, trigger: input.trigger, key: input.key.slice(0, 300), status: "queued", steps: [], attempt: 0, ...(input.messageId ? { messageId: input.messageId } : {}), ...(input.followUpId ? { followUpId: input.followUpId } : {}), createdAt: Date.now() });
  await ctx.scheduler.runAfter(input.delayMs ?? 0, internal.salesAgent.run, { runId, messageId: input.messageId, followUpId: input.followUpId });
  return runId;
}

async function restart(ctx: MutationCtx, run: Doc<"salesRuns">, delayMs: number): Promise<Id<"salesRuns">> {
  await ctx.db.patch(run._id, { status: "queued", heldForPause: undefined, result: undefined, finishedAt: undefined });
  await ctx.scheduler.runAfter(delayMs, internal.salesAgent.run, { runId: run._id, messageId: run.messageId, followUpId: run.followUpId });
  return run._id;
}

/**
 * Sales was resumed: every run that met the pause (a customer's reply, a reminder that came due) starts again,
 * once. Before this, they stayed "skipped" with their key taken, so a reply sent during a pause was never
 * answered and a due reminder never went (platform review P2-007).
 */
export async function resumeHeldRuns(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const rows = await ctx.db
    .query("salesRuns")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "skipped"))
    .order("desc")
    .take(500);
  let started = 0;
  for (const run of rows) {
    if (!run.heldForPause) continue;
    await restart(ctx, run, 0);
    started += 1;
  }
  return started;
}

/** How far apart two texts may be and still be one message sent in pieces. */
const SAME_BREATH_MS = 60_000;
const readsMessage = (run: Doc<"salesRuns"> | null) => run !== null && (run.trigger === "reply" || run.trigger === "inquiry");

async function runOf(ctx: QueryCtx | MutationCtx, message: Doc<"salesMessages">): Promise<Doc<"salesRuns"> | null> {
  return (await runByKey(ctx, message.companyId, `reply:${message._id}`)) ?? (await runByKey(ctx, message.companyId, `inquiry:${message.opportunityId}`));
}

async function latestMessages(ctx: QueryCtx | MutationCtx, message: Doc<"salesMessages">): Promise<Doc<"salesMessages">[]> {
  return ctx.db
    .query("salesMessages")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", message.companyId).eq("opportunityId", message.opportunityId))
    .order("desc")
    .take(12);
}

/** Whether they wrote again while this text waited to be read, with a run of its own coming: that one reads both. */
export async function stillWriting(ctx: MutationCtx, message: Doc<"salesMessages">): Promise<boolean> {
  if (message.channel !== "sms" || message.direction !== "in") return false;
  const newer = (await latestMessages(ctx, message)).find((row) => row.direction === "in" && row._creationTime > message._creationTime);
  if (!newer || newer.at - message.at > SAME_BREATH_MS) return false;
  return (await runByKey(ctx, message.companyId, `reply:${newer._id}`))?.status === "queued";
}

/** What to read for this text: the pieces just before it that waited for it, then its own words. */
export async function wholeText(ctx: QueryCtx | MutationCtx, message: Doc<"salesMessages">): Promise<string> {
  const pieces = [message.body];
  let after = message;
  for (const row of await latestMessages(ctx, message)) {
    if (row._creationTime >= message._creationTime) continue;
    if (row.direction !== "in" || after.at - row.at > SAME_BREATH_MS) break;
    const run = await runOf(ctx, row);
    if (!readsMessage(run) || !run?.readWithNext) break;
    pieces.unshift(row.body);
    after = row;
  }
  return pieces.join("\n");
}

/** Whether Sales is working on this opportunity right now, from the record. A screen shows "working" only when this is true. */
export async function activeRun(ctx: QueryCtx | MutationCtx, opportunity: Pick<Doc<"salesOpportunities">, "_id" | "companyId">): Promise<Doc<"salesRuns"> | null> {
  const rows = await ctx.db
    .query("salesRuns")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", opportunity.companyId).eq("opportunityId", opportunity._id))
    .order("desc")
    .take(5);
  return rows.find((row) => row.status === "queued" || row.status === "running") ?? null;
}
