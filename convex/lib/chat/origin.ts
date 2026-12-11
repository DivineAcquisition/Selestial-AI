/**
 * Where a chat tool is running: in Company Chat, or for an agent working outside any chat (agents/tools/workspace.ts).
 * Kept apart from tools.ts so the tool files can use it without importing the tool list.
 */
import type { Id } from "../../_generated/dataModel";
import type { Agent } from "../statuses";

type Origin = { conversationId: Id<"conversations">; runId: Id<"chatRuns">; agentRun?: { id: Id<"agentRuns">; agent: Agent } };

/** Who wrote a draft or agreement version: Company Chat's assistant, or the agent working for someone. */
export function assistantAuthor(ctx: Origin): { kind: "assistant"; runId: Id<"chatRuns"> } | { kind: "agent"; agent: string; runId: Id<"agentRuns"> } {
  return ctx.agentRun ? { kind: "agent", agent: ctx.agentRun.agent, runId: ctx.agentRun.id } : { kind: "assistant", runId: ctx.runId };
}

/** Where a read or a proposal came from, for knowledge provenance: the chat, or the agent's run. */
export function chatRecord(ctx: Origin): { table: string; id: string; label: string } {
  return ctx.agentRun ? { table: "agentRuns", id: ctx.agentRun.id, label: `${ctx.agentRun.agent} agent` } : { table: "conversations", id: ctx.conversationId, label: "Company Chat" };
}

