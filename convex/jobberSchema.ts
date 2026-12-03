/**
 * Checks what Jobber's API really allows, for the capability matrix (docs/integrations/jobber/phase-1.md).
 *
 * Run by someone with access to the deployment, for a company connected to a Jobber testing account:
 *
 *   npx convex run --prod jobberSchema:inspect '{"companyId":"<id>"}'
 *
 * It refreshes the company's Jobber sign-in (keeping the rotated refresh token first, as every Jobber call
 * does), reads only the shape of the API, and returns a summary: queries, mutations and their inputs, the
 * record types, enums and webhook topics. No business record is read and no token is returned or logged.
 * It is an internal action, so no browser or signed-in member can call it.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalQuery } from "./_generated/server";
import { setConnectorFetchForTests } from "./connectors";
import { ConnectorError, type Fetcher } from "./lib/connectors/common";
import { jobberApp, refreshTokens } from "./lib/connectors/jobber";
import { readSchema, summarize, type SchemaSummary } from "./lib/connectors/jobberSchema";
import { unseal } from "./lib/recruiter/secrets";

/** A read still running after this long is treated as stopped (the same limit as convex/connectors.ts). */
const READ_STALE = 15 * 60 * 1000;

let fetcher: Fetcher | null = null;
/** Tests only. */
export function setSchemaFetchForTests(next: Fetcher | null) {
  fetcher = next;
  setConnectorFetchForTests(next);
}
const go: Fetcher = (url, init) => (fetcher ?? fetch)(url, init);

export const target = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<{ ok: false; problem: string } | { ok: true; connectionId: Id<"connectorConnections">; account: string | null }> => {
    const connection = await ctx.db
      .query("connectorConnections")
      .withIndex("by_company_system", (q) => q.eq("companyId", args.companyId).eq("system", "jobber"))
      .order("desc")
      .first();
    if (!connection || connection.status !== "connected") return { ok: false, problem: "This company has no working Jobber connection." };
    const read = await ctx.db
      .query("connectorReads")
      .withIndex("by_company_started", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .first();
    // Two refreshes at once would spend the same refresh token twice, and Jobber ends the connection.
    if (read?.status === "reading" && read.startedAt > Date.now() - READ_STALE)
      return { ok: false, problem: "A Jobber read is running for this company. Try again when it has finished." };
    return { ok: true, connectionId: connection._id, account: connection.account ?? null };
  },
});

export const inspect = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<{ ok: true; account: string | null; schema: SchemaSummary } | { ok: false; problem: string }> => {
    const found = await ctx.runQuery(internal.jobberSchema.target, args);
    if (!found.ok) return { ok: false, problem: found.problem };
    const app = jobberApp();
    if (!app) return { ok: false, problem: "JOBBER_CLIENT_ID and JOBBER_CLIENT_SECRET aren't set on this deployment." };
    const credential = await ctx.runQuery(internal.connectors.credentialFor, { connectionId: found.connectionId });
    const secret = credential ? await unseal(credential.sealed, found.connectionId) : null;
    if (!secret) return { ok: false, problem: "The Jobber connection couldn't be read back. Connect Jobber again." };
    try {
      const tokens = await refreshTokens(app, secret, go);
      // Jobber has already retired the old refresh token: keep the new one before anything else.
      const stored = await ctx.runMutation(internal.connectors.rotate, { connectionId: found.connectionId, credential: tokens.refreshToken });
      if (!stored) return { ok: false, problem: "Jobber's new sign-in couldn't be stored safely, so nothing was read." };
      return { ok: true, account: found.account, schema: summarize(await readSchema(go, tokens.accessToken)) };
    } catch (error) {
      return { ok: false, problem: error instanceof ConnectorError ? error.message : "Jobber couldn't be reached. Try again in a few minutes." };
    }
  },
});
