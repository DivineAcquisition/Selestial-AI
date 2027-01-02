/**
 * Keeping Jobber in sync (docs/integrations/jobber/phase-1.md). Jobber owns its records; Selestial reads them.
 *
 * Starting: the Owner starts the first import (`start`) on Operate. It reads, page by page, Jobber's team
 * members, clients with all their properties, requests, quotes, jobs, visits (the last 12 months and
 * everything upcoming) and invoices. Each page is stored with its cursor in the same step, so an interrupted
 * import resumes where it stopped and never stores a record twice.
 *
 * Clients become Selestial clients: one imported before is found again; one that may be a client Selestial
 * already has is held for a person to decide (`resolveClient`), never merged on a guess. Properties become
 * properties of that client. Everything else stays in `jobberRecords`, linked to the client and property, and
 * no workflow acts on it by itself. Contact details from Jobber are never permission to text or email.
 *
 * Changes arrive as Jobber's signed webhooks (convex/http.ts): each is accepted at once, then the record is
 * read from Jobber, so a duplicate or late delivery changes nothing (an older version never replaces a newer
 * one). A reconciliation every six hours catches what webhooks missed and marks what Jobber no longer lists.
 *
 * Disconnecting stops the sync and every queued read at once, removes Selestial from the Jobber account, and
 * applies the Owner's choice for the records already brought in: keep them as a snapshot, or remove them.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { createClient } from "./clientImports";
import { jobberAccess } from "./jobberAccess";
import { queueRefresh } from "./jobberFindings";
import { afterRecordChanged, stopActions } from "./jobberActions";
import { isInvited } from "./lib/jobber/invites";
import { verifiedPlan } from "./lib/billing/access";
import { isFullPlan } from "./lib/billing/catalog";
import { companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { possibleDuplicates, refreshClient } from "./lib/clients/directory";
import { customerNumberChanged } from "./lib/compliance/permissions";
import { phoneKeyOf } from "./lib/compliance/recipients";
import { ConnectorError, type Fetcher } from "./lib/connectors/common";
import { jobberApp, jobberNumber, jobberRedirect } from "./lib/connectors/jobber";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { CLIENT_PROPERTIES_QUERY, DISCONNECT_MUTATION, graphql, inWindow, listable, listQuery, morePropertiesAfter, oneQuery, PROPERTY_PAGE, propertyRecords, toRecords, type RecordInput, type Wait } from "./lib/jobber/api";
import { choosableKindValidator, jobberAgentValidator, kindsOf, recordInputValidator, RECORD_KINDS, recordKindValidator, type ChoosableKind, type JobberAgent, type RecordKind } from "./lib/jobber/schema";
import { meaningOf } from "./lib/jobber/webhook";
import { customerErased, erasedJobberFields, eraseJobberClient } from "./lib/trust/erase";
import { cleanAddress } from "./properties";

const DAY = 24 * 60 * 60 * 1000;
/** The Owner's decision: the last 12 months and everything upcoming. */
const HISTORY = 365 * DAY;
const UPCOMING = 2 * 365 * DAY;
const RECONCILE_EVERY = 6 * 60 * 60 * 1000;
const RECONCILE_WINDOW = 30 * DAY;
const STEP_LEASE = 5 * 60 * 1000;
const MAX_EVENT_ATTEMPTS = 5;
/** Further pages of one client's properties read at most (over 10,000 properties); past that, the reason is shown. */
const MAX_PROPERTY_PAGES = 100;
/** Records of one type handled per pass when the Owner's keep-or-remove choice is applied. */
const CHOICE_BATCH = 200;
/** Where clients the sync creates say they came from, apart from the one-time import ("import:jobber"). */
const SYNC_SOURCE = "jobber-sync";

