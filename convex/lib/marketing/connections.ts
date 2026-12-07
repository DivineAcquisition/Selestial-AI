/** Which Meta connection Marketing's reads use (convex/marketingMeta.ts). */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

/** The newest connected (or needing attention) Meta connection, else the newest that isn't mid-sign-in. */
export async function currentMeta(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"marketingConnections"> | null> {
  // By status, so a live connection is found however many sign-ins were started (and ended) after it.
  const live = await Promise.all(
    (["connected", "needs_attention"] as const).map((status) =>
      ctx.db
        .query("marketingConnections")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .order("desc")
        .first(),
    ),
  );
  const newest = live.filter((row) => row !== null).sort((a, b) => b._creationTime - a._creationTime)[0];
  if (newest) return newest;
  const rows = await ctx.db.query("marketingConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).order("desc").take(10);
  return rows.find((r) => r.status !== "connecting") ?? null;
}

/**
 * Every Meta connection of a company that isn't disconnected: those mid-sign-in, connected or needing attention.
 * Read by status, so any number of ended rows can't hide one. There are few: at most one is connected (confirming
 * ends the others), and a sign-in stops waiting within minutes (marketingMeta.ts, expireStart and expirePending).
 */
export async function liveMeta(ctx: MutationCtx, companyId: Id<"companies">): Promise<Doc<"marketingConnections">[]> {
  const out: Doc<"marketingConnections">[] = [];
  for (const status of ["connecting", "connected", "needs_attention"] as const) {
    out.push(
      ...(await ctx.db
        .query("marketingConnections")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
        .take(200)),
    );
  }
  return out;
}
