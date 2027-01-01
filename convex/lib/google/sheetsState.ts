/** Where Google Sheets stands for a company: its card on the Integrations page, its own page, and chat. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { activeConnection } from "./connection";
import { enabledFeatures } from "./features";

/** How many spreadsheets a company keeps chosen at once. Choosing one more replaces the oldest. */
export const MAX_SOURCES = 20;

export type SheetsState = "not_connected" | "connected" | "reconnect_required" | "access_removed" | "disconnected";

/** Where Google Sheets stands for a company, for its card on the Integrations page and for its own page. */
export async function sheetsState(ctx: QueryCtx, companyId: Id<"companies">): Promise<{ state: SheetsState; connection: Doc<"googleConnections"> | null; sources: Doc<"googleSheetSources">[] }> {
  const connection = await activeConnection(ctx, companyId, "sheets");
  if (!connection) {
    const before = await ctx.db.query("googleConnections").withIndex("by_company_feature", (q) => q.eq("companyId", companyId).eq("feature", "sheets")).first();
    return { state: before ? "disconnected" : "not_connected", connection: null, sources: [] };
  }
  const sources = await ctx.db.query("googleSheetSources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(MAX_SOURCES + 5);
  if (connection.status === "expired" || !enabledFeatures(connection.grantedScopes).includes("sheets")) return { state: "reconnect_required", connection, sources };
  if (sources.some((s) => s.status === "access_removed")) return { state: "access_removed", connection, sources };
  return { state: "connected", connection, sources };
}