let fetcher: Fetcher | null = null;
let waiter: Wait | null = null;
/** Tests only: every request to Jobber goes here, and waits return at once. */
export function setJobberSyncFetchForTests(next: Fetcher | null) {
  fetcher = next;
  // A pause that lets other work run, without real time passing.
  waiter = next
    ? async () => {
        for (let i = 0; i < 50; i += 1) await Promise.resolve();
      }
    : null;
}
export const go: Fetcher = (url, init) => (fetcher ?? fetch)(url, init);
export const wait: Wait = (ms) => (waiter ? waiter(ms) : new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function jobberConnection(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">) {
  return ctx.db
    .query("connectorConnections")
    .withIndex("by_company_system", (q) => q.eq("companyId", companyId).eq("system", "jobber"))
    .order("desc")
    .first();
}

async function runningRun(ctx: { db: QueryCtx["db"] }, connectionId: Id<"connectorConnections">) {
  const latest = await ctx.db
    .query("jobberSyncRuns")
    .withIndex("by_connection_started", (q) => q.eq("connectionId", connectionId))
    .order("desc")
    .first();
  return latest?.status === "running" ? latest : null;
}

/** A connection the sync may use: connected, with a verified Jobber account, not being disconnected. */
export const usable = (c: Doc<"connectorConnections"> | null): c is Doc<"connectorConnections"> & { jobberAccountId: string } =>
  Boolean(c && c.system === "jobber" && c.status === "connected" && c.jobberAccountId && !c.recordChoice);

const SYNC_STEPS = RECORD_KINDS.filter(listable);

type Sync = NonNullable<Doc<"connectorConnections">["sync"]>;

/**
 * The record types whose history still has to be read once this run is over. A long look back that stopped part way (an
 * outage, a sign-in that ended) left pages nobody reads again: the usual check looks back 30 days only, and used to clear
 * the reason and say the account was in sync. They are kept here until one reads the whole twelve months.
 */
function unreadAfter(sync: Sync, run: Pick<Doc<"jobberSyncRuns">, "steps" | "since" | "startedAt">): RecordKind[] | undefined {
  const lookedBack = run.startedAt - run.since;
  const left = new Set<RecordKind>(sync.unread ?? []);
  for (const step of run.steps) {
    if (step.done && !step.stopped) {
      if (lookedBack > HISTORY - DAY) left.delete(step.kind);
    } else if (lookedBack > RECONCILE_WINDOW + DAY) left.add(step.kind);
  }
  return left.size ? [...left] : undefined;
}

/** How far back a check that runs by itself looks: 30 days, to before the last one when that is longer ago, or everything still unread. */
function checkSince(sync: Sync, now: number): number {
  if (sync.unread?.length) return now - HISTORY;
  return Math.max(now - HISTORY, Math.min(now - RECONCILE_WINDOW, (sync.lastSyncAt ?? now) - DAY));
}

async function createRun(ctx: MutationCtx, connection: Doc<"connectorConnections">, kind: "initial" | "reconcile", since: number, startedBy?: Id<"members">, only?: RecordKind[]) {
  const now = Date.now();
  // Only what the Owner chose to bring over is read.
  const chosen = new Set(only ?? kindsOf(connection.jobberSetup));
  const steps = (kind === "initial" ? SYNC_STEPS : SYNC_STEPS.filter((k) => k !== "user" || connection.sync?.unread?.includes("user"))).filter((k) => chosen.has(k)).map((k) => ({ kind: k, cursor: null, done: false, fetched: 0 }));
  const runId = await ctx.db.insert("jobberSyncRuns", { companyId: connection.companyId, connectionId: connection._id, kind, status: "running", steps, since, leaseUntil: 0, attempts: 0, startedBy, startedAt: now });
  await ctx.scheduler.runAfter(0, internal.jobberSync.step, { runId });
  return runId;
}

// ── Starting ─────────────────────────────────────────────────────────────────────────────────────

/** The Owner starts keeping Jobber in sync. Operate only. Starting again while it runs returns the same run. */
export const start = ownerMutation({
  fullPlan: true,
  args: { kinds: v.optional(v.array(choosableKindValidator)), agents: v.optional(v.array(jobberAgentValidator)) },
  handler: async (ctx, args) => {
    const plan = verifiedPlan(ctx.company);
    if (!plan || !isFullPlan(plan)) throw userError("Keeping Jobber in sync is part of Operate. Choose Operate in Plan & Usage to turn it on.", "plan");
    const connection = await jobberConnection(ctx, ctx.companyId);
    if (!connection || connection.status !== "connected") throw userError("Connect Jobber first.");
    if (!connection.jobberAccountId) throw userError("Connect Jobber again so Selestial can confirm which Jobber account this is.");
    const running = await runningRun(ctx, connection._id);
    if (running) return { runId: running._id };
    const since = Date.now() - HISTORY;
    const jobberSetup = args.kinds || args.agents ? setupOf(args.kinds, args.agents, ctx.member._id) : connection.jobberSetup;
    await ctx.db.patch(connection._id, { jobberSetup, sync: { ...(connection.sync ?? {}), state: "importing", since, problem: undefined } });
    const runId = await createRun(ctx, { ...connection, jobberSetup }, connection.sync?.initialDoneAt ? "reconcile" : "initial", since, ctx.member._id);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "jobber.sync_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: {} });
    return { runId };
  },
});

function setupOf(kinds: ChoosableKind[] | undefined, agents: JobberAgent[] | undefined, chosenBy: Id<"members">) {
  return { kinds: [...new Set(kinds ?? (["request", "quote", "job", "invoice", "user"] as ChoosableKind[]))], agents: [...new Set(agents ?? (["sales", "dispatch", "retention", "care"] as JobberAgent[]))], chosenAt: Date.now(), chosenBy };
}

/**
 * The Owner changes what Selestial brings over, or which agents use it. A record type added later is imported
 * on its own (12 months and everything upcoming). A record type can't be dropped while syncing: what was
 * brought in would go stale without saying so. Disconnecting, with its keep-or-remove choice, is the way out.
 */
export const updateSetup = ownerMutation({
  fullPlan: true,
  args: { kinds: v.array(choosableKindValidator), agents: v.array(jobberAgentValidator) },
  handler: async (ctx, args) => {
    const connection = await jobberConnection(ctx, ctx.companyId);
    if (!usable(connection)) throw userError("Connect Jobber first.");
    const before = kindsOf(connection.jobberSetup);
    const after = kindsOf({ kinds: args.kinds });
    if (connection.sync && before.some((kind) => !after.includes(kind))) {
      throw userError("Record types already being kept in sync can't be turned off here. To stop syncing them, disconnect Jobber and choose what happens to the records.");
    }
    const added = after.filter((kind) => !before.includes(kind));
    if (added.length && (await runningRun(ctx, connection._id))) throw userError("Wait for the current import to finish, then add more.");
    const jobberSetup = setupOf(args.kinds, args.agents, ctx.member._id);
    await ctx.db.patch(connection._id, { jobberSetup });
    if (added.length && connection.sync) {
      const since = Date.now() - HISTORY;
      await ctx.db.patch(connection._id, { sync: { ...connection.sync, state: "importing", problem: undefined } });
      await createRun(ctx, { ...connection, jobberSetup }, "initial", since, ctx.member._id, added);
    }
    await ctx.scheduler.runAfter(0, internal.jobberFindings.refresh, { companyId: ctx.companyId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "jobber.setup_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { kinds: after.join(","), agents: args.agents.join(",") } });
    return { added };
  },
});

// ── One step of a run: one page of one record type ─────────────────────────────────────────────

export const claimStep = internalMutation({
  args: { runId: v.id("jobberSyncRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const connection = await ctx.db.get(run.connectionId);
    if (!usable(connection)) {
      await ctx.db.patch(run._id, { status: "cancelled", finishedAt: Date.now(), problem: "Jobber isn't connected." });
      return null;
    }
    const now = Date.now();
    if (run.leaseUntil > now) return null;
    const index = run.steps.findIndex((s) => !s.done);
    if (index < 0) return { finish: true as const };
    await ctx.db.patch(run._id, { leaseUntil: now + STEP_LEASE, attempts: run.attempts + 1 });
    return { finish: false as const, connectionId: run.connectionId, kind: run.steps[index].kind, cursor: run.steps[index].cursor, since: run.since };
  },
});

export const advance = internalMutation({
  args: { runId: v.id("jobberSyncRuns"), kind: recordKindValidator, cursor: v.union(v.string(), v.null()), fetched: v.number(), problem: v.optional(v.string()), stopped: v.optional(v.boolean()), retryIn: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const steps = run.steps.map((s) =>
      s.kind !== args.kind || s.done
        ? s
        : { ...s, cursor: args.cursor, done: args.retryIn === undefined && args.cursor === null, fetched: s.fetched + args.fetched, ...(args.problem ? { problem: args.problem } : {}), ...(args.stopped ? { stopped: true } : {}) },
    );
    await ctx.db.patch(run._id, { steps, leaseUntil: 0, attempts: args.retryIn === undefined ? 0 : run.attempts });
    await ctx.scheduler.runAfter(args.retryIn ?? 0, internal.jobberSync.step, { runId: run._id });
    return null;
  },
});

export const step = internalAction({
  args: { runId: v.id("jobberSyncRuns") },
  handler: async (ctx, args): Promise<null> => {
    const claimed = await ctx.runMutation(internal.jobberSync.claimStep, args);
    if (!claimed) return null;
    if (claimed.finish) {
      await ctx.runMutation(internal.jobberSync.finishRun, args);
      return null;
    }
    const { connectionId, kind, cursor, since } = claimed;
    try {
      const token = await jobberAccess(ctx, connectionId, go, wait);
      const root = { user: "users", client: "clients", request: "requests", quote: "quotes", job: "jobs", visit: "visits", invoice: "invoices", property: "" }[kind];
      const variables: Record<string, unknown> = { after: cursor };
      if (kind === "visit") Object.assign(variables, { from: new Date(since).toISOString(), to: new Date(Date.now() + UPCOMING).toISOString() });
      const { data, errors } = await graphql<Record<string, { nodes?: Record<string, unknown>[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } } | null>>(go, token, listQuery(kind), variables, wait);
      const page = data[root];
      if (!page) throw new ConnectorError("failed", errors[0] ? `Jobber didn't list ${kind}s: ${errors[0]}` : `Jobber didn't list ${kind}s.`);
      const read = await withAllProperties(token, kind, page.nodes ?? []);
      const records = read.records.filter((r) => inWindow(r, since));
      await applyAll(ctx, connectionId, records, args.runId);
      const next = page.pageInfo?.hasNextPage && page.pageInfo.endCursor ? page.pageInfo.endCursor : null;
      const problem = errors.length ? `Some ${kind} details couldn't be read: ${errors[0]}` : (read.problem ?? undefined);
      await ctx.runMutation(internal.jobberSync.advance, { runId: args.runId, kind, cursor: next, fetched: records.length, problem });
    } catch (error) {
      const known = error instanceof ConnectorError ? error : null;
      if (known?.kind === "auth") {
        await ctx.runMutation(internal.jobberSync.failRun, { runId: args.runId, problem: known.message });
        return null;
      }
      if (known?.kind === "limit") {
        // Wait for Jobber's bucket; the page is read again from the same cursor.
        await ctx.runMutation(internal.jobberSync.advance, { runId: args.runId, kind, cursor, fetched: 0, retryIn: 60_000 });
        return null;
      }
      // This record type stops here with the reason shown; the other types still sync.
      await ctx.runMutation(internal.jobberSync.advance, { runId: args.runId, kind, cursor: null, fetched: 0, stopped: true, problem: known?.message ?? `Jobber's ${kind}s couldn't be read.` });
    }
    return null;
  },
});

/**
 * Jobber's nodes as records, with every property of each client: the first page comes with the client and the
 * rest are read here, page by page. A client whose properties couldn't all be read keeps those that were, and the
 * reason is returned to be shown. Signing in again, or Jobber asking to slow down, stops the read as a whole.
 */
async function withAllProperties(token: string, kind: RecordKind, nodes: Record<string, unknown>[]): Promise<{ records: RecordInput[]; problem: string | null }> {
  const records: RecordInput[] = [];
  let problem: string | null = null;
  for (const node of nodes) {
    const read = toRecords(kind, node);
    records.push(...read);
    const clientId = kind === "client" ? read[0]?.jobberId : undefined;
    let after = clientId ? morePropertiesAfter(node.clientProperties) : null;
    for (let pages = 0; clientId && after; pages += 1) {
      if (pages >= MAX_PROPERTY_PAGES) {
        problem = `Only the first ${((pages + 1) * PROPERTY_PAGE).toLocaleString("en-US")} properties of a client were read.`;
        break;
      }
      try {
        const { data, errors } = await graphql<{ client?: { clientProperties?: unknown } | null }>(go, token, CLIENT_PROPERTIES_QUERY, { id: clientId, propertiesAfter: after }, wait);
        const properties = data.client?.clientProperties;
        if (!properties) throw new ConnectorError("failed", errors[0] ?? "Jobber didn't list them.");
        records.push(...propertyRecords(clientId, properties));
        after = morePropertiesAfter(properties);
      } catch (error) {
        if (error instanceof ConnectorError && (error.kind === "auth" || error.kind === "limit")) throw error;
        problem = `Some properties of a client with many couldn't be read${error instanceof ConnectorError ? `: ${error.message}` : "."}`;
        break;
      }
    }
  }
  return { records, problem };
}

/** Stores records, then links each client on its own (finding a possible duplicate reads many clients). */
async function applyAll(ctx: ActionCtx, connectionId: Id<"connectorConnections">, records: RecordInput[], runId?: Id<"jobberSyncRuns">) {
  for (let i = 0; i < records.length; i += 50) {
    const { clients } = await ctx.runMutation(internal.jobberSync.applyBatch, { connectionId, runId, records: records.slice(i, i + 50) });
    for (const recordId of clients) await ctx.runMutation(internal.jobberSync.linkClient, { recordId });
  }
}

export const failRun = internalMutation({
  args: { runId: v.id("jobberSyncRuns"), problem: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    await ctx.db.patch(run._id, { status: "failed", problem: args.problem, finishedAt: Date.now(), leaseUntil: 0 });
    const connection = await ctx.db.get(run.connectionId);
    if (connection?.sync) await ctx.db.patch(connection._id, { sync: { ...connection.sync, state: "attention", problem: args.problem, unread: unreadAfter(connection.sync, run) } });
    return null;
  },
});

export const finishRun = internalMutation({
  args: { runId: v.id("jobberSyncRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const problems = run.steps.filter((s) => s.problem);
    const now = Date.now();
    await ctx.db.patch(run._id, { status: problems.length ? "partial" : "done", finishedAt: now, leaseUntil: 0 });
    const connection = await ctx.db.get(run.connectionId);
    if (!connection?.sync) return null;
    const unread = unreadAfter(connection.sync, run);
    await ctx.db.patch(connection._id, {
      sync: {
        ...connection.sync,
        unread,
        state: problems.length || unread ? "partial" : "connected",
        problem: problems.length ? problems.map((s) => s.problem).join(" ") : unread ? connection.sync.problem : undefined,
        initialDoneAt: connection.sync.initialDoneAt ?? now,
        lastSyncAt: now,
      },
    });
    await ctx.scheduler.runAfter(0, internal.jobberSync.recount, { connectionId: connection._id });
    // What agents can notice is worked out from what was just read. Nothing is sent.
    await ctx.scheduler.runAfter(0, internal.jobberFindings.refresh, { companyId: run.companyId });
    // A reconciliation also checks the visits in its window that Jobber didn't list this time.
    if (run.kind === "reconcile") {
      const missing = await ctx.db
        .query("jobberRecords")
        .withIndex("by_company_kind_start", (q) => q.eq("companyId", run.companyId).eq("kind", "visit").gte("startsAt", Math.max(run.since, run.startedAt - RECONCILE_WINDOW)))
        .take(2000);
      let queued = 0;
      for (const record of missing) {
        if (queued >= 200) break;
        if (record.removedAt || record.detachedAt || record.seenRunId === run._id || record.connectionId !== connection._id) continue;
        await ctx.scheduler.runAfter(queued * 500, internal.jobberSync.verifyRecord, { recordId: record._id });
        queued += 1;
      }
    }
    return null;
  },
});

/**
 * When a record type's own first import finished, in the sync running now (null: not brought over yet). What that
 * import brought over is history, never a reason to contact anyone. A type added later (updateSetup) is imported
 * on its own, so its history runs to the end of that import, not the first one. Imports that finished before this
 * sync's first one (`initialDoneAt`) belong to an earlier sync of the connection and don't count.
 */
export async function firstImportedAt(ctx: { db: QueryCtx["db"] }, connection: Doc<"connectorConnections">, kind: RecordKind): Promise<number | null> {
  const first = connection.sync?.initialDoneAt;
  if (first === undefined) return null;
  const imports = await ctx.db
    .query("jobberSyncRuns")
    .withIndex("by_connection_kind_started", (q) => q.eq("connectionId", connection._id).eq("kind", "initial"))
    .order("desc")
    .take(100);
  let at: number | null = null;
  for (const run of imports) {
    if ((run.status !== "done" && run.status !== "partial") || run.finishedAt === undefined || run.finishedAt < first) continue;
    if (run.steps.some((s) => s.kind === kind) && (at === null || run.finishedAt < at)) at = run.finishedAt;
  }
  return at;
}

/** Counts what is kept from Jobber, one record type per read, so a large account stays within read limits. */
export const recount = internalAction({
  args: { connectionId: v.id("connectorConnections") },
  handler: async (ctx, args): Promise<null> => {
    const counts: Record<string, number> = {};
    let toReview = 0;
    for (const kind of RECORD_KINDS) {
      const counted = await ctx.runQuery(internal.jobberSync.countKind, { connectionId: args.connectionId, kind });
      counts[kind] = counted.kept;
      if (kind === "client") toReview = counted.toReview;
    }
    await ctx.runMutation(internal.jobberSync.saveCounts, { connectionId: args.connectionId, counts, toReview });
    return null;
  },
});

export const countKind = internalQuery({
  args: { connectionId: v.id("connectorConnections"), kind: recordKindValidator },
  handler: async (ctx, args) => {
    let kept = 0;
    let toReview = 0;
    for await (const row of ctx.db.query("jobberRecords").withIndex("by_connection_kind", (q) => q.eq("connectionId", args.connectionId).eq("kind", args.kind))) {
      if (row.removedAt) continue;
      kept += 1;
      if (row.kind === "client" && row.match && !row.customerId) toReview += 1;
    }
    return { kept, toReview };
  },
});

export const saveCounts = internalMutation({
  args: { connectionId: v.id("connectorConnections"), counts: v.record(v.string(), v.number()), toReview: v.number() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (connection?.sync) await ctx.db.patch(connection._id, { sync: { ...connection.sync, counts: args.counts, toReview: args.toReview } });
    return null;
  },
});

// ── Storing records ──────────────────────────────────────────────────────────────────────────────

async function recordOf(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">, kind: RecordKind, jobberId: string | undefined) {
  if (!jobberId) return null;
  return ctx.db
    .query("jobberRecords")
    .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", companyId).eq("kind", kind).eq("jobberId", jobberId))
    .first();
}

const digits = (value?: string) => (value ?? "").replace(/\D/g, "").slice(-10);

/** A cleaner whose email or phone matches a Jobber team member. Only ever a suggestion for a person to confirm. */
async function suggestCleaner(ctx: MutationCtx, companyId: Id<"companies">, record: RecordInput): Promise<Id<"cleaners"> | undefined> {
  const email = record.email?.toLowerCase();
  const phone = digits(record.phone);
  if (!email && phone.length < 10) return undefined;
  const cleaners = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId))
    .take(2000);
  return cleaners.find((c) => (email && c.email?.toLowerCase() === email) || (phone.length === 10 && digits(c.phone) === phone))?._id;
}

export const applyBatch = internalMutation({
  args: { connectionId: v.id("connectorConnections"), runId: v.optional(v.id("jobberSyncRuns")), records: v.array(recordInputValidator) },
  handler: async (ctx, args): Promise<{ clients: Id<"jobberRecords">[] }> => {
    const connection = await ctx.db.get(args.connectionId);
    // Records are only ever written to the company whose connection read them.
    if (!usable(connection)) return { clients: [] };
    const companyId = connection.companyId;
    const now = Date.now();
    const clients: Id<"jobberRecords">[] = [];
    for (const input of args.records) {
      const existing = await recordOf(ctx, companyId, input.kind, input.jobberId);
      // An older version of a record never replaces a newer one (late or repeated webhooks).
      if (existing && existing.jobberUpdatedAt && input.jobberUpdatedAt && input.jobberUpdatedAt < existing.jobberUpdatedAt) {
        await ctx.db.patch(existing._id, { seenRunId: args.runId ?? existing.seenRunId, fetchedAt: now });
        continue;
      }
      const client = input.parent.clientId ? await recordOf(ctx, companyId, "client", input.parent.clientId) : null;
      const property = input.parent.propertyId ? await recordOf(ctx, companyId, "property", input.parent.propertyId) : null;
      const links: Partial<Doc<"jobberRecords">> = {};
      if (input.kind !== "client" && input.kind !== "property" && input.kind !== "user") {
        if (client?.customerId) links.customerId = client.customerId;
        if (property?.propertyId) links.propertyId = property.propertyId;
      }
      // The person it is about was erased (convex/lib/trust/erase.ts): Jobber's name, contact details and addresses for
      // it are never stored again, nor for a property added in Jobber afterwards to an erased client.
      const erasedAt = existing?.erasedAt ?? (input.kind === "property" ? client?.erasedAt : undefined);
      const fields: RecordInput = erasedAt && (input.kind === "client" || input.kind === "property" || input.kind === "user") ? { ...input, ...erasedJobberFields(input.kind) } : input;
      if (input.kind === "user" && !existing?.cleanerId) links.suggestedCleanerId = await suggestCleaner(ctx, companyId, fields);
      const row = { ...fields, ...links, erasedAt, connectionId: connection._id, accountId: connection.jobberAccountId, fetchedAt: now, seenRunId: args.runId ?? existing?.seenRunId, removedAt: undefined, removedWhy: undefined, detachedAt: undefined };
      let recordId: Id<"jobberRecords">;
      if (existing) {
        const { _id, _creationTime, ...kept } = existing;
        void _creationTime;
        await ctx.db.replace(_id, { ...kept, ...row });
        recordId = existing._id;
        // Anything prepared on the old version is checked against the new one.
        await afterRecordChanged(ctx, recordId);
      } else recordId = await ctx.db.insert("jobberRecords", { companyId, ...row });
      if (input.kind === "client") clients.push(recordId);
      if (input.kind === "property" && client?.customerId) await linkProperty(ctx, recordId);
    }
    return { clients };
  },
});

/** Jobber's contact fields on the Selestial client. Only Jobber's own fields are changed. */
async function writeClientFields(ctx: MutationCtx, customer: Doc<"customers">, record: Doc<"jobberRecords">) {
  // An erased client stays erased: nothing from Jobber is written back to them, and Jobber's copy here is blanked.
  if (record.erasedAt) return;
  if (await customerErased(ctx, customer)) {
    await eraseJobberClient(ctx, record);
    return;
  }
  const name = (record.isCompany && record.companyName ? record.companyName : record.name ?? record.companyName ?? customer.name).slice(0, 160);
  const patch: Partial<Doc<"customers">> = {};
  if (name && name !== customer.name) patch.name = name;
  if (record.email && record.email !== customer.email) patch.email = record.email.slice(0, 200);
  if (record.phone && record.phone !== customer.phone) Object.assign(patch, { phone: record.phone.slice(0, 40), phoneKey: phoneKeyOf(record.phone.slice(0, 40)) });
  if (record.archived && customer.status === "active") Object.assign(patch, { status: "archived", archivedAt: Date.now(), archivedReason: "Archived in Jobber" });
  if (!record.archived && customer.status === "archived" && customer.archivedReason === "Archived in Jobber") Object.assign(patch, { status: "active", archivedAt: undefined, archivedReason: undefined });
  if (!Object.keys(patch).length) return;
  // A save names the revision it started from: an edit begun before this change is refused, not overwritten.
  await ctx.db.patch(customer._id, { ...patch, revision: (customer.revision ?? 0) + 1, updatedAt: Date.now() });
  if (patch.phone !== undefined) await customerNumberChanged(ctx, { companyId: customer.companyId, customerId: customer._id, before: customer.phone, after: patch.phone, actor: { kind: "system" } });
  await refreshClient(ctx, customer._id);
}

export const linkClient = internalMutation({
  args: { recordId: v.id("jobberRecords") },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    // An erased client is never written to again, and never made into a new client.
    if (!record || record.kind !== "client" || record.removedAt || record.erasedAt) return null;
    const connection = await ctx.db.get(record.connectionId);
    if (!usable(connection)) return null;
    if (record.customerId) {
      const customer = await ctx.db.get(record.customerId);
      if (customer) await writeClientFields(ctx, customer, record);
      return null;
    }
    if (record.match) return null;
    // Brought in before, by the one-time import or a Jobber export file: the same client, found again.
    const before = await ctx.db
      .query("importedRecords")
      .withIndex("by_company_source_external", (q) => q.eq("companyId", record.companyId).eq("source", "jobber").eq("externalId", jobberNumber(record.jobberId)))
      .first();
    if (before && (await ctx.db.get(before.customerId))) {
      await attachClient(ctx, record, before.customerId);
      return null;
    }
    const name = (record.isCompany && record.companyName ? record.companyName : record.name ?? "").trim();
    const matches = await possibleDuplicates(ctx, record.companyId, { name, email: record.email, phone: record.phone });
    const claimed = new Set<string>();
    for (const m of matches) {
      const linked = await ctx.db
        .query("jobberRecords")
        .withIndex("by_company_customer_kind", (q) => q.eq("companyId", record.companyId).eq("customerId", m.customerId).eq("kind", "client"))
        .first();
      if (linked) claimed.add(m.customerId);
    }
    const open = matches.filter((m) => !claimed.has(m.customerId));
    if (open.length) {
      await ctx.db.patch(record._id, { match: { customerId: open[0].customerId, reason: open[0].reason } });
      return null;
    }
    await attachClient(ctx, record, await createFromRecord(ctx, record));
    return null;
  },
});

async function createFromRecord(ctx: MutationCtx, record: Doc<"jobberRecords">): Promise<Id<"customers">> {
  const name = (record.isCompany && record.companyName ? record.companyName : record.name ?? record.companyName ?? "").trim() || `Jobber client ${jobberNumber(record.jobberId)}`;
  const customerId = await createClient(
    { ...ctx, companyId: record.companyId },
    { name, type: record.isCompany ? "business" : "person", email: record.email, phone: record.phone, notes: record.lead ? "A lead in Jobber, not yet a client there." : undefined },
    SYNC_SOURCE,
    Date.now(),
  );
  // A Jobber lead is a prospect here too.
  if (record.lead) await ctx.db.patch(customerId, { relationship: "prospect" });
  if (record.archived) await ctx.db.patch(customerId, { status: "archived", archivedAt: Date.now(), archivedReason: "Archived in Jobber" });
  await ctx.db.insert("importedRecords", { companyId: record.companyId, source: "jobber", externalId: jobberNumber(record.jobberId), customerId, createdAt: Date.now() });
  return customerId;
}

/** Links a Jobber client to a Selestial client, then its properties and its work. */
async function attachClient(ctx: MutationCtx, record: Doc<"jobberRecords">, customerId: Id<"customers">) {
  await ctx.db.patch(record._id, { customerId, match: undefined });
  const customer = await ctx.db.get(customerId);
  if (customer) await writeClientFields(ctx, customer, { ...record, customerId });
  const children = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_parent_client", (q) => q.eq("companyId", record.companyId).eq("parent.clientId", record.jobberId))
    .take(1000);
  for (const child of children) {
    if (child.kind === "property") await linkProperty(ctx, child._id);
    else if (child.kind !== "client" && child.kind !== "user" && child.customerId !== customerId) await ctx.db.patch(child._id, { customerId });
  }
}

const sameText = (a?: string, b?: string) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** A Jobber property as a property of its Selestial client: the same address found again, or a new one. */
async function linkProperty(ctx: MutationCtx, recordId: Id<"jobberRecords">) {
  const record = await ctx.db.get(recordId);
  if (!record || record.kind !== "property" || record.erasedAt) return;
  const client = await recordOf(ctx, record.companyId, "client", record.parent.clientId);
  if (!client?.customerId) return;
  const a = record.address;
  if (!a?.line1 || !a.city || !a.region || !a.postalCode) return;
  let address;
  try {
    address = cleanAddress({ line1: a.line1, ...(a.line2 ? { line2: a.line2 } : {}), city: a.city, region: a.region, postalCode: a.postalCode });
  } catch {
    return;
  }
  if (record.propertyId) {
    const property = await ctx.db.get(record.propertyId);
    if (property && (property.address.line1 !== address.line1 || property.address.line2 !== address.line2 || property.address.city !== address.city || property.address.region !== address.region || property.address.postalCode !== address.postalCode))
      await ctx.db.patch(property._id, { address: { ...property.address, ...address }, revision: (property.revision ?? 0) + 1, updatedAt: Date.now() });
  } else {
    const existing = await ctx.db
      .query("properties")
      .withIndex("by_company_customer", (q) => q.eq("companyId", record.companyId).eq("customerId", client.customerId!))
      .take(200);
    const same = existing.find((p) => sameText(p.address.line1, address.line1) && sameText(p.address.postalCode, address.postalCode));
    const customer = await ctx.db.get(client.customerId);
    const propertyId =
      same?._id ??
      (await ctx.db.insert("properties", {
        companyId: record.companyId,
        customerId: client.customerId,
        address,
        kind: customer?.kind === "commercial" ? "commercial" : customer?.kind === "short_term_rental" ? "short_term_rental" : "home",
        status: "active",
        revision: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }));
    await ctx.db.patch(record._id, { propertyId });
    record.propertyId = propertyId;
  }
  // Work at this property points at it.
  const work = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_parent_client", (q) => q.eq("companyId", record.companyId).eq("parent.clientId", record.parent.clientId))
    .take(1000);
  for (const row of work) if (row.parent.propertyId === record.jobberId && row.propertyId !== record.propertyId) await ctx.db.patch(row._id, { propertyId: record.propertyId });
  await refreshClient(ctx, client.customerId);
}

/** A person decides about a Jobber client that may already be a Selestial client: the same client, or a new one. */
export const resolveClient = managerMutation({
  fullPlan: true,
  args: { recordId: v.id("jobberRecords"), decision: v.union(v.literal("same"), v.literal("new")) },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    if (!record || record.companyId !== ctx.companyId || record.kind !== "client") throw userError("That Jobber client wasn't found.");
    if (record.customerId) return { customerId: record.customerId };
    if (!record.match) throw userError("That Jobber client isn't waiting for a decision.");
    const match = await ctx.db.get(record.match.customerId);
    const customerId = args.decision === "same" && match && match.companyId === ctx.companyId ? match._id : await createFromRecord(ctx, record);
    if (args.decision === "same") await ctx.db.insert("importedRecords", { companyId: ctx.companyId, source: "jobber", externalId: jobberNumber(record.jobberId), customerId, createdAt: Date.now() });
    await attachClient(ctx, record, customerId);
    const connection = await ctx.db.get(record.connectionId);
    if (connection?.sync?.toReview) await ctx.db.patch(connection._id, { sync: { ...connection.sync, toReview: Math.max(0, connection.sync.toReview - 1) } });
    if (connection) await queueRefresh(ctx, connection);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "jobber.client_resolved", actor: byMember(ctx), subject: { table: "customers", id: customerId }, data: { decision: args.decision } });
    return { customerId };
  },
});

