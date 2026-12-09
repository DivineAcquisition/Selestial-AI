import type { MutationCtx } from "../_generated/server";

/**
 * A fixed-window counter. Returns false once `limit` is reached in the current window. The caller must
 * return a result instead of throwing when refused: a thrown mutation rolls the count back.
 */
export async function allow(ctx: MutationCtx, key: string, limit: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const row = await ctx.db
    .query("rateLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (!row) {
    await ctx.db.insert("rateLimits", { key, windowStart: now, count: 1 });
    return true;
  }
  if (now - row.windowStart >= windowMs) {
    await ctx.db.patch(row._id, { windowStart: now, count: 1 });
    return true;
  }
  if (row.count >= limit) return false;
  await ctx.db.patch(row._id, { count: row.count + 1 });
  return true;
}

/** Rows a shared ceiling is kept in. Always the same rows, whatever the limit, so changing a limit keeps its count. */
export const SHARDS = 8;
/** Below this many allowed per row, a ceiling is checked against the sum of every row instead: exact, and slow traffic anyway. */
const MIN_PER_SHARD = 25;

/** Whether a ceiling of `limit` is large enough to be split between the rows (otherwise it is summed, exactly). */
export function splits(limit: number): boolean {
  return limit >= SHARDS * MIN_PER_SHARD;
}

/**
 * A ceiling shared by every caller (a whole form, the whole platform), kept in SHARDS rows.
 *
 * `allow` keeps a key in one row, so every request for a shared key writes the same document. In a burst,
 * Convex runs those mutations one after another and retries the ones that collide: the circuit breaker
 * becomes the bottleneck exactly when it matters.
 *
 * A large ceiling is split: each request counts in one row picked at random, against that row's even part
 * of the limit, so concurrent requests rarely touch the same row. A full row is not the end: one other is
 * tried before refusing, so the ceiling is reached and not refused early because one row filled first.
 *
 * A small ceiling is checked against the sum of every row, so it is exact; traffic under a small ceiling is
 * slow, so reading all the rows costs nothing. Either way the total never exceeds `limit`, and lowering a
 * limit in the middle of a window (an operator tightening a circuit breaker during an attack) counts what
 * was already let through.
 */
export async function allowShared(ctx: MutationCtx, key: string, limit: number, windowMs: number): Promise<boolean> {
  const row = (shard: number) => `${key}#${shard}`;
  const pick = () => Math.floor(Math.random() * SHARDS);
  if (!splits(limit)) {
    const now = Date.now();
    const rows = await Promise.all(
      Array.from({ length: SHARDS }, (_, shard) =>
        ctx.db
          .query("rateLimits")
          .withIndex("by_key", (q) => q.eq("key", row(shard)))
          .unique(),
      ),
    );
    const used = rows.reduce((sum, r) => sum + (r && now - r.windowStart < windowMs ? r.count : 0), 0);
    if (used >= limit) return false;
    return allow(ctx, row(pick()), Number.POSITIVE_INFINITY, windowMs);
  }
  // Row i gets floor(limit / SHARDS), and the first (limit % SHARDS) rows one more, so they sum to limit.
  const share = (shard: number) => Math.floor(limit / SHARDS) + (shard < limit % SHARDS ? 1 : 0);
  const first = pick();
  if (await allow(ctx, row(first), share(first), windowMs)) return true;
  const second = (first + 1 + Math.floor(Math.random() * (SHARDS - 1))) % SHARDS;
  return allow(ctx, row(second), share(second), windowMs);
}

/**
 * Counter rows whose window began longer ago than this are finished under every limit in use: the longest
 * window today is a day, so a week leaves a wide margin for a longer one added later.
 */
export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
