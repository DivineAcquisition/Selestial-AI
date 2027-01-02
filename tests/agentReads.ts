/** What an agent's own tool, or a Company Chat tool, answers about a test company's records: the words its model would read. */
import type { Doc, Id } from "../convex/_generated/dataModel";
import { ownTools } from "../convex/agents/runtime/registry";
import type { ToolCtx } from "../convex/agents/runtime/tool";
import { ALL_TOOLS } from "../convex/lib/chat/tools";
import type { Agent } from "../convex/lib/statuses";
import type { T } from "./harness";

type Setup = { t: T; companyId: Id<"companies"> };
export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** What an agent's own tool answers, as its model reads it. */
export async function agentReads(s: Setup, agent: Agent, name: string, input: Record<string, unknown>): Promise<Json> {
  return s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    const tool = ownTools(agent).find((row) => row.name === name)!;
    const answer = await tool.execute({ ...ctx, company, run: { companyId: s.companyId, agent, entityKey: "test:1" } as Doc<"agentRuns">, idempotencyKey: "k", now: Date.now() } as unknown as ToolCtx, input);
    if (!answer.ok) throw new Error(answer.why);
    return answer.result as Json;
  });
}

/** What a Company Chat tool answers this member. */
export async function chatReads(s: Setup, role: "owner" | "manager" | "office", name: string, args: Record<string, unknown>) {
  const tool = ALL_TOOLS.find((row) => row.name === name)!;
  return s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === role)!;
    return tool.run({ ...ctx, company, member, role, conversationId: "c" as never, runId: "r" as never, idempotencyKey: "k" }, args);
  });
}
export const done = (outcome: Awaited<ReturnType<typeof chatReads>>): Json => {
  if (outcome.status !== "done") throw new Error(JSON.stringify(outcome));
  return outcome.data as Json;
};