/** A person confirms, or clears, which Selestial cleaner a Jobber team member is. A suggestion alone links nothing. */
export const linkTeamMember = ownerMutation({
  fullPlan: true,
  args: { recordId: v.id("jobberRecords"), cleanerId: v.union(v.id("cleaners"), v.null()) },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    if (!record || record.companyId !== ctx.companyId || record.kind !== "user") throw userError("That Jobber team member wasn't found.");
    if (args.cleanerId) {
      const cleaner = await ctx.db.get(args.cleanerId);
      if (!cleaner || cleaner.companyId !== ctx.companyId) throw userError("That cleaner wasn't found.");
    }
    await ctx.db.patch(record._id, { cleanerId: args.cleanerId ?? undefined, suggestedCleanerId: args.cleanerId ? undefined : record.suggestedCleanerId });
    const connection = await ctx.db.get(record.connectionId);
    if (connection) await queueRefresh(ctx, connection);
    return null;
  },
});

// ── Webhooks ─────────────────────────────────────────────────────────────────────────────────────

/** Accepts a signed delivery (convex/http.ts). Fast: it only stores the delivery and schedules the read. */
export const receive = internalMutation({
  args: { topic: v.string(), accountId: v.string(), itemId: v.string(), occurredAt: v.string(), key: v.string() },
  handler: async (ctx, args) => {
    const seen = await ctx.db
      .query("jobberWebhookEvents")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    if (seen) return null;
    const connections = await ctx.db
      .query("connectorConnections")
      .withIndex("by_jobber_account", (q) => q.eq("jobberAccountId", args.accountId))
      .collect();
    const connection = connections.find((c) => c.status === "connected") ?? null;
    const now = Date.now();
    const meaning = meaningOf(args.topic);
    const ignore = !connection
      ? "No Selestial company is connected to this Jobber account."
      : meaning.kind === "ignored"
        ? "Not a topic Selestial uses."
        : meaning.kind === "record" && (!connection.sync || connection.recordChoice)
          ? "Selestial isn't keeping this Jobber account in sync."
          : meaning.kind === "record" && !kindsOf(connection.jobberSetup).includes(meaning.record)
            ? "The Owner chose not to bring these over."
            : null;
    const eventId = await ctx.db.insert("jobberWebhookEvents", {
      ...args,
      companyId: connection?.companyId,
      connectionId: connection?._id,
      status: ignore ? "ignored" : "received",
      attempts: 0,
      receivedAt: now,
      ...(ignore ? { problem: ignore, processedAt: now } : {}),
    });
    if (ignore || !connection) return null;
    if (connection.sync) await ctx.db.patch(connection._id, { sync: { ...connection.sync, lastWebhookAt: now } });
    await ctx.scheduler.runAfter(0, internal.jobberSync.processEvent, { eventId });
    return null;
  },
});

