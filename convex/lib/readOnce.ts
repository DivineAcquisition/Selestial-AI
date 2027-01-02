import type { QueryCtx } from "../_generated/server";

/**
 * The same context, reading each record by id at most once. For a query that draws many rows about the same people and
 * places: Convex allows 4,096 lookups in one call, and reading a cleaner again for each of their visits uses them up.
 * Only for a query, whose records can't change while it runs. Never for a mutation, which must see its own writes.
 */
export function readOnce<C extends QueryCtx>(ctx: C): C {
  const seen = new Map<string, Promise<unknown>>();
  const read = ctx.db.get as (...args: unknown[]) => Promise<unknown>;
  const get = (...args: unknown[]) => {
    const id = String(args.at(-1));
    let found = seen.get(id);
    if (!found) seen.set(id, (found = read(...args)));
    return found;
  };
  return { ...ctx, db: { ...ctx.db, get } } as C;
}
