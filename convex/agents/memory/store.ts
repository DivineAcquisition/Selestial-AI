/**
 * Agent memory (docs/agents/runtime.md, "Memory"). Company memory holds business rules, pricing notes, tone and
 * service area; entity memory holds what an agent learned about one client, applicant, cleaner or job. Every
 * read is scoped to one company. Owners can read, edit and delete every entry (convex/agentMemory.ts).
 *
 * Entries are embedded when an embedding key is configured, so retrieval can find the relevant ones by meaning;
 * without one, retrieval falls back to the newest entries for the company and the entity.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Agent } from "../../lib/statuses";
import { scheduleEmbedding } from "./embed";

type Ctx = QueryCtx | MutationCtx;

export const MEMORY_KINDS = ["note", "preference", "rule", "rejection", "history", "issue"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export const MEMORY_CHARS = 1_000;
const RECALL_LIMIT = 25;

export async function remember(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; scope: "company" | "entity"; entityKey?: string; agent?: Agent; kind: MemoryKind; text: string; source: Doc<"agentMemories">["source"]; runId?: Id<"agentRuns"> },
): Promise<Id<"agentMemories">> {
  const text = input.text.trim().slice(0, MEMORY_CHARS);
  if (!text) throw new Error("An empty memory");
  if (input.scope === "entity" && !input.entityKey) throw new Error("Entity memory needs its entity");
  const now = Date.now();
  const id = await ctx.db.insert("agentMemories", {
    companyId: input.companyId,
    scope: input.scope,
    ...(input.scope === "entity" ? { entityKey: input.entityKey } : {}),
    ...(input.agent ? { agent: input.agent } : {}),
    kind: input.kind,
    text,
    source: input.source,
    ...(input.runId ? { runId: input.runId } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await scheduleEmbedding(ctx, id);
  return id;
}

export function memoryLine(row: Pick<Doc<"agentMemories">, "kind" | "text" | "scope" | "source">): string {
  const who = row.source === "owner" ? "owner" : row.source === "approval" ? "owner's decision" : "agent";
  return `[${row.scope === "company" ? "company" : "this record"} · ${row.kind} · ${who}] ${row.text}`;
}

/** The newest company memory and this entity's memory, without vector search. */
export async function recentMemory(ctx: Ctx, companyId: Id<"companies">, entityKey: string | null): Promise<Doc<"agentMemories">[]> {
  const company = await ctx.db
    .query("agentMemories")
    .withIndex("by_company_scope", (q) => q.eq("companyId", companyId).eq("scope", "company"))
    .order("desc")
    .take(RECALL_LIMIT);
  const entity = entityKey
    ? await ctx.db
        .query("agentMemories")
        .withIndex("by_company_entity", (q) => q.eq("companyId", companyId).eq("entityKey", entityKey))
        .order("desc")
        .take(RECALL_LIMIT)
    : [];
  return [...entity, ...company];
}
