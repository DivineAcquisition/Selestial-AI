/** The company's services as Finance sees them: for taxed services, invoice lines and expense links. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

/**
 * The company's active services, by the id its visits carry (`serviceSnapshot.serviceId`), which is their key in
 * Services. Taxed services are chosen from these.
 */
export async function companyServices(ctx: QueryCtx & { companyId: Id<"companies">; company: Doc<"companies"> }): Promise<{ id: string; name: string }[]> {
  const rows = await ctx.db
    .query("services")
    .withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId))
    .take(500);
  return rows.filter((s) => s.status === "active" && s.publishedVersion !== undefined).map((s) => ({ id: s.key, name: s.name }));
}

