/** Memory tools every agent has. They only write the company's own agent memory, which the owner can edit. */
import type { Id } from "../../_generated/dataModel";
import { isOwner, roleOf } from "../../lib/roles";
import { isLive, MEMORY_CHARS, memoryLine, MEMORY_KINDS, readableFor, remember } from "../memory/store";
import { defineTool, type AgentTool, type ToolCtx } from "../runtime/tool";

/**
 * Company-wide memory and rules are read by every later run of every agent, so only the Owner sets them: in their own
 * chat with an agent, in a run that carries no outside text. A customer's or applicant's message can't plant one.
 */
async function ownerTellsDirectly(ctx: ToolCtx): Promise<boolean> {
  const ref = ctx.run.trigger.ref;
  if (ctx.run.untrusted?.length || ref?.table !== "agentThreads") return false;
  const threadId = ctx.db.normalizeId("agentThreads", ref.id);
  const thread = threadId ? await ctx.db.get(threadId) : null;
  if (!thread || thread.companyId !== ctx.run.companyId || thread.kind !== "chat" || !thread.memberId) return false;
  const member = await ctx.db.get(thread.memberId as Id<"members">);
  return !!member && member.companyId === ctx.run.companyId && member.status === "active" && isOwner(roleOf(member.role));
}

export const MEMORY_TOOLS: AgentTool[] = [
  defineTool({
    name: "remember",
    agent: "any",
    description:
      "Save something worth knowing next time: a client's or applicant's preference, an open issue, the history of a contact, or a business rule the owner told you. Use scope 'entity' for the record this run is about and 'company' only for a rule that applies to the whole business.",
    risk: "internal_write",
    input: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["entity", "company"] },
        kind: { type: "string", enum: MEMORY_KINDS.filter((kind) => kind !== "rejection") },
        text: { type: "string", max: MEMORY_CHARS, description: "One fact, in a sentence. No card, account or social security numbers." },
      },
    },
    async execute(ctx, input) {
      const scope = input.scope as "entity" | "company";
      if ((scope === "company" || input.kind === "rule") && !(await ownerTellsDirectly(ctx))) {
        return { ok: false, why: "Only the Owner sets company-wide memory and rules, in their own chat with an agent or in Settings → Agent permissions. Save it about this record instead, as a note or fact." };
      }
      await remember(ctx, { companyId: ctx.run.companyId, scope, entityKey: scope === "entity" ? (ctx.run.subjectKey ?? ctx.run.entityKey) : undefined, agent: ctx.run.agent, kind: input.kind as "note", text: String(input.text), source: "agent", runId: ctx.run._id });
      return { ok: true, summary: "Saved to memory." };
    },
  }),
  defineTool({
    name: "recall",
    agent: "any",
    description: "Read what is remembered about another record of this company, by its key (for example 'customers:<id>').",
    risk: "read",
    input: { type: "object", properties: { entityKey: { type: "string", max: 120 } } },
    async execute(ctx, input) {
      const rows = await ctx.db
        .query("agentMemories")
        .withIndex("by_company_entity", (q) => q.eq("companyId", ctx.run.companyId).eq("entityKey", String(input.entityKey)))
        .order("desc")
        .take(25);
      const now = Date.now();
      const live = rows.filter((row) => isLive(row, now) && readableFor(row, ctx.run.subjectKey ?? ctx.run.entityKey));
      return { ok: true, summary: `${live.length} remembered.`, result: live.map(memoryLine) };
    },
  }),
];
