/** Which Meta connection Marketing's reads use (convex/marketingMeta.ts). */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

/** The newest connected (or needing attention) Meta connection, else the newest that isn't mid-sign-in. */
export async function currentMeta(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<Doc<"marketingConnections"> | null> {
  const rows = await ctx.db.query("marketingConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).order("desc").take(10);
  return rows.find((r) => r.status === "connected" || r.status === "needs_attention") ?? rows.find((r) => r.status !== "connecting") ?? null;
}
