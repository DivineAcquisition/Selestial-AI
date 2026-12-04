/**
 * Checks what Jobber's API really allows, for the capability matrix (docs/integrations/jobber/phase-1.md).
 *
 * Run by someone with access to the deployment, for a company connected to a Jobber testing account:
 *
 *   npx convex run --prod jobberSchema:inspect '{"companyId":"<id>"}'
 *
 * It uses the company's Jobber sign-in through the shared, lease-guarded access (convex/jobberAccess.ts), reads
 * only the shape of the API, and returns a summary: queries, mutations and their inputs, the
 * record types, enums and webhook topics. No business record is read and no token is returned or logged.
 * It is an internal action, so no browser or signed-in member can call it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { jobberAccess } from "./jobberAccess";
import { ConnectorError, type Fetcher } from "./lib/connectors/common";
import { readSchema, summarize, type SchemaSummary } from "./lib/connectors/jobberSchema";
import { mutationNames } from "./lib/jobber/writes";

let fetcher: Fetcher | null = null;
/** Tests only. */
export function setSchemaFetchForTests(next: Fetcher | null) {
  fetcher = next;
}
const go: Fetcher = (url, init) => (fetcher ?? fetch)(url, init);
/** Tests: a pause that lets other work run, without real time passing. */
const yieldForTests = async () => {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
};

export const target = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<{ ok: false; problem: string } | { ok: true; connectionId: Id<"connectorConnections">; account: string | null }> => {
    const connection = await ctx.db
      .query("connectorConnections")
      .withIndex("by_company_system", (q) => q.eq("companyId", args.companyId).eq("system", "jobber"))
      .order("desc")
      .first();
    if (!connection || connection.status !== "connected") return { ok: false, problem: "This company has no working Jobber connection." };
    return { ok: true, connectionId: connection._id, account: connection.account ?? null };
  },
});

export const inspect = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<{ ok: true; account: string | null; schema: SchemaSummary } | { ok: false; problem: string }> => {
    const found = await ctx.runQuery(internal.jobberSchema.target, args);
    if (!found.ok) return { ok: false, problem: found.problem };
    try {
      // The shared, lease-guarded sign-in (convex/jobberAccess.ts): safe while a sync or read is running.
      const token = await jobberAccess(ctx, found.connectionId, go, fetcher ? yieldForTests : undefined);
      const schema = summarize(await readSchema(go, token));
      // Which changes this account's API offers. A change is offered only when it is also verified in code (lib/jobber/writes.ts).
      await ctx.runMutation(internal.jobberSchema.storeWrites, { connectionId: found.connectionId, version: schema.version, mutations: mutationNames(schema.mutations) });
      return { ok: true, account: found.account, schema };
    } catch (error) {
      return { ok: false, problem: error instanceof ConnectorError ? error.message : "Jobber couldn't be reached. Try again in a few minutes." };
    }
  },
});

/** Keeps the account's mutation names on the connection. What Jobber refused before stays refused until reconnecting. */
export const storeWrites = internalMutation({
  args: { connectionId: v.id("connectorConnections"), version: v.string(), mutations: v.array(v.string()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    await ctx.db.patch(connection._id, { jobberWrites: { checkedAt: Date.now(), version: args.version, mutations: args.mutations.slice(0, 2000), refused: connection.jobberWrites?.refused ?? [] } });
    return null;
  },
});
