/**
 * The company knowledge search index. Internal only. It holds passages of confirmed company knowledge
 * (findable by everyone in the company) and of each member's own drafts (findable by that member only),
 * as embeddings. It is an index, never the truth: before a passage is shown, its source is read again
 * and must still be confirmed, or still be that member's draft.
 */
import { v } from "convex/values";

import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { chunks } from "./lib/ai/knowledge";
import { AiError } from "./lib/ai/errors";
import { featureOn, settingFor } from "./lib/ai/media";
import { embed } from "./lib/ai/openai";
import { resolve } from "./lib/ai/registry";
import { recordUsage } from "./lib/ai/usage";

type Source = { kind: "knowledge"; id: Id<"companyKnowledge"> } | { kind: "artifact"; id: Id<"chatArtifacts"> };

/**
 * What a source says now, and who may find it. Null when it should not be in the index. `searchOn` is the company's
 * document search switch and `setting` staff's switch for embeddings: either off, the text is not sent to the
 * embeddings provider at all (platform review P2-070).
 */
export const sourceText = internalQuery({
  args: { kind: v.union(v.literal("knowledge"), v.literal("artifact")), id: v.string() },
  handler: async (ctx, args) => {
    const switches = async (companyId: Id<"companies">) => {
      const company = await ctx.db.get(companyId);
      return { searchOn: company !== null && featureOn(company, "documentSearch"), setting: await settingFor(ctx, "embed") };
    };
    if (args.kind === "knowledge") {
      const id = ctx.db.normalizeId("companyKnowledge", args.id);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.status !== "confirmed") return null;
      return { companyId: row.companyId, audience: `company:${row.companyId}`, text: row.text, version: 0, memberId: null, ...(await switches(row.companyId)) };
    }
    const id = ctx.db.normalizeId("chatArtifacts", args.id);
    const artifact = id ? await ctx.db.get(id) : null;
    if (!artifact) return null;
    const version = await ctx.db
      .query("chatArtifactVersions")
      .withIndex("by_company_artifact_version", (q) => q.eq("companyId", artifact.companyId).eq("artifactId", artifact._id).eq("version", artifact.currentVersion))
      .unique();
    if (!version) return null;
    return { companyId: artifact.companyId, audience: `member:${artifact.createdBy}`, text: `${artifact.title}\n\n${version.content}`, version: artifact.currentVersion, memberId: artifact.createdBy, ...(await switches(artifact.companyId)) };
  },
});

export const replace = internalMutation({
  args: {
    sourceKey: v.string(),
    companyId: v.id("companies"),
    audience: v.string(),
    source: v.union(v.object({ kind: v.literal("knowledge"), id: v.id("companyKnowledge") }), v.object({ kind: v.literal("artifact"), id: v.id("chatArtifacts"), version: v.number() })),
    passages: v.array(v.object({ text: v.string(), embedding: v.array(v.float64()) })),
    model: v.string(),
    inputTokens: v.number(),
  },
  handler: async (ctx, args) => {
    const old = await ctx.db
      .query("knowledgeChunks")
      .withIndex("by_company_source", (q) => q.eq("companyId", args.companyId).eq("sourceKey", args.sourceKey))
      .take(500);
    for (const row of old) await ctx.db.delete(row._id);
    for (const [position, passage] of args.passages.entries()) {
      await ctx.db.insert("knowledgeChunks", { companyId: args.companyId, audience: args.audience, source: args.source, sourceKey: args.sourceKey, position, text: passage.text, embedding: passage.embedding, model: args.model, createdAt: Date.now() });
    }
    if (args.passages.length) await recordUsage(ctx, { companyId: args.companyId, feature: "embed", capability: "embed", model: resolveModel(), units: { inputTokens: args.inputTokens }, outcome: "ok" });
    return null;
  },
});

const resolveModel = () => {
  const resolved = resolve("embed");
  return resolved.ready ? resolved.model : resolved.entry.primary;
};

export const remove = internalMutation({
  args: { companyId: v.id("companies"), sourceKey: v.string() },
  handler: async (ctx, args) => {
    const old = await ctx.db
      .query("knowledgeChunks")
      .withIndex("by_company_source", (q) => q.eq("companyId", args.companyId).eq("sourceKey", args.sourceKey))
      .take(500);
    for (const row of old) await ctx.db.delete(row._id);
    return null;
  },
});

