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
const DAY = 86_400_000;
/** An agent's own conclusion is read for this long unless the Owner confirms it, and flagged for review sooner. */
export const INFERRED_EXPIRES_DAYS = 180;
export const INFERRED_REVIEW_DAYS = 90;
/** Said wherever memory is put in front of an agent. */
export const MEMORY_RULE = "Current records override anything remembered: check the record before relying on a memory about it.";

type Verification = "confirmed" | "inferred";

/** Whether a person confirmed it. Rows written before the field read from who wrote them. */
export function verificationOf(row: Pick<Doc<"agentMemories">, "verification" | "source">): Verification {
  return row.verification ?? (row.source === "agent" ? "inferred" : "confirmed");
}

/** Whether agents still read it: not replaced by an edit, and not expired. */
export function isLive(row: Pick<Doc<"agentMemories">, "supersededBy" | "expiresAt">, now: number): boolean {
  return !row.supersededBy && (row.expiresAt === undefined || row.expiresAt > now);
}

/** Whether a run about `entityKey` may read it: company memory, or memory about that same record. Restricted rows only the latter. */
export function readableFor(row: Pick<Doc<"agentMemories">, "scope" | "entityKey" | "sensitivity">, entityKey: string | null): boolean {
  if (row.sensitivity === "restricted") return row.scope === "entity" && !!entityKey && row.entityKey === entityKey;
  return row.scope === "company" || (!!entityKey && row.entityKey === entityKey);
}

export async function remember(
  ctx: MutationCtx,
  input: {
    companyId: Id<"companies">;
    scope: "company" | "entity";
    entityKey?: string;
    agent?: Agent;
    kind: MemoryKind;
    text: string;
    source: Doc<"agentMemories">["source"];
    runId?: Id<"agentRuns">;
    verification?: Verification;
    sensitivity?: "normal" | "restricted";
    expiresAt?: number;
  },
): Promise<Id<"agentMemories">> {
  const text = input.text.trim().slice(0, MEMORY_CHARS);
  if (!text) throw new Error("An empty memory");
  if (input.scope === "entity" && !input.entityKey) throw new Error("Entity memory needs its entity");
  const now = Date.now();
  // What an agent concluded is labelled as inference, read for a while, and then let go unless confirmed.
  const verification = input.verification ?? (input.source === "agent" ? "inferred" : "confirmed");
  const expiresAt = input.expiresAt ?? (verification === "inferred" ? now + INFERRED_EXPIRES_DAYS * DAY : undefined);
  const id = await ctx.db.insert("agentMemories", {
    companyId: input.companyId,
    scope: input.scope,
    ...(input.scope === "entity" ? { entityKey: input.entityKey } : {}),
    ...(input.agent ? { agent: input.agent } : {}),
    kind: input.kind,
    text,
    source: input.source,
    ...(input.runId ? { runId: input.runId } : {}),
    verification,
    ...(verification === "inferred" ? { reviewAt: now + INFERRED_REVIEW_DAYS * DAY } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(input.sensitivity ? { sensitivity: input.sensitivity } : {}),
    createdAt: now,
    updatedAt: now,
  });
  await scheduleEmbedding(ctx, id);
  return id;
}

export function memoryLine(row: Pick<Doc<"agentMemories">, "kind" | "text" | "scope" | "source" | "verification">): string {
  const who = row.source === "owner" ? "owner" : row.source === "approval" ? "owner's decision" : "agent";
  const how = verificationOf(row) === "confirmed" ? "confirmed" : "inferred, not confirmed";
  return `[${row.scope === "company" ? "company" : "this record"} · ${row.kind} · ${who} · ${how}] ${row.text}`;
}

/** The newest live company memory and this entity's memory, without vector search. Replaced and expired rows are left out. */
export async function recentMemory(ctx: Ctx, companyId: Id<"companies">, entityKey: string | null, now = Date.now()): Promise<Doc<"agentMemories">[]> {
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
  return [...entity, ...company].filter((row) => isLive(row, now) && readableFor(row, entityKey));
}
