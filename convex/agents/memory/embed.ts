/**
 * Memory retrieval by meaning. When Staff's embedding model is switched on (lib/ai/registry.ts "embed"), each memory
 * is embedded once after it is written or edited, and a run is given the entries most like its goal on top of the
 * recent ones. Switched off, nothing is sent anywhere and runs use recent memory only.
 */
import { v } from "convex/values";

import { paidAi } from "../../lib/aiBudget/paid";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx } from "../../_generated/server";
import { embed } from "../../lib/ai/openai";
import { resolve } from "../../lib/ai/registry";
import { isLive, memoryLine, readableFor } from "./store";

export function embeddingReady(): boolean {
  return resolve("embed").ready;
}

/** Asks for an entry's embedding, when embeddings are on. */
export async function scheduleEmbedding(ctx: MutationCtx, memoryId: Id<"agentMemories">): Promise<void> {
  if (embeddingReady()) await ctx.scheduler.runAfter(0, internal.agents.memory.embed.embedOne, { memoryId });
}

export const textOf = internalQuery({
  args: { memoryId: v.id("agentMemories") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.memoryId);
    return row?.text ? { text: row.text, companyId: row.companyId } : null;
  },
});

export const setEmbedding = internalMutation({
  args: { memoryId: v.id("agentMemories"), text: v.string(), embedding: v.array(v.float64()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.memoryId);
    // Edited meanwhile: the newer text gets its own embedding.
    if (row && row.text === args.text) await ctx.db.patch(row._id, { embedding: args.embedding });
  },
});

export const embedOne = internalAction({
  args: { memoryId: v.id("agentMemories") },
  handler: async (ctx, args) => {
    const resolved = resolve("embed");
    if (!resolved.ready) return;
    const row = await ctx.runQuery(internal.agents.memory.embed.textOf, { memoryId: args.memoryId });
    if (!row) return;
    const { text } = row;
    const { vectors } = await embed(paidAi(ctx, { payer: { companyId: row.companyId }, agent: "memory", what: "memory.index" }), resolved.model, [text]);
    await ctx.runMutation(internal.agents.memory.embed.setEmbedding, { memoryId: args.memoryId, text, embedding: vectors[0] });
  },
});

export const linesOf = internalQuery({
  args: { ids: v.array(v.id("agentMemories")), companyId: v.id("companies"), entityKey: v.string() },
  handler: async (ctx, args) => {
    const lines: string[] = [];
    const now = Date.now();
    for (const id of args.ids) {
      const row = await ctx.db.get(id);
      // Company memory, or memory about this run's own record: never another client's.
      // Not replaced, not expired, and a restricted row only for its own record.
      if (row && row.companyId === args.companyId && isLive(row, now) && readableFor(row, args.entityKey)) lines.push(memoryLine(row));
    }
    return lines;
  },
});

/** The memory most like the run's goal, as prompt lines. Empty when embeddings are off or fail. */
export async function relatedMemory(ctx: ActionCtx, input: { companyId: Id<"companies">; entityKey: string; goal: string }): Promise<string[]> {
  const resolved = resolve("embed");
  if (!resolved.ready) return [];
  try {
    const { vectors } = await embed(paidAi(ctx, { payer: { companyId: input.companyId }, agent: "memory", what: "memory.search" }), resolved.model, [input.goal.slice(0, 2000)]);
    const hits = await ctx.vectorSearch("agentMemories", "by_embedding", { vector: vectors[0], limit: 12, filter: (q) => q.eq("companyId", input.companyId) });
    return await ctx.runQuery(internal.agents.memory.embed.linesOf, { ids: hits.filter((hit) => hit._score > 0.3).map((hit) => hit._id), companyId: input.companyId, entityKey: input.entityKey });
  } catch {
    return [];
  }
}