export const eventContext = internalQuery({
  args: { eventId: v.id("jobberWebhookEvents") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId);
    if (!event || event.status !== "received" || !event.connectionId) return null;
    const connection = await ctx.db.get(event.connectionId);
    return { event, usable: usable(connection) };
  },
});

export const settleEvent = internalMutation({
  args: { eventId: v.id("jobberWebhookEvents"), status: v.union(v.literal("done"), v.literal("failed"), v.literal("cancelled"), v.literal("retry")), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId);
    if (!event || event.status !== "received") return null;
    const attempts = event.attempts + 1;
    if (args.status === "retry" && attempts < MAX_EVENT_ATTEMPTS) {
      await ctx.db.patch(event._id, { attempts, problem: args.problem });
      await ctx.scheduler.runAfter(30_000 * 2 ** attempts, internal.jobberSync.processEvent, { eventId: event._id });
      return null;
    }
    await ctx.db.patch(event._id, { status: args.status === "retry" ? "failed" : args.status, attempts, processedAt: Date.now(), problem: args.problem });
    const connection = args.status === "done" && event.connectionId ? await ctx.db.get(event.connectionId) : null;
    if (connection) await queueRefresh(ctx, connection);
    return null;
  },
});

export const markRemoved = internalMutation({
  args: { connectionId: v.id("connectorConnections"), kind: recordKindValidator, jobberId: v.string(), why: v.union(v.literal("deleted"), v.literal("inaccessible")) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    const record = await recordOf(ctx, connection.companyId, args.kind, args.jobberId);
    if (record && !record.removedAt) {
      await ctx.db.patch(record._id, { removedAt: Date.now(), removedWhy: args.why });
      await afterRecordChanged(ctx, record._id);
    }
    return null;
  },
});

