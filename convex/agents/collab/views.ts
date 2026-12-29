/** Small read-only shapes shared by the screens' queries (convex/agentCollab.ts). */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { watchWords } from "./subscriptions";

/** What agents still wait to hear about for one conversation. */
export async function subscriptionsOf(ctx: QueryCtx | MutationCtx, conversationId: Id<"agentConversations">) {
  const rows = await ctx.db
    .query("agentSubscriptions")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId).eq("status", "active"))
    .take(20);
  const seen = new Set<string>();
  const out = [];
  for (const row of rows) {
    const words = `${watchWords(row)}${row.subject.startsWith("area:") ? ` in ${row.subject.slice(5)}` : ""}`;
    if (seen.has(words)) continue;
    seen.add(words);
    out.push({ id: row._id, words, until: row.expiresAt });
  }
  return out;
}
