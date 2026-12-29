/**
 * The shared work's own stops and ceiling, read again wherever the runtime checks (runtime/gate.ts before every tool,
 * runtime/loop.ts before every turn, runtime/approvals.ts before an approved step). A run answering a question may go on
 * only while that question still stands on the same revision; nothing a run was told can widen what it may do.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { ALL_TOOLS } from "../../lib/chat/tools";
import type { AgentTool } from "../runtime/tool";
import { ceilingReason, joinRestrictions } from "./restrictions";
import type { Restriction } from "./schema";
import { collaborationOff } from "./settings";
import { budgetReason, openRequest } from "./store";

type Ctx = QueryCtx | MutationCtx;

/**
 * Why this run may not go on with its shared work, or null. `limit`: it used up its share, rather than being called off.
 * `decided`: a person just approved this very step, so switching the shared work off doesn't undo their decision.
 */
export async function collabStop(ctx: Ctx, run: Doc<"agentRuns">, options: { decided?: boolean } = {}): Promise<{ words: string; limit?: true } | null> {
  const collab = run.collab;
  // The run that asked has its own work to finish; the shared part waits without it.
  if (!collab || collab.role === "ask") return null;
  const conversation = await ctx.db.get(collab.conversationId);
  if (!conversation || conversation.companyId !== run.companyId) return { words: "This shared work no longer exists." };
  if (conversation.status === "cancelled") return { words: "This shared work was cancelled." };
  if (conversation.used.costMicros >= conversation.limits.costMicros) return { words: budgetReason(conversation, "run")!, limit: true };
  // Writing up answers already in hand is finished even while the rest is paused or switched off.
  if (collab.role === "continue") return null;
  if (conversation.pausedAt !== undefined) return { words: "This shared work is paused." };
  const off = options.decided ? null : await collaborationOff(ctx, run.companyId);
  if (off) return { words: off };
  const request = collab.requestId ? await ctx.db.get(collab.requestId) : null;
  if (!request) return { words: "The question this answers no longer exists." };
  if (request.revision !== collab.revision) return { words: "The question changed, so this answer is no longer needed." };
  // After its reply the run may still close with a line; before one, a closed question ends it.
  if (!openRequest(request) && request.state !== "answered") return { words: request.closedWhy ?? "This question is closed." };
  return null;
}

/** The limits in force on this run now: its own, and what the person said about the shared work since. */
export async function restrictionsNow(ctx: Ctx, run: Doc<"agentRuns">): Promise<Restriction[]> {
  if (!run.collab) return joinRestrictions(run.restrictions);
  const conversation = await ctx.db.get(run.collab.conversationId);
  return joinRestrictions(run.restrictions, conversation?.companyId === run.companyId ? conversation.restrictions : undefined);
}

const drafts = (name: string) => ALL_TOOLS.some((tool) => tool.name === name && tool.kind === "draft" && !tool.confirm);

/** Why this run may not use this tool under its ceiling, or null. `tool` is the one that would really run. */
export async function aboveCeiling(ctx: Ctx, run: Doc<"agentRuns">, tool: Pick<AgentTool, "name" | "risk">, input: unknown): Promise<string | null> {
  if (!run.collab && !run.restrictions?.length) return null;
  const inner = tool.name === "use_app_action" && input && typeof input === "object" ? (input as { tool?: unknown }).tool : undefined;
  return ceilingReason({ readOnly: run.collab?.readOnly, restrictions: await restrictionsNow(ctx, run) }, tool, typeof inner === "string" ? { name: inner, draft: drafts(inner) } : undefined);
}