/** Reads one record from Jobber and stores it; a record Jobber no longer returns is marked as gone. */
async function refetch(ctx: ActionCtx, connectionId: Id<"connectorConnections">, kind: RecordKind, jobberId: string) {
  const token = await jobberAccess(ctx, connectionId, go, wait);
  const root = kind;
  const { data, errors } = await graphql<Record<string, Record<string, unknown> | null>>(go, token, oneQuery(kind), { id: jobberId }, wait);
  const node = data[root];
  if (!node) {
    // Jobber answers null for a record that was deleted or that this connection may no longer read.
    await ctx.runMutation(internal.jobberSync.markRemoved, { connectionId, kind, jobberId, why: errors.length ? "inaccessible" : "deleted" });
    return;
  }
  const read = await withAllProperties(token, kind, [node]);
  await applyAll(ctx, connectionId, read.records);
  // What was read is kept; the delivery is tried again, and shows the reason if it never completes.
  if (read.problem) throw new ConnectorError("failed", read.problem);
}

export const processEvent = internalAction({
  args: { eventId: v.id("jobberWebhookEvents") },
  handler: async (ctx, args): Promise<null> => {
    const found = await ctx.runQuery(internal.jobberSync.eventContext, args);
    if (!found) return null;
    const { event } = found;
    const connectionId = event.connectionId!;
    const meaning = meaningOf(event.topic);
    if (meaning.kind === "disconnect") {
      await ctx.runMutation(internal.jobberSync.disconnectedInJobber, { connectionId });
      await ctx.runMutation(internal.jobberSync.settleEvent, { eventId: args.eventId, status: "done" });
      return null;
    }
    if (!found.usable || meaning.kind !== "record") {
      await ctx.runMutation(internal.jobberSync.settleEvent, { eventId: args.eventId, status: "cancelled", problem: "Jobber isn't connected." });
      return null;
    }
    try {
      if (meaning.removed) await ctx.runMutation(internal.jobberSync.markRemoved, { connectionId, kind: meaning.record, jobberId: event.itemId, why: "deleted" });
      else await refetch(ctx, connectionId, meaning.record, event.itemId);
      await ctx.runMutation(internal.jobberSync.settleEvent, { eventId: args.eventId, status: "done" });
    } catch (error) {
      const known = error instanceof ConnectorError ? error : null;
      await ctx.runMutation(internal.jobberSync.settleEvent, { eventId: args.eventId, status: known?.kind === "auth" ? "cancelled" : "retry", problem: known?.message ?? "Jobber couldn't be read." });
    }
    return null;
  },
});

