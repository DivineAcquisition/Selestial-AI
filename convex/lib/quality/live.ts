/** The company's and its services' standards that apply to visits from now on. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export async function liveStandards(ctx: QueryCtx | MutationCtx, companyId: Doc<"companies">["_id"]): Promise<Doc<"qualityStandards">[]> {
  const rows = await ctx.db
    .query("qualityStandards")
    .withIndex("by_company_key_version", (q) => q.eq("companyId", companyId))
    .take(300);
  return rows.filter((row) => row.status === "published" && (row.level === "company" || row.level === "service"));
}
