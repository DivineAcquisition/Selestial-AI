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
// The presenter demo's network firewall, installed for this function file too (convex/presenterFirewall.test.ts).
import "./lib/presenter/identity";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { jobberAccess } from "./jobberAccess";
import { ConnectorError, type Fetcher } from "./lib/connectors/common";
import { readSchema, summarize, type SchemaSummary } from "./lib/connectors/jobberSchema";
import { graphql, listable, listQuery } from "./lib/jobber/api";
import { RECORD_KINDS } from "./lib/jobber/schema";
import { mutationNames, WRITES, type WriteKind } from "./lib/jobber/writes";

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

// ── Phase 5: checking what the code relies on against a live Jobber testing account ─────────────────

/** The status words Selestial compares against, by record type (findings, follow-ups, the 12-month window). */
export const EXPECTED_STATUS: Record<string, string[]> = {
  quote: ["awaiting_response", "changes_requested", "approved", "converted", "archived"],
  request: ["new"],
  visit: ["completed"],
  job: ["archived"],
};
/** Webhook topics the sync relies on: one change topic per record type it keeps. */
export const EXPECTED_TOPICS = ["CLIENT_UPDATE", "PROPERTY_UPDATE", "REQUEST_UPDATE", "QUOTE_UPDATE", "JOB_UPDATE", "VISIT_UPDATE", "INVOICE_UPDATE", "APP_DISCONNECT"];

const normWord = (s: string) => s.toLowerCase().replace(/ \(deprecated\)$/, "").replace(/[^a-z]+/g, "_");

export type LiveCheck = {
  account: string | null;
  /** Each list query Selestial sends, read once: whether Jobber accepted it, and how many records came back (no record content). */
  queries: { kind: string; ok: boolean; records: number; errors: string[] }[];
  /** Each expected status word, and whether any enum in the account's schema has it. */
  statuses: { kind: string; word: string; found: boolean }[];
  topics: { topic: string; found: boolean }[];
  /** The candidate change mutations: whether the schema lists them, and the visit mutations it does list, to correct the candidates. */
  writes: { kind: string; mutation: string; found: boolean; verifiedInCode: boolean }[];
  visitMutations: string[];
};

/**
 * Phase 5's live check (docs/integrations/jobber/phase-5.md). Read-only: it reads the schema and the first page
 * of each record type, and returns only whether each query worked, counts, and API names. It changes nothing in
 * Jobber and returns no client, job or other business data. Run it for the company connected to the testing account:
 *
 *   npx convex run --prod jobberSchema:verify '{"companyId":"<id>"}'
 */
export const verify = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<{ ok: true; check: LiveCheck } | { ok: false; problem: string }> => {
    const found = await ctx.runQuery(internal.jobberSchema.target, args);
    if (!found.ok) return { ok: false, problem: found.problem };
    const pause = fetcher ? yieldForTests : async (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    try {
      const token = await jobberAccess(ctx, found.connectionId, go, fetcher ? yieldForTests : undefined);
      const schema = summarize(await readSchema(go, token));
      const mutations = mutationNames(schema.mutations);
      await ctx.runMutation(internal.jobberSchema.storeWrites, { connectionId: found.connectionId, version: schema.version, mutations });
      const queries: LiveCheck["queries"] = [];
      const now = Date.now();
      for (const kind of RECORD_KINDS.filter(listable)) {
        try {
          const variables: Record<string, unknown> = kind === "visit" ? { after: null, from: new Date(now - 30 * 86_400_000).toISOString(), to: new Date(now + 30 * 86_400_000).toISOString() } : { after: null };
          const { data, errors } = await graphql<Record<string, { nodes?: unknown[] } | null>>(go, token, listQuery(kind), variables, pause);
          const list = Object.values(data)[0];
          queries.push({ kind, ok: errors.length === 0 && Boolean(list), records: list?.nodes?.length ?? 0, errors: errors.slice(0, 3) });
        } catch (error) {
          queries.push({ kind, ok: false, records: 0, errors: [error instanceof ConnectorError ? error.message : "The query failed."] });
        }
      }
      const enumWords = new Set(Object.values(schema.enums).flat().map(normWord));
      const topics = new Set(schema.webhookTopics.map((t) => t.replace(/ \(deprecated\)$/, "")));
      return {
        ok: true,
        check: {
          account: found.account,
          queries,
          statuses: Object.entries(EXPECTED_STATUS).flatMap(([kind, words]) => words.map((word) => ({ kind, word, found: enumWords.has(word) }))),
          topics: EXPECTED_TOPICS.map((topic) => ({ topic, found: topics.has(topic) })),
          writes: (Object.keys(WRITES) as WriteKind[]).map((kind) => ({ kind, mutation: WRITES[kind].mutation, found: mutations.includes(WRITES[kind].mutation), verifiedInCode: WRITES[kind].verified })),
          visitMutations: mutations.filter((m) => /^visit/i.test(m)).sort(),
        },
      };
    } catch (error) {
      return { ok: false, problem: error instanceof ConnectorError ? error.message : "Jobber couldn't be reached. Try again in a few minutes." };
    }
  },
});
