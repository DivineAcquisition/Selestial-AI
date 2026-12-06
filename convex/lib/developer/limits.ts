/**
 * The API's request limits. Fixed windows on the shared rateLimits table, under keys of their own ("api:…"),
 * so they never share a count with AI work, email, texting or sign-in limits. Each answer says how many
 * requests remain and when the window resets, for the RateLimit headers.
 *
 * A count is kept only when the request's mutation commits; the API's handler answers refusals with a result
 * rather than an error, so a refused request is still counted.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { DEFAULT_LIMITS, type KeyMode, type Limits } from "./contract";

export const MINUTE = 60_000;
export const DAY = 86_400_000;

export type Window = { ok: boolean; limit: number; remaining: number; resetAt: number };

function windowOf(row: Doc<"rateLimits"> | null, limit: number, windowMs: number, now: number): { start: number; count: number } {
  if (!row || now - row.windowStart >= windowMs) return { start: now, count: 0 };
  return { start: row.windowStart, count: row.count };
}

async function rowFor(ctx: QueryCtx, key: string) {
  return ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

/** Counts one request against the window, unless the window is full. */
export async function take(ctx: MutationCtx, key: string, limit: number, windowMs: number, now: number): Promise<Window> {
  const row = await rowFor(ctx, key);
  const current = windowOf(row, limit, windowMs, now);
  const resetAt = current.start + windowMs;
  if (current.count >= limit) return { ok: false, limit, remaining: 0, resetAt };
  if (!row) await ctx.db.insert("rateLimits", { key, windowStart: current.start, count: 1 });
  else await ctx.db.patch(row._id, { windowStart: current.start, count: current.count + 1 });
  return { ok: true, limit, remaining: limit - current.count - 1, resetAt };
}

/** The day's submission budget: a calendar day in UTC, so its reset is the same for everyone. */
export function dayKey(companyId: string, mode: KeyMode, now: number): string {
  return `api:day:${mode}:${companyId}:${new Date(now).toISOString().slice(0, 10)}`;
}

export function nextUtcMidnight(now: number): number {
  return Math.floor(now / DAY) * DAY + DAY;
}

/** How many submissions remain today, without using one. */
export async function dayRemaining(ctx: QueryCtx, companyId: string, mode: KeyMode, limit: number, now: number): Promise<number> {
  const row = await rowFor(ctx, dayKey(companyId, mode, now));
  return Math.max(0, limit - (row?.count ?? 0));
}

/** Uses one of today's submissions. Called only once a new record was accepted. */
export async function countDay(ctx: MutationCtx, companyId: string, mode: KeyMode, now: number): Promise<void> {
  const key = dayKey(companyId, mode, now);
  const row = await rowFor(ctx, key);
  if (!row) await ctx.db.insert("rateLimits", { key, windowStart: Math.floor(now / DAY) * DAY, count: 1 });
  else await ctx.db.patch(row._id, { count: row.count + 1 });
}

/** The limits that apply to a company: staff's values where set, the defaults otherwise. */
export function limitsFor(access: Pick<Doc<"developerAccess">, "limits"> | null): Limits {
  const own = access?.limits ?? {};
  const pick = (value: number | undefined, fallback: number) => (value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : fallback);
  return {
    requestsPerMinute: pick(own.requestsPerMinute, DEFAULT_LIMITS.requestsPerMinute),
    writesPerMinute: pick(own.writesPerMinute, DEFAULT_LIMITS.writesPerMinute),
    liveWritesPerDay: pick(own.liveWritesPerDay, DEFAULT_LIMITS.liveWritesPerDay),
    testWritesPerDay: pick(own.testWritesPerDay, DEFAULT_LIMITS.testWritesPerDay),
  };
}