/** (Re)indexes one source. Does nothing, quietly, when embeddings are not connected. */
export const index = internalAction({
  args: { kind: v.union(v.literal("knowledge"), v.literal("artifact")), id: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const current = await ctx.runQuery(internal.knowledge.sourceText, args);
    const sourceKey = `${args.kind}:${args.id}`;
    if (!current || !current.searchOn) return null;
    const resolved = resolve("embed", current.setting);
    if (!resolved.ready) return null;
    const passages = chunks(current.text);
    const spend = paidAi(ctx, { payer: { companyId: current.companyId }, agent: "knowledge", what: "knowledge.index" });
    try {
      const vectors: number[][] = [];
      let inputTokens = 0;
      for (let start = 0; start < passages.length; start += 64) {
        const batch = await embed(spend, resolved.model, passages.slice(start, start + 64));
        vectors.push(...batch.vectors);
        inputTokens += batch.inputTokens;
      }
      const source = args.kind === "knowledge" ? { kind: "knowledge" as const, id: args.id as Id<"companyKnowledge"> } : { kind: "artifact" as const, id: args.id as Id<"chatArtifacts">, version: current.version };
      await ctx.runMutation(internal.knowledge.replace, { sourceKey, companyId: current.companyId, audience: current.audience, source, passages: passages.map((text, i) => ({ text, embedding: vectors[i] })), model: resolved.model.model, inputTokens });
    } catch (error) {
      // The index is best effort: the source itself is unchanged and still readable.
      if (!(error instanceof AiError)) throw error;
    }
    return null;
  },
});

export const passages = internalQuery({
  args: { ids: v.array(v.id("knowledgeChunks")), companyId: v.id("companies"), memberId: v.id("members") },
  handler: async (ctx, args) => {
    const out = [];
    for (const id of args.ids) {
      const chunk = await ctx.db.get(id);
      if (!chunk || chunk.companyId !== args.companyId) continue;
      if (chunk.audience !== `company:${args.companyId}` && chunk.audience !== `member:${args.memberId}`) continue;
      // Chat's old confirmed-knowledge passages are never given out: company knowledge is now read only through
      // Company Knowledge's own retrieval, with its approval, access and holds (docs/knowledge/00-architecture.md).
      if (chunk.source.kind === "knowledge") continue;
      {
        const artifact: Doc<"chatArtifacts"> | null = await ctx.db.get(chunk.source.id);
        if (!artifact || artifact.companyId !== args.companyId || artifact.createdBy !== args.memberId) continue;
        out.push({ text: chunk.text, source: { kind: "artifact" as const, label: `Draft "${artifact.title}" version ${chunk.source.version}${chunk.source.version < artifact.currentVersion ? ` (now at version ${artifact.currentVersion}; read the draft for the latest)` : ""}`, artifactId: artifact._id } });
      }
    }
    return out;
  },
});

/**
 * Deletes Chat's old confirmed-knowledge passages. They are never given out (see passages); this removes the copies
 * themselves. Company Knowledge's setup removes a company's when it moves the old knowledge in; for the rest, run once
 * after deploying: `npx convex run knowledge:purgeLegacyChunks`.
 */
export const purgeLegacyChunks = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("companies").paginate({ cursor: args.cursor ?? null, numItems: 100 });
    for (const company of page.page) await ctx.scheduler.runAfter(0, internal.knowledge.purgeCompanyLegacyChunks, { companyId: company._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.knowledge.purgeLegacyChunks, { cursor: page.continueCursor });
    return null;
  },
});

export const purgeCompanyLegacyChunks = internalMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("knowledgeChunks")
      .withIndex("by_company_source", (q) => q.eq("companyId", args.companyId).gte("sourceKey", "knowledge:").lt("sourceKey", "knowledge;"))
      .take(200);
    for (const row of rows) await ctx.db.delete(row._id);
    if (rows.length === 200) await ctx.scheduler.runAfter(0, internal.knowledge.purgeCompanyLegacyChunks, { companyId: args.companyId });
    return rows.length;
  },
});

export type { Source };
