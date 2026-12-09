/** Memory tools every agent has. They only write the company's own agent memory, which the owner can edit. */
import { MEMORY_CHARS, memoryLine, MEMORY_KINDS, remember } from "../memory/store";
import { defineTool, type AgentTool } from "../runtime/tool";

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
      await remember(ctx, { companyId: ctx.run.companyId, scope, entityKey: scope === "entity" ? ctx.run.entityKey : undefined, agent: ctx.run.agent, kind: input.kind as "note", text: String(input.text), source: "agent", runId: ctx.run._id });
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
      return { ok: true, summary: `${rows.length} remembered.`, result: rows.map(memoryLine) };
    },
  }),
];