export const verifyRecord = internalAction({
  args: { recordId: v.id("jobberRecords") },
  handler: async (ctx, args): Promise<null> => {
    const record = await ctx.runQuery(internal.jobberSync.recordForVerify, args);
    if (!record) return null;
    try {
      await refetch(ctx, record.connectionId, record.kind, record.jobberId);
    } catch {
      // Checked again at the next reconciliation.
    }
    return null;
  },
});

export const recordForVerify = internalQuery({
  args: { recordId: v.id("jobberRecords") },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    if (!record || record.removedAt || record.detachedAt) return null;
    const connection = await ctx.db.get(record.connectionId);
    return usable(connection) ? { connectionId: record.connectionId, kind: record.kind, jobberId: record.jobberId } : null;
  },
});

// ── Recovery and reconciliation ──────────────────────────────────────────────────────────────────

/**
 * Starts the first import again after the sign-in ended before it finished and the Owner connected the same account again
 * (convex/connectors.ts). Without it nothing ever read the account: checks start only once a first import is done.
 */
export const resume = internalMutation({
  args: { connectionId: v.id("connectorConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!usable(connection) || !connection.sync || connection.sync.initialDoneAt || (await runningRun(ctx, connection._id))) return null;
    await ctx.db.patch(connection._id, { sync: { ...connection.sync, state: "importing", problem: undefined } });
    await createRun(ctx, connection, "initial", connection.sync.since);
    return null;
  },
});

/**
 * Every few minutes: resumes runs whose worker stopped, retries deliveries stuck in "received", and starts reconciliations.
 * Connections are read a page at a time, later pages as their own steps, so every account is reached.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const page = await ctx.db
      .query("connectorConnections")
      .withIndex("by_status", (q) => q.eq("status", "connected"))
      .paginate({ cursor: args.cursor ?? null, numItems: 200 });
    for (const connection of page.page) {
      if (!usable(connection) || !connection.sync?.initialDoneAt || (connection.sync.lastSyncAt ?? 0) > now - RECONCILE_EVERY) continue;
      if (await runningRun(ctx, connection._id)) continue;
      await createRun(ctx, connection, "reconcile", checkSince(connection.sync, now));
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.jobberSync.sweep, { cursor: page.continueCursor });
    if (args.cursor) return null;
    const stuck = await ctx.db
      .query("jobberSyncRuns")
      .withIndex("by_status_lease", (q) => q.eq("status", "running").lt("leaseUntil", now))
      .take(50);
    for (const run of stuck) {
      if (run.attempts >= 10) {
        await ctx.db.patch(run._id, { status: "failed", finishedAt: now, problem: "The sync stopped repeatedly and was halted. Start it again." });
        const connection = await ctx.db.get(run.connectionId);
        if (connection?.sync) await ctx.db.patch(connection._id, { sync: { ...connection.sync, state: "attention", problem: "The sync stopped repeatedly.", unread: unreadAfter(connection.sync, run) } });
      } else if (run.startedAt < now - 60_000) await ctx.scheduler.runAfter(0, internal.jobberSync.step, { runId: run._id });
    }
    const waiting = await ctx.db
      .query("jobberWebhookEvents")
      .withIndex("by_status_received", (q) => q.eq("status", "received").lt("receivedAt", now - 15 * 60_000))
      .take(50);
    for (const event of waiting) await ctx.scheduler.runAfter(0, internal.jobberSync.processEvent, { eventId: event._id });
    return null;
  },
});

/** Stops the sync's queued work at once: running imports and deliveries waiting to be read. */
export const stopWork = internalMutation({
  args: { connectionId: v.id("connectorConnections"), reason: v.string() },
  handler: async (ctx, args) => stopWorkIn(ctx, args.connectionId, args.reason),
});

async function stopWorkIn(ctx: MutationCtx, connectionId: Id<"connectorConnections">, reason: string) {
  const now = Date.now();
  const runs = await ctx.db
    .query("jobberSyncRuns")
    .withIndex("by_connection_started", (q) => q.eq("connectionId", connectionId))
    .order("desc")
    .take(20);
  for (const run of runs) {
    if (run.status !== "running") continue;
    await ctx.db.patch(run._id, { status: "cancelled", finishedAt: now, problem: reason, leaseUntil: 0 });
    const synced = await ctx.db.get(connectionId);
    if (synced?.sync) await ctx.db.patch(synced._id, { sync: { ...synced.sync, unread: unreadAfter(synced.sync, run) } });
  }
  const events = await ctx.db
    .query("jobberWebhookEvents")
    .withIndex("by_connection_status", (q) => q.eq("connectionId", connectionId).eq("status", "received"))
    .take(500);
  for (const event of events) await ctx.db.patch(event._id, { status: "cancelled", processedAt: now, problem: reason });
  // Nothing prepared from Jobber goes ahead once it is disconnected.
  await stopActions(ctx, connectionId, reason);
  // Findings can't be kept current without Jobber: open ones close.
  const connection = await ctx.db.get(connectionId);
  if (connection) await ctx.scheduler.runAfter(0, internal.jobberFindings.refresh, { companyId: connection.companyId });
  return null;
}

// ── Disconnecting ───────────────────────────────────────────────────────────────────────────────

const recordChoiceValidator = v.union(v.literal("keep"), v.literal("remove"));

async function dropCredential(ctx: MutationCtx, connection: Doc<"connectorConnections">, problem?: string) {
  for (const credential of await ctx.db
    .query("connectorCredentials")
    .withIndex("by_connection", (q) => q.eq("connectionId", connection._id))
    .take(10))
    await ctx.db.delete(credential._id);
  await ctx.db.patch(connection._id, { status: "disconnected", disconnectedAt: Date.now(), problem, refreshLease: undefined });
}

/**
 * The Owner disconnects Jobber, saying what happens to the records already brought in. The sync stops now;
 * Selestial is then removed from the Jobber account and the credential deleted (`tellJobber`).
 */
export const disconnect = ownerMutation({
  args: { records: recordChoiceValidator },
  handler: async (ctx, args) => {
    const connection = await jobberConnection(ctx, ctx.companyId);
    if (!connection || connection.status === "disconnected") return null;
    await stopWorkIn(ctx, connection._id, "Jobber was disconnected.");
    await ctx.db.patch(connection._id, { recordChoice: args.records });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "connector.disconnected", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { system: "jobber", records: args.records } });
    if (connection.status === "connected") await ctx.scheduler.runAfter(0, internal.jobberSync.tellJobber, { connectionId: connection._id });
    else {
      await dropCredential(ctx, connection);
      await ctx.scheduler.runAfter(0, internal.jobberSync.applyRecordChoice, { connectionId: connection._id });
    }
    return null;
  },
});

