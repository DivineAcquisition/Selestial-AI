/**
 * For the sweeps that send again what a lost job left waiting. After a restore from a backup, a row can say "waiting" for
 * something that went after the backup was taken, and nobody here can tell (restoration.ts). So they do nothing while a
 * restore is being settled, and leave whatever was due before it ended to a person.
 */
import type { MutationCtx, QueryCtx } from "../../_generated/server";

/** When a sweep first looks at something a job was given to do: longer than a healthy job ever takes. */
export const firstLook = (now: number): number => now + 20 * 60_000;

/** When the last restore was settled, 0 when there was none; null while one is being settled. */
export async function restoredAt(ctx: MutationCtx | QueryCtx): Promise<number | null> {
  const lockdowns = await ctx.db.query("lockdowns").withIndex("by_started").order("desc").take(5);
  if (lockdowns.some((row) => row.releasedAt === undefined)) return null;
  return Math.max(0, ...lockdowns.map((row) => row.releasedAt!));
}
