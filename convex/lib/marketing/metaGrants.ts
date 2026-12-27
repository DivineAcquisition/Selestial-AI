/** The Meta permissions a company has given, and which one a step may use (convex/marketingMetaAccess.ts). */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { GrantCapability } from "./metaCapabilities";
import { metaApp, type Fetch, type MetaApp } from "./meta";
import { SIMULATED_APP, simulatedMeta } from "./metaSimulator";

type Ctx = QueryCtx | MutationCtx;
export type Grant = Doc<"marketingMetaGrants">;
export const grantBinding = (id: Id<"marketingMetaGrants">) => `marketing-meta-grant:${id}`;

/** The company's connection for one capability: connected, else the one that needs the Owner. */
export async function liveGrant(ctx: Ctx, companyId: Id<"companies">, capability: GrantCapability): Promise<Grant | null> {
  for (const status of ["connected", "needs_attention"] as const) {
    const row = await ctx.db
      .query("marketingMetaGrants")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("capability", capability).eq("status", status))
      .order("desc")
      .first();
    if (row) return row;
  }
  return null;
}

/** The last one there was, connected or not, for saying what happened to it. */
export async function lastGrant(ctx: Ctx, companyId: Id<"companies">, capability: GrantCapability): Promise<Grant | null> {
  const live = await liveGrant(ctx, companyId, capability);
  if (live) return live;
  const rows = await ctx.db
    .query("marketingMetaGrants")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("capability", capability).eq("status", "disconnected"))
    .order("desc")
    .take(20);
  // A sign-in that was never finished was never a connection.
  return rows.find((row) => row.assetId !== undefined) ?? null;
}

/** Every company receiving this Page's leads. Usually one; two brands of one business can share a Page and use different forms. */
export async function grantsOnPage(ctx: Ctx, pageId: string): Promise<Grant[]> {
  return ctx.db
    .query("marketingMetaGrants")
    .withIndex("by_asset", (q) => q.eq("capability", "leads").eq("assetId", pageId).eq("status", "connected"))
    .take(20);
}

/** Meta itself, or the sandbox's simulator for a connection the simulator made. Never the simulator anywhere else. */
export function fetcherFor(row: { simulated?: boolean } | null | undefined): Fetch | undefined {
  return row?.simulated ? simulatedMeta() : undefined;
}

/** Which Meta app asks. A simulated connection never uses the real one, so nothing real is signed for the simulator. */
export const appFor = (row: { simulated?: boolean } | null | undefined): MetaApp | null => (row?.simulated ? SIMULATED_APP : metaApp());
