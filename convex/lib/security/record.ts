/**
 * Writing security events (./catalog.ts). `copySecurityEvent` runs inside `recordEvent` for the company event types
 * the catalog names; `noteSecuritySignal` is called where a signal happens. Both keep ids, kinds and allowed facts
 * only. A counted signal (`countBy`) adds to one row per hour, so a flood of bad requests is one row with a count,
 * not one row each.
 */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { COPIED_FACTS, SECURITY_SIGNALS, securityKindOfEvent, type SecuritySignal } from "./catalog";

const HOUR = 60 * 60 * 1000;
const DETAIL_MAX = 200;

type ActorLike = { kind: string } & Record<string, unknown>;
const ID_FIELDS = ["memberId", "staffId", "agent", "cleanerId", "applicantId", "customerId", "connectionId", "requestId", "subcontractorId"] as const;

/** The actor's kind and its one identifying id, nothing else. */
export function actorSummary(actor: ActorLike): { kind: string; id?: string } {
  for (const field of ID_FIELDS) {
    const value = actor[field];
    if (typeof value === "string" && value.length > 0) return { kind: actor.kind, id: value };
  }
  return { kind: actor.kind };
}

/** The allowed facts from an event's data, as "role=manager · host=hooks.example.com". */
export function allowedFacts(data: Record<string, unknown> | undefined): string | undefined {
  if (!data) return undefined;
  const parts: string[] = [];
  for (const name of COPIED_FACTS) {
    const value = data[name];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") parts.push(`${name}=${String(value).slice(0, 80)}`);
  }
  return parts.length ? parts.join(" · ").slice(0, DETAIL_MAX) : undefined;
}

export async function copySecurityEvent(
  ctx: MutationCtx,
  event: { companyId: Id<"companies">; type: string; actor: ActorLike; subject: { table: string; id: string }; data?: Record<string, unknown> },
): Promise<void> {
  const kind = securityKindOfEvent(event.type);
  if (!kind) return;
  const now = Date.now();
  const detail = allowedFacts(event.data);
  await ctx.db.insert("securityEvents", {
    type: event.type,
    ...kind,
    companyId: event.companyId,
    actor: actorSummary(event.actor),
    subject: { table: event.subject.table, id: event.subject.id },
    ...(detail ? { detail } : {}),
    count: 1,
    firstAt: now,
    at: now,
  });
}

export type SignalInput = {
  signal: SecuritySignal;
  companyId?: Id<"companies">;
  actor?: { kind: string; id?: string };
  subject?: { table: string; id: string };
  account?: string;
  /** A fixed reason or allowed facts. Never anything a person or a request typed. */
  detail?: string;
  /** Counts the signal per hour for this value (a webhook path, a key id) instead of a row each time. */
  countBy?: string;
};

export async function noteSecuritySignal(ctx: MutationCtx, input: SignalInput): Promise<void> {
  const kind = SECURITY_SIGNALS[input.signal];
  const now = Date.now();
  const detail = input.detail?.slice(0, DETAIL_MAX);
  if (input.countBy !== undefined) {
    const key = `${input.signal}:${input.countBy.slice(0, 120)}:${Math.floor(now / HOUR)}`;
    const existing = await ctx.db
      .query("securityEvents")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { count: existing.count + 1, at: now });
      return;
    }
    await ctx.db.insert("securityEvents", { type: input.signal, ...kind, ...fields(input, detail), key, count: 1, firstAt: now, at: now });
    return;
  }
  await ctx.db.insert("securityEvents", { type: input.signal, ...kind, ...fields(input, detail), count: 1, firstAt: now, at: now });
}

function fields(input: SignalInput, detail: string | undefined) {
  return {
    ...(input.companyId ? { companyId: input.companyId } : {}),
    ...(input.actor ? { actor: input.actor } : {}),
    ...(input.subject ? { subject: input.subject } : {}),
    ...(input.account ? { account: input.account.slice(0, 120) } : {}),
    ...(detail ? { detail } : {}),
  };
}
