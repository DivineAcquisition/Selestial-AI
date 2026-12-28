/**
 * Whether Selestial's own account with an AI provider can still pay. OpenAI refuses every request once the account is out
 * of credit or over a spend or usage limit (errors.ts, `provider_account`), and nothing but a person fixing it helps.
 *
 * Two things say so: a customer's request that was refused or answered (usage.ts recordUsage), and an hourly check of a
 * few tokens (convex/providerHealth.ts), so staff can hear before a customer does. Only a change is written down. The
 * `provider_health` operations check turns a refusal into an incident, which alerts staff and clears once a request goes
 * through.
 *
 * It names the provider and the kind of failure only: never a company, a prompt or the provider's own words.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

/** The providers whose account is watched. */
export const WATCHED_ACCOUNTS = ["openai"] as const;
export type WatchedAccount = (typeof WATCHED_ACCOUNTS)[number];
const watched = (provider: string): provider is WatchedAccount => (WATCHED_ACCOUNTS as readonly string[]).includes(provider);

/** The last thing known about the account. Null: it was never refused. */
export async function accountState(ctx: QueryCtx | MutationCtx, provider: WatchedAccount): Promise<Doc<"opsSignals"> | null> {
  const rows = ctx.db
    .query("opsSignals")
    .withIndex("by_kind_at", (q) => q.eq("kind", "ai_account"))
    .order("desc");
  for await (const row of rows) if (row.source === provider) return row;
  return null;
}

/** Writes down that the account was refused, or that it pays again. Says nothing when nothing changed. */
export async function noteAccount(ctx: MutationCtx, provider: string, outcome: "ok" | "refused"): Promise<void> {
  if (!watched(provider)) return;
  const last = await accountState(ctx, provider);
  if ((last?.outcome ?? "ok") === outcome) return;
  // One row per provider: the incident keeps the history.
  if (last) await ctx.db.delete(last._id);
  await ctx.db.insert("opsSignals", { kind: "ai_account", source: provider, detail: outcome === "refused" ? "provider_account" : "A request went through.", at: Date.now(), outcome });
}