/** Removes Selestial from the Jobber account (best effort: the credential is deleted whatever Jobber answers). */
export const tellJobber = internalAction({
  args: { connectionId: v.id("connectorConnections") },
  handler: async (ctx, args): Promise<null> => {
    let problem: string | undefined;
    try {
      const token = await jobberAccess(ctx, args.connectionId, go, wait);
      const { errors } = await graphql<{ appDisconnect?: { userErrors?: { message?: string }[] } | null }>(go, token, DISCONNECT_MUTATION, {}, wait);
      if (errors.length) problem = `Jobber may still list Selestial as connected (${errors[0]}). Remove it under Jobber's Apps settings.`;
    } catch {
      problem = "Jobber couldn't be told. If Selestial still appears under Jobber's Apps settings, remove it there.";
    }
    await ctx.runMutation(internal.jobberSync.finishDisconnect, { connectionId: args.connectionId, problem });
    return null;
  },
});

export const finishDisconnect = internalMutation({
  args: { connectionId: v.id("connectorConnections"), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    await dropCredential(ctx, connection, args.problem);
    await ctx.scheduler.runAfter(0, internal.jobberSync.applyRecordChoice, { connectionId: connection._id });
    return null;
  },
});

/** Jobber says the account removed Selestial (APP_DISCONNECT). Stop everything; the Owner chooses about the records. */
export const disconnectedInJobber = internalMutation({
  args: { connectionId: v.id("connectorConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status === "disconnected") return null;
    await stopWorkIn(ctx, connection._id, "Selestial was disconnected in Jobber.");
    await dropCredential(ctx, connection, "Selestial was disconnected from inside Jobber.");
    await ctx.db.patch(connection._id, { recordChoice: connection.recordChoice ?? "pending" });
    await recordEvent(ctx, { companyId: connection.companyId, type: "connector.disconnected", actor: { kind: "system" }, subject: { table: "companies", id: connection.companyId }, data: { system: "jobber", reason: "disconnected_in_jobber" } });
    return null;
  },
});

/** After Jobber disconnected Selestial itself: the Owner says what happens to the records already brought in. */
export const chooseRecords = ownerMutation({
  args: { records: recordChoiceValidator },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("connectorConnections")
      .withIndex("by_company_system", (q) => q.eq("companyId", ctx.companyId).eq("system", "jobber"))
      .collect();
    const pending = rows.find((c) => c.recordChoice === "pending");
    if (!pending) throw userError("There's nothing to choose: no disconnected Jobber connection is waiting.");
    await ctx.db.patch(pending._id, { recordChoice: args.records });
    await ctx.scheduler.runAfter(0, internal.jobberSync.applyRecordChoice, { connectionId: pending._id });
    return null;
  },
});

