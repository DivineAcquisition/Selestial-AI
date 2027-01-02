/**
 * What the older checks finish. While the runtime does an action (takeover.ts), the older paths stand aside for it. A run
 * looks at a record once, though: when it ends without the work done (it stopped at a limit, the cleaner it asked said no,
 * nobody was due a reminder yet), nothing wakes the agent for that record again; only a run that failed is tried again
 * (recover.ts), twice. So for the two kinds of
 * work that must not be dropped, covering a visit and reminding an applicant to finish, the older check picks the record
 * up once no run is on it, at the company's own permission level (lib/dispatch/workflow.ts, lib/recruiter/act.ts).
 *
 * The agent's daily send cap holds for these sends too, and they count toward it: the Owner set one limit per agent.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Agent } from "../../lib/statuses";
import { ACTIVE_RUN_STATUSES } from "./schema";
import { bumpUsage, settingsOf, usageToday } from "./settings";

const HOUR = 3_600_000;

/** The agent's newest runs about these records. An event's run is about the record the event names. */
export async function runsAbout(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent, entityKeys: readonly string[]): Promise<Doc<"agentRuns">[]> {
  const out: Doc<"agentRuns">[] = [];
  for (const entityKey of entityKeys) {
    out.push(
      ...(await ctx.db
        .query("agentRuns")
        .withIndex("by_company_agent_entity", (q) => q.eq("companyId", companyId).eq("agent", agent).eq("entityKey", entityKey))
        .order("desc")
        .take(5)),
    );
  }
  return out;
}

/** A run waiting for another agent keeps its record this long after it stopped; the longest question ends well before. */
const WAITS_FOR_MS = 15 * 24 * HOUR;

/**
 * The run still working on it. One queued for over an hour past its time lost its worker (loop.ts sweep), and holds nothing
 * up. One waiting for another agent's answer goes on by itself (agents/collab/deliver.ts), so nothing takes over meanwhile.
 */
export function workingOn(runs: readonly Doc<"agentRuns">[], now: number): Doc<"agentRuns"> | null {
  return (
    runs.find((run) => ACTIVE_RUN_STATUSES.includes(run.status) && !(run.status === "queued" && now - (run.dueAt ?? run.createdAt) > HOUR)) ??
    runs.find((run) => run.status === "waiting_reply" && now - (run.finishedAt ?? run.createdAt) < WAITS_FOR_MS) ??
    null
  );
}

/** Whether a person already said no to this tool's step in one of these runs, or let it lapse. */
export async function turnedDown(ctx: MutationCtx, runs: readonly Doc<"agentRuns">[], tool: string): Promise<boolean> {
  for (const run of runs) {
    const steps = await ctx.db
      .query("agentRunSteps")
      .withIndex("by_run_index", (q) => q.eq("runId", run._id))
      .take(200);
    for (const step of steps) {
      if (step.tool !== tool || !step.approvalId) continue;
      const approval = await ctx.db.get(step.approvalId);
      if (approval && approval.status !== "pending" && approval.status !== "approved") return true;
    }
  }
  return false;
}

/** How many more messages the agent may send today: the Owner's daily cap less what went. No cap set: no limit. */
export async function sendsLeft(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent, now: number): Promise<number> {
  const cap = (await settingsOf(ctx, companyId, agent))?.dailySendCap;
  if (cap === undefined) return Infinity;
  return Math.max(0, cap - ((await usageToday(ctx, companyId, agent, now))?.sends ?? 0));
}

export async function countSends(ctx: MutationCtx, companyId: Id<"companies">, agent: Agent, now: number, sends: number): Promise<void> {
  if (sends > 0) await bumpUsage(ctx, companyId, agent, now, { sends });
}