/**
 * Applies the Owner's choice, a batch at a time. Keep: every record stays, marked as a snapshot no longer
 * synced. Remove: the records kept from Jobber are deleted, and clients the sync created are archived (not
 * deleted) unless Selestial has its own work for them. Selestial's own records and notes are never touched.
 */
export const applyRecordChoice = internalMutation({
  args: { connectionId: v.id("connectorConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.status !== "disconnected" || (connection.recordChoice !== "keep" && connection.recordChoice !== "remove")) return null;
    const now = Date.now();
    const keep = connection.recordChoice === "keep";
    let done = true;
    for (const kind of RECORD_KINDS) {
      // Keep reads only records not yet a snapshot, and Remove deletes what it reads, so each pass starts where the
      // last one stopped, however many records there are.
      const rows = keep
        ? await ctx.db
            .query("jobberRecords")
            .withIndex("by_connection_kind_detached", (q) => q.eq("connectionId", connection._id).eq("kind", kind).eq("detachedAt", undefined))
            .take(CHOICE_BATCH)
        : await ctx.db
            .query("jobberRecords")
            .withIndex("by_connection_kind", (q) => q.eq("connectionId", connection._id).eq("kind", kind))
            .take(CHOICE_BATCH);
      // A full batch may have more behind it: another pass follows, and the choice is finished only when nothing is left.
      if (rows.length === CHOICE_BATCH) done = false;
      for (const row of rows) {
        if (keep) {
          await ctx.db.patch(row._id, { detachedAt: now });
          continue;
        }
        if (row.kind === "client" && row.customerId) {
          const customer = await ctx.db.get(row.customerId);
          const ownWork = await ctx.db
            .query("jobs")
            .withIndex("by_company_customer", (q) => q.eq("companyId", connection.companyId).eq("customerId", row.customerId!))
            .first();
          if (customer && customer.source === `import:${SYNC_SOURCE}` && !ownWork && customer.status === "active") {
            await ctx.db.patch(customer._id, { status: "archived", archivedAt: now, archivedReason: "Removed when Jobber was disconnected", revision: (customer.revision ?? 0) + 1, updatedAt: now });
            await refreshClient(ctx, customer._id);
          }
        }
        await ctx.db.delete(row._id);
      }
      if (!done) break;
    }
    if (!done) await ctx.scheduler.runAfter(0, internal.jobberSync.applyRecordChoice, args);
    else await ctx.db.patch(connection._id, { sync: undefined });
    return null;
  },
});

// ── What the owner sees ─────────────────────────────────────────────────────────────────────────

export type JobberHealth = "not_connected" | "connected" | "importing" | "partially_synced" | "needs_attention" | "reconnect_required" | "disconnected";

/** A company's Jobber connection and where it stands, for its own page and for Integrations. */
export async function jobberHealth(ctx: { db: QueryCtx["db"] }, companyId: Id<"companies">) {
  const connection = await jobberConnection(ctx, companyId);
  const running = connection ? await runningRun(ctx, connection._id) : null;
  let health: JobberHealth = "not_connected";
  if (connection) {
    if (connection.status === "expired") health = "reconnect_required";
    else if (connection.status === "disconnected") health = connection.recordChoice === "pending" ? "needs_attention" : "disconnected";
    else if (connection.status === "connected") {
      const state = connection.sync?.state;
      health = running || state === "importing" ? "importing" : state === "partial" ? "partially_synced" : state === "attention" ? "needs_attention" : "connected";
      if (connection.sync?.toReview && health === "connected") health = "needs_attention";
    }
  }
  return { connection, running, health };
}

/** Where Jobber stands, in the states the owner sees. Counts come from what was actually kept. */
export const status = companyQuery({
  args: {},
  handler: async (ctx) => {
    const { connection, running, health } = await jobberHealth(ctx, ctx.companyId);
    const plan = verifiedPlan(ctx.company);
    return {
      health,
      canManage: ctx.role === "owner",
      // Connecting needs Selestial's Jobber app configured; keeping in sync needs Operate.
      available: jobberApp() !== null && jobberRedirect() !== null,
      // Invite-only while Selestial's Jobber app is a Draft app (lib/jobber/invites.ts).
      invited: await isInvited(ctx, ctx.companyId),
      planReady: Boolean(plan && isFullPlan(plan)),
      connected: connection?.status === "connected",
      setup: connection?.jobberSetup ? { kinds: connection.jobberSetup.kinds, agents: connection.jobberSetup.agents } : null,
      startedAt: running?.startedAt ?? null,
      account: connection?.account ?? null,
      syncing: Boolean(connection?.sync),
      problem: connection?.sync?.problem ?? connection?.problem ?? null,
      lastSyncAt: connection?.sync?.lastSyncAt ?? null,
      counts: connection?.sync?.counts ?? null,
      toReview: connection?.sync?.toReview ?? 0,
      recordChoice: connection?.recordChoice ?? null,
      progress: running ? running.steps.map((s) => ({ kind: s.kind, done: s.done, fetched: s.fetched, problem: s.problem ?? null })) : null,
    };
  },
});
