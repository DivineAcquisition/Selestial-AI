/**
 * The presenter demo (docs/presenter/00-architecture.md): a private copy of the product, on its own backend,
 * where an authorized presenter shows Juniper Cleaning Co., a fictional company, working.
 *
 * Every function here is registered through the presenter builders (convex/lib/builders.ts): on any backend that
 * is not the presenter demo (production included) they answer "Not found." and do nothing, and on the demo they
 * answer only the presenters DEMO_PRESENTERS names. `status` alone answers everyone, with no more than "off".
 *
 * A reset never deletes anything it did not make. It builds a new company for the presenter and retires the
 * presenter's previous demo company: that company is closed at once (no member, agent or link can act for it,
 * convex/lib/builders.ts refuseWhileClosing), its scheduled work is cancelled, and then its rows are removed.
 * Only a company recorded in presenterRuns as this presenter's run is ever retired, so there is no way to point
 * a reset at a production company or at another presenter's company.
 */
import { currentVersion } from "./lib/trust/documents";
import { ConvexError, v } from "convex/values";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import schema from "./schema";
import { companyIndex } from "./companyDeletion";
import { presenterAction, presenterMutation, presenterProbe, presenterQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { AGENTS } from "./lib/statuses";
import { revisionOf } from "./lib/settings/business";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "./lib/time";
import { DELETION_PLAN, deleteFile, storageIds } from "./lib/trust/companyDeletion";
import { coverJob } from "./lib/dispatch/workflow";
import { COMPANY, SEED_VERSION } from "./lib/presenter/dataset";
import { seedBase } from "./lib/presenter/seed";
import type { Kit } from "./lib/presenter/kit";
import { describeStep } from "./lib/presenter/kit";
import { SCENARIO_LIST, scenarioById } from "./lib/presenter/scenarios";
import { scenarioValidator, type ScenarioId } from "./lib/presenter/schema";
import { readinessChecks } from "./lib/presenter/readiness";
import { CAPABILITIES, hasCapability } from "./lib/presenter/roles";
import { SCENES, STORIES } from "./lib/presenter/scenes";
import { childTables, type ChildTable, type SchemaTable } from "./lib/presenter/purgePlan";

/** A reset still running after this long is treated as failed, so the presenter can start again. */
const SEEDING_TIMEOUT_MS = 10 * 60_000;
/** Rows removed per step while emptying a retired company. */
const PURGE_BATCH = 250;

// ── Who and where ────────────────────────────────────────────────────────────────────────────────

/**
 * Whether this backend is the presenter demo. The app asks on every backend: off the demo the answer is only
 * { state: "off" }, and the app shows nothing of the demo.
 */
export const status = presenterProbe({
  handler: async (ctx, { environment, presenter }) => {
    if (environment.state === "off") return { state: "off" as const };
    if (!presenter) return { state: environment.state, presenter: false as const };
    const run = await latestRun(ctx, presenter.userId);
    return {
      state: environment.state,
      presenter: true as const,
      role: presenter.role,
      capabilities: CAPABILITIES.filter((capability) => hasCapability(presenter.role, capability)),
      deployment: environment.state === "demo" ? environment.deployment : null,
      reason: environment.state === "unsafe" ? environment.reason : null,
      run: run ? { runId: run._id, companyId: run.companyId ?? null, status: run.status, seedVersion: run.seedVersion, current: run.seedVersion === SEED_VERSION, createdAt: run.createdAt, readyAt: run.readyAt ?? null, problem: run.problem ?? null } : null,
    };
  },
});

async function latestRun(ctx: QueryCtx | MutationCtx, presenter: string): Promise<Doc<"presenterRuns"> | null> {
  const rows = await ctx.db
    .query("presenterRuns")
    .withIndex("by_presenter_created", (q) => q.eq("presenter", presenter))
    .order("desc")
    .take(5);
  return rows.find((row) => row.status === "ready" || row.status === "seeding" || row.status === "failed") ?? null;
}

/** The presenter's current demo run, its company, and where each scenario stands. */
export const session = presenterQuery({
  args: {},
  handler: async (ctx) => {
    const run = await latestRun(ctx, ctx.userId);
    const states = run?.companyId
      ? await ctx.db
          .query("presenterScenarios")
          .withIndex("by_run", (q) => q.eq("runId", run._id))
          .collect()
      : [];
    const company = run?.companyId ? await ctx.db.get(run.companyId) : null;
    return {
      seedVersion: SEED_VERSION,
      run: run ? { runId: run._id, companyId: run.companyId ?? null, companyName: company?.name ?? null, status: run.status, seedVersion: run.seedVersion, anchorDay: run.anchorDay, timezone: run.timezone, counts: run.counts ?? null, problem: run.problem ?? null, createdAt: run.createdAt, readyAt: run.readyAt ?? null } : null,
      scenarios: SCENARIO_LIST.map((scenario) => {
        const state = states.find((row) => row.scenario === scenario.id) ?? null;
        const refs = state?.refs ?? {};
        return {
          id: scenario.id,
          title: scenario.title,
          summary: scenario.summary,
          agents: scenario.agents,
          scene: SCENES[scenario.id],
          decisions: scenario.steps.filter((step) => step.who === "presenter").map((step) => step.title),
          steps: scenario.steps.map((step) => describeStep(step, refs)),
          state: state ? { step: state.step, status: state.status, log: state.log.slice(-30), startedAt: state.startedAt, updatedAt: state.updatedAt } : null,
        };
      }),
      stories: STORIES.map((story) => ({ ...story, chain: [...story.chain], minutes: story.chain.reduce((sum, id) => sum + SCENES[id].minutes, 0) })),
    };
  },
});

/** The simulated outbox of the presenter's current run: every message the demo would have sent, newest first. */
export const outbox = presenterQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const run = await latestRun(ctx, ctx.userId);
    if (!run?.companyId) return [];
    const companyId = run.companyId;
    const rows = await ctx.db
      .query("presenterOutbox")
      .withIndex("by_company_at", (q) => q.eq("companyId", companyId))
      .order("desc")
      .take(Math.min(Math.max(1, Math.floor(args.limit ?? 50)), 200));
    return rows.map((row) => ({ id: row._id, direction: row.direction, channel: row.channel, address: row.address, name: row.name ?? null, subject: row.subject ?? null, body: row.body, purpose: row.purpose ?? null, scenario: row.scenario ?? null, at: row.at }));
  },
});

/** The readiness check: whether this backend, the presenter's access and the current run are fit to present. */
export const readiness = presenterQuery({
  args: {},
  handler: async (ctx) => {
    const run = await latestRun(ctx, ctx.userId);
    return readinessChecks(ctx, { presenter: { email: ctx.email, emailVerified: ctx.emailVerified, role: ctx.role }, run });
  },
});

// ── Reset ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Builds a fresh Juniper Cleaning Co. for this presenter and retires their previous one. `confirm` must be
 * "RESET": the console asks the presenter to confirm first.
 */
export const reset = presenterAction({
  args: { confirm: v.literal("RESET") },
  capability: "reset_own",
  handler: async (ctx): Promise<{ runId: Id<"presenterRuns">; companyId: Id<"companies">; counts: Record<string, number> }> => {
    const begun = await ctx.runMutation(internal.presenter.beginRun, { presenter: ctx.userId, presenterEmail: ctx.email });
    await ctx.runMutation(internal.internalAccess.record, { actor: ctx.email, action: "workspace_reset", target: ctx.email });
    let companyId: Id<"companies"> | null = null;
    try {
      // The presenter agrees to the Terms for the fictional demo company, as any Owner does.
      companyId = await ctx.runMutation(api.companies.create, { name: COMPANY.name, timezone: COMPANY.timezone, acceptTerms: currentVersion("terms").id });
      const prepared = await ctx.runMutation(internal.presenter.prepareCompany, { runId: begun.runId, companyId, presenter: ctx.userId });
      const kit = makeKit(ctx, { runId: begun.runId, companyId, timezone: COMPANY.timezone, anchorDay: begun.anchorDay, smsNumber: prepared.smsNumber }, "sales", {});
      const base = await seedBase(kit);
      const counts = { ...base.counts };
      for (const scenario of SCENARIO_LIST) {
        if (!scenario.seed) continue;
        const made = await scenario.seed(makeKit(ctx, { runId: begun.runId, companyId, timezone: COMPANY.timezone, anchorDay: begun.anchorDay, smsNumber: prepared.smsNumber }, scenario.id, {}));
        for (const [kind, n] of Object.entries(made)) counts[kind] = (counts[kind] ?? 0) + n;
      }
      await ctx.runMutation(internal.presenter.finishRun, { runId: begun.runId, counts });
      // Background that the agents handle live, as they would any other day's (Care answering clients' texts).
      // The company is already usable; a problem here is noted in the run, not a failed reset.
      for (const scenario of SCENARIO_LIST) {
        if (!scenario.afterReady) continue;
        try {
          const made = await scenario.afterReady(makeKit(ctx, { runId: begun.runId, companyId, timezone: COMPANY.timezone, anchorDay: begun.anchorDay, smsNumber: prepared.smsNumber }, scenario.id, {}));
          for (const [kind, n] of Object.entries(made)) counts[kind] = (counts[kind] ?? 0) + n;
        } catch (error) {
          console.error(`Presenter demo: ${scenario.id} background after reset`, error);
        }
      }
      return { runId: begun.runId, companyId, counts };
    } catch (error) {
      // A refusal's own words, not its data as JSON.
      const data = error instanceof ConvexError ? (error.data as { message?: unknown } | string) : null;
      const problem = typeof data === "string" ? data : data && typeof data.message === "string" ? data.message : error instanceof Error ? error.message : String(error);
      // The company may exist though preparing it failed: it is closed and emptied with the run.
      await ctx.runMutation(internal.presenter.failRun, { runId: begun.runId, problem: problem.slice(0, 500), ...(companyId ? { companyId } : {}) });
      throw userError(`The reset did not finish: ${problem.slice(0, 300)} Nothing of the earlier run was kept; reset again.`);
    }
  },
});

export const beginRun = internalMutation({
  args: { presenter: v.string(), presenterEmail: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const mine = await ctx.db
      .query("presenterRuns")
      .withIndex("by_presenter_created", (q) => q.eq("presenter", args.presenter))
      .order("desc")
      .take(20);
    // One reset at a time per presenter: a second click while one is building is refused, not run twice.
    if (mine.some((row) => row.status === "seeding" && now - row.createdAt < SEEDING_TIMEOUT_MS)) throw userError("A reset is already running. Wait for it to finish.");
    // Everything this presenter had before is retired now: closed at once, then emptied in the background.
    for (const row of mine) if (row.status !== "retired") await retire(ctx, row, now);
    const anchorDay = startOfLocalDay(now, COMPANY.timezone);
    const runId = await ctx.db.insert("presenterRuns", { presenter: args.presenter, presenterEmail: args.presenterEmail, seedVersion: SEED_VERSION, anchorDay, timezone: COMPANY.timezone, status: "seeding", createdAt: now });
    return { runId, anchorDay };
  },
});

/**
 * A Founder closes another person's demo workspace (Demo Access › Reset workspace): their company is retired the
 * way their own reset would retire it, and they build a fresh one the next time they open the demo. Nothing is built
 * in their name. Only runs recorded as that person's are touched.
 */
export const resetWorkspaceOf = presenterMutation({
  args: { accessId: v.id("internalAccess") },
  capability: "reset_others",
  handler: async (ctx, args) => {
    const person = await ctx.db.get(args.accessId);
    if (!person) throw userError("Not found.");
    if (!person.userId) return { retired: 0 };
    const now = Date.now();
    const runs = await ctx.db
      .query("presenterRuns")
      .withIndex("by_presenter_created", (q) => q.eq("presenter", person.userId!))
      .order("desc")
      .take(20);
    if (runs.some((row) => row.status === "seeding" && now - row.createdAt < SEEDING_TIMEOUT_MS)) throw userError("Their workspace is being built right now. Try again in a minute.");
    let retired = 0;
    for (const row of runs) {
      if (row.status === "retired" || row.status === "failed") continue;
      await retire(ctx, row, now);
      retired += 1;
    }
    await ctx.db.insert("internalAudit", { at: now, actor: ctx.email, action: "workspace_reset_by_founder", target: person.email, detail: `${retired} workspace${retired === 1 ? "" : "s"} closed` });
    return { retired };
  },
});

/** Closes a run's company for good and starts emptying it. Only ever a company a presenter run made. */
async function retire(ctx: MutationCtx, run: Doc<"presenterRuns">, now: number) {
  await ctx.db.patch(run._id, { status: "retired", retiredAt: now, purge: { phase: "scheduled", tableIndex: 0, cursor: null, removed: 0, cancelled: 0 } });
  if (!run.companyId) return;
  const company = await ctx.db.get(run.companyId);
  if (company && company.closingAt === undefined) await ctx.db.patch(company._id, { closingAt: now, pausedAgents: [...AGENTS] });
  await ctx.scheduler.runAfter(0, internal.presenter.purge, { runId: run._id });
}

/** The company the reset just made, made ready to present: paid plan (simulated), texting set up (simulated), setup done. */
export const prepareCompany = internalMutation({
  args: { runId: v.id("presenterRuns"), companyId: v.id("companies"), presenter: v.string() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    const company = await ctx.db.get(args.companyId);
    // Only the company this presenter just made in this run, never any other.
    if (!run || run.status !== "seeding" || run.presenter !== args.presenter || run.companyId) throw new Error("This run cannot take a company.");
    if (!company || company.createdBy !== args.presenter || company.createdAt < run.createdAt) throw new Error("That is not the company this reset made.");
    const owner = await ctx.db
      .query("members")
      .withIndex("by_company_user", (q) => q.eq("companyId", company._id).eq("userId", args.presenter))
      .first();
    if (!owner) throw new Error("The presenter is not the company's Owner.");
    const now = Date.now();
    const smsNumber = await freeNumber(ctx);
    // Agents stay paused while the company is built, so nothing acts on half-made records.
    await ctx.db.patch(company._id, { plan: "expand", pausedAgents: [...AGENTS], excludeFromCounts: true, sales: { ...(company.sales ?? {}), firstBatchDecidedAt: now } });
    await ctx.db.insert("complianceProfiles", {
      companyId: company._id,
      identity: {},
      messaging: {
        senderName: COMPANY.senderName,
        smsNumber,
        emailFromAddress: COMPANY.supportEmail,
        registration: { status: "approved", updatedAt: now, updatedBy: "staff" },
        quietHours: { start: "21:00", end: "08:00", appliesToOperational: false },
        frequency: { marketingPerWeek: 2, recruitingPerWeek: 7 },
      },
      updatedAt: now,
    });
    const setup = await ctx.db
      .query("companySetups")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .first();
    if (setup) await ctx.db.patch(setup._id, { status: "entered", milestones: { ...setup.milestones, enteredAt: now }, updatedAt: now });
    await ctx.db.patch(run._id, { companyId: company._id, smsNumber });
    return { smsNumber, ownerMemberId: owner._id };
  },
});

/** A fictional texting number (555-01xx, reserved for fiction) that no other company on this backend has. */
async function freeNumber(ctx: MutationCtx): Promise<string> {
  for (let n = 50; n < 100; n += 1) {
    const number = `+125455501${n}`;
    const taken = await ctx.db
      .query("complianceProfiles")
      .withIndex("by_sms_number", (q) => q.eq("messaging.smsNumber", number))
      .first();
    if (!taken) return number;
  }
  throw userError("Every demo texting number is in use. Wait for earlier runs to be cleaned up, then reset again.");
}

export const settingsRevision = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => revisionOf((await ctx.db.get(args.companyId))!),
});

const historyVisit = v.object({ jobId: v.id("jobs"), cleanerId: v.id("cleaners"), payCents: v.number(), startsAt: v.number(), endsAt: v.number(), scope: v.string(), reviewed: v.boolean() });
const upcomingVisit = v.object({ jobId: v.id("jobs"), cleanerId: v.id("cleaners"), payCents: v.number(), startsAt: v.number(), scope: v.string() });

/**
 * What a run's past and booked visits already had before the demo began: the regular cleaner's acceptance, and
 * for a visit that already happened, the check-in, the crew's report and (two days on) the Owner's review. In
 * the shape the product records them, written once at a reset, for this run's company only.
 */
export const recordHistory = internalMutation({
  args: { companyId: v.id("companies"), runId: v.id("presenterRuns"), visits: v.array(historyVisit), upcoming: v.array(upcomingVisit) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "seeding" || run.companyId !== args.companyId) throw new Error("History is written only while this run is being built.");
    const owner = await ctx.db
      .query("members")
      .withIndex("by_company_user", (q) => q.eq("companyId", args.companyId).eq("userId", run.presenter))
      .first();
    if (!owner) throw new Error("The run's Owner is missing.");
    const accepted = async (visit: { jobId: Id<"jobs">; cleanerId: Id<"cleaners">; payCents: number; startsAt: number; scope: string }, extra: Partial<Doc<"assignments">>) => {
      const job = await ctx.db.get(visit.jobId);
      if (!job || job.companyId !== args.companyId) throw new Error("A visit of another company.");
      const offeredAt = Math.min(Date.now(), visit.startsAt - 5 * 86_400_000);
      await ctx.db.insert("assignments", { companyId: args.companyId, jobId: visit.jobId, cleanerId: visit.cleanerId, status: "accepted", scope: visit.scope, payCents: visit.payCents, offeredAt, respondBy: offeredAt + 86_400_000, respondedAt: offeredAt + 2 * 3_600_000, answeredVia: "link", offerKind: "initial", jobStartsAt: visit.startsAt, ...extra });
      return job;
    };
    for (const visit of args.visits) {
      const job = await accepted(visit, { checkIn: { at: visit.startsAt + 4 * 60_000 }, completion: { submittedAt: visit.endsAt - 5 * 60_000, incomplete: false } });
      await ctx.db.patch(job._id, { status: "completed", completionReportedAt: visit.endsAt - 5 * 60_000, ...(visit.reviewed ? { completionReview: { decision: "closed" as const, by: owner._id, at: visit.endsAt + 86_400_000 } } : {}) });
    }
    for (const visit of args.upcoming) await accepted(visit, {});
    // Dispatch settles each visit as it would after a real acceptance or completion, so no coverage task the
    // creation opened stays behind ("nobody accepted", "start time has passed") on a visit that is staffed or done.
    for (const visit of [...args.visits, ...args.upcoming]) await coverJob(ctx, visit.jobId);
    return null;
  },
});

export const finishRun = internalMutation({
  args: { runId: v.id("presenterRuns"), counts: v.record(v.string(), v.number()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "seeding" || !run.companyId) throw new Error("This run is not being built.");
    const now = Date.now();
    await ctx.db.patch(run.companyId, { pausedAgents: [] });
    await ctx.db.patch(run._id, { status: "ready", readyAt: now, counts: args.counts });
    return null;
  },
});

export const failRun = internalMutation({
  args: { runId: v.id("presenterRuns"), problem: v.string(), companyId: v.optional(v.id("companies")) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "seeding") return null;
    const now = Date.now();
    await ctx.db.patch(run._id, { problem: args.problem });
    // Made by this reset before preparing it failed (so never recorded on the run): only that company, checked the
    // way prepareCompany checks it, is taken on to be closed and emptied.
    if (!run.companyId && args.companyId) {
      const company = await ctx.db.get(args.companyId);
      if (company && company.createdBy === run.presenter && company.createdAt >= run.createdAt) {
        await ctx.db.patch(run._id, { companyId: company._id });
        run.companyId = company._id;
      }
    }
    // A half-built company is never presented: it is closed and emptied like any retired run.
    await retire(ctx, { ...run, problem: args.problem }, now);
    await ctx.db.patch(run._id, { status: "failed" });
    return null;
  },
});

// ── Emptying a retired run ──────────────────────────────────────────────────────────────────────

type LooseRow = Record<string, unknown> & { _id: string };
type Loose = { query(table: string): { withIndex(name: string, range: (q: { eq(field: string, value: unknown): unknown }) => unknown): { take(n: number): Promise<LooseRow[]>; first(): Promise<LooseRow | null> } }; delete(id: string): Promise<void> };
type TableDef = { validator: Parameters<typeof storageIds>[1] };
const TABLES = schema.tables as unknown as Record<string, TableDef>;
/** Every table that holds a company's rows, except the record of the runs themselves. Companies go last. */
export const COMPANY_TABLES = Object.keys(TABLES)
  .filter((table) => table !== "presenterRuns" && companyIndex(table) !== null)
  .sort();
/**
 * Rows with no companyId index that hang off a company's rows (a portal link's codes, a connection's credentials,
 * a migration's rows): removed with their parent, so a reset leaves no orphan behind (lib/presenter/purgePlan.ts).
 */
export const CHILD_TABLES: Record<string, ChildTable[]> = childTables(
  schema.tables as unknown as Record<string, SchemaTable>,
  COMPANY_TABLES,
  DELETION_PLAN.flatMap((plan) => (plan.children ?? []).map((child) => ({ ...child, parent: plan.table }))),
);

/**
 * Removes up to `limit` rows hanging off one parent row. `done` is true only when none is left, so the parent is
 * deleted only after its last child, and a large parent (a migration's thousands of rows) takes several steps.
 */
async function removeChildren(ctx: MutationCtx, db: Loose, table: string, parentId: string, limit: number): Promise<{ removed: number; done: boolean }> {
  let removed = 0;
  for (const child of CHILD_TABLES[table] ?? []) {
    const room = limit - removed;
    if (room <= 0) {
      const left = await db
        .query(child.table)
        .withIndex(child.index, (q) => q.eq(child.field, parentId))
        .first();
      if (left) return { removed, done: false };
      continue;
    }
    const rows = await db
      .query(child.table)
      .withIndex(child.index, (q) => q.eq(child.field, parentId))
      .take(room);
    for (const row of rows) {
      for (const file of storageIds(row, TABLES[child.table].validator)) await deleteFile(ctx, file);
      await db.delete(row._id);
    }
    removed += rows.length;
    if (rows.length === room) {
      const left = await db
        .query(child.table)
        .withIndex(child.index, (q) => q.eq(child.field, parentId))
        .first();
      if (left) return { removed, done: false };
    }
  }
  return { removed, done: true };
}

/**
 * Removes a retired run's company, a step at a time: first any work still scheduled for it is cancelled, then its
 * rows, table by table, with their files, then the company itself. Only the company recorded on this retired run.
 */
export const purge = internalMutation({
  args: { runId: v.id("presenterRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    // A failed reset is retired the same way (failRun), then marked failed: its half-built company is emptied too.
    if (!run || (run.status !== "retired" && run.status !== "failed") || !run.purge || run.purgedAt) return null;
    const companyId = run.companyId;
    if (!companyId) {
      await ctx.db.patch(run._id, { purgedAt: Date.now(), purge: undefined });
      return null;
    }
    const company = await ctx.db.get(companyId);
    if (company && company.closingAt === undefined) throw new Error("Only a closed demo company is emptied.");
    const state = run.purge;
    if (state.phase === "scheduled") {
      // Work already scheduled for the old company (a reminder, a follow-up, an agent's next step) is cancelled,
      // so nothing from an earlier run runs into the new one.
      const page = await ctx.db.system.query("_scheduled_functions").paginate({ numItems: 500, cursor: state.cursor });
      let cancelled = 0;
      for (const job of page.page) {
        if (job.state.kind !== "pending" || job.name.startsWith("presenter:")) continue;
        if (JSON.stringify(job.args).includes(companyId)) {
          await ctx.scheduler.cancel(job._id);
          cancelled += 1;
        }
      }
      await ctx.db.patch(run._id, { purge: { ...state, cancelled: state.cancelled + cancelled, ...(page.isDone ? { phase: "tables" as const, cursor: null } : { cursor: page.continueCursor }) } });
      await ctx.scheduler.runAfter(0, internal.presenter.purge, { runId: run._id });
      return null;
    }
    const db = ctx.db as unknown as Loose;
    let budget = PURGE_BATCH;
    let tableIndex = state.tableIndex;
    let removed = 0;
    while (budget > 0 && tableIndex < COMPANY_TABLES.length) {
      const table = COMPANY_TABLES[tableIndex];
      const want = budget;
      const rows = await db
        .query(table)
        .withIndex(companyIndex(table)!, (q) => q.eq("companyId", companyId))
        .take(want);
      let processed = 0;
      for (const row of rows) {
        // Its children first (one place is kept for the row itself); the row goes only once they are all gone.
        const children = await removeChildren(ctx, db, table, row._id, budget - 1);
        removed += children.removed;
        budget -= children.removed;
        if (!children.done) break;
        for (const file of storageIds(row, TABLES[table].validator)) await deleteFile(ctx, file);
        await db.delete(row._id);
        removed += 1;
        budget -= 1;
        processed += 1;
        if (budget <= 0) break;
      }
      // Fewer rows than asked for, all removed: this table is empty for the company.
      if (processed === rows.length && rows.length < want) tableIndex += 1;
      else break;
    }
    if (tableIndex >= COMPANY_TABLES.length) {
      if (company) await ctx.db.delete(company._id);
      await ctx.db.patch(run._id, { purgedAt: Date.now(), purge: undefined });
      return null;
    }
    await ctx.db.patch(run._id, { purge: { ...state, tableIndex, removed: state.removed + removed } });
    await ctx.scheduler.runAfter(0, internal.presenter.purge, { runId: run._id });
    return null;
  },
});

// ── The simulated outside world ──────────────────────────────────────────────────────────────────

/**
 * A message the demo sends (convex/messaging.ts deliver): it goes to the demo outbox, exactly as it would have
 * read, and nowhere else. Settled as sent, never as delivered: no handset or mailbox confirmed anything.
 */
export const simulateDelivery = internalMutation({
  args: { messageId: v.id("messages"), address: v.string(), channel: v.union(v.literal("sms"), v.literal("email")), subject: v.optional(v.string()), body: v.string() },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId);
    if (message) {
      await ctx.db.insert("presenterOutbox", {
        companyId: message.companyId,
        direction: "outbound",
        channel: args.channel,
        address: args.address,
        ...(args.subject ? { subject: args.subject } : {}),
        body: args.body,
        purpose: message.purpose,
        messageId: message._id,
        at: Date.now(),
      });
    }
    return { ok: true as const, providerMessageId: `presenter-demo-${args.messageId}`, delivered: false };
  },
});

export const recordInbound = internalMutation({
  args: { companyId: v.id("companies"), channel: v.union(v.literal("sms"), v.literal("email")), address: v.string(), name: v.optional(v.string()), subject: v.optional(v.string()), body: v.string(), scenario: v.optional(scenarioValidator) },
  handler: async (ctx, args) => {
    await ctx.db.insert("presenterOutbox", { ...args, direction: "inbound", at: Date.now() });
    return null;
  },
});

export const outboxFor = internalQuery({
  args: { companyId: v.id("companies"), address: v.string() },
  handler: async (ctx, args) => {
    const digits = args.address.replace(/\D/g, "");
    const wanted = (address: string) => (address.includes("@") ? address.trim().toLowerCase() === args.address.trim().toLowerCase() : digits.length >= 10 && address.replace(/\D/g, "").endsWith(digits.slice(-10)));
    const rows = await ctx.db
      .query("presenterOutbox")
      .withIndex("by_company_at", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(300);
    return rows.filter((row) => row.direction === "outbound" && wanted(row.address)).map((row) => ({ body: row.body, at: row.at }));
  },
});

export const lookup = internalQuery({
  args: { companyId: v.id("companies"), kind: v.union(v.literal("customer"), v.literal("cleaner")), name: v.string() },
  handler: async (ctx, args) => {
    if (args.kind === "cleaner") {
      const rows = await ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", args.companyId))
        .collect();
      const found = rows.find((row) => row.name === args.name);
      return found ? { cleanerId: found._id } : null;
    }
    const customers = await ctx.db
      .query("customers")
      .withIndex("by_company_status", (q) => q.eq("companyId", args.companyId))
      .collect();
    const customer = customers.find((row) => row.name === args.name);
    if (!customer) return null;
    const property = await ctx.db
      .query("properties")
      .withIndex("by_company_customer", (q) => q.eq("companyId", args.companyId).eq("customerId", customer._id))
      .first();
    return property ? { customerId: customer._id, propertyId: property._id } : null;
  },
});

// ── Simulated participants ──────────────────────────────────────────────────────────────────────

const MAX_PARTICIPANTS = 60;

type Participant = { kind: "customer" | "cleaner" | "applicant"; name: string; phone: string };

/** The fictional people of a run's company who can text it: clients, cleaners and applicants with a number. */
export const participantsOf = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args): Promise<Participant[]> => {
    const [customers, cleaners, applicants] = await Promise.all([
      ctx.db
        .query("customers")
        .withIndex("by_company_status", (q) => q.eq("companyId", args.companyId))
        .take(MAX_PARTICIPANTS),
      ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", args.companyId))
        .take(MAX_PARTICIPANTS),
      ctx.db
        .query("applicants")
        .withIndex("by_company_created", (q) => q.eq("companyId", args.companyId))
        .order("desc")
        .take(MAX_PARTICIPANTS),
    ]);
    const people: Participant[] = [];
    for (const row of customers) if (row.phone) people.push({ kind: "customer", name: row.name, phone: row.phone });
    for (const row of cleaners) if (row.phone) people.push({ kind: "cleaner", name: row.name, phone: row.phone });
    for (const row of applicants) if (row.phone) people.push({ kind: "applicant", name: row.name ?? "Applicant", phone: row.phone });
    return people;
  },
});

/** Who the presenter may text as (Outbox › Reply as). */
export const participants = presenterQuery({
  args: {},
  capability: "simulate",
  handler: async (ctx): Promise<Participant[]> => {
    const run = await latestRun(ctx, ctx.userId);
    if (!run?.companyId || run.status !== "ready") return [];
    const companyId = run.companyId;
    return ctx.runQuery(internal.presenter.participantsOf, { companyId });
  },
});

/**
 * The presenter texts the demo company as one of its fictional people ("Hi, could tomorrow's visit move to Friday
 * afternoon?"). It arrives through the same door a real text uses (the texting webhook), so Care, Dispatch, Sales or
 * Recruiter handle it exactly as they would a real one, and both sides show in the outbox. Only a person of the
 * presenter's own current company may be spoken for; nothing reaches a phone.
 */
export const simulateReply = presenterAction({
  args: { phone: v.string(), body: v.string() },
  capability: "simulate",
  handler: async (ctx, args): Promise<{ words: string }> => {
    const body = args.body.trim();
    if (!body) throw userError("Write the message first.");
    if (body.length > 640) throw userError("Keep it to one text (640 characters or fewer).");
    const found = await ctx.runQuery(internal.presenter.scenarioState, { presenter: ctx.userId, scenario: "care" });
    if (!found) throw userError("Reset the demo first: there is no ready demo company.");
    const people = await ctx.runQuery(internal.presenter.participantsOf, { companyId: found.run.companyId });
    const digits = (value: string) => value.replace(/\D/g, "").slice(-10);
    const person = people.find((row) => digits(row.phone) === digits(args.phone));
    if (!person) throw userError("That number is not one of this demo company's people.");
    // The same two writes a scenario's own text makes (makeKit's text), with no scenario: it is the presenter's own.
    const { run } = found;
    await ctx.runMutation(internal.presenter.recordInbound, { companyId: run.companyId, channel: "sms", address: person.phone, name: person.name, body });
    await ctx.runMutation(internal.inbound.telnyx, { eventId: `presenter-reply-${run.runId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, to: run.smsNumber, from: person.phone, body, receivedAt: Date.now() });
    return { words: `Sent as ${person.name} (${person.kind}). Watch it arrive in the product; the reply will appear in the Outbox.` };
  },
});

// ── Scenarios ────────────────────────────────────────────────────────────────────────────────────

type RunRef = { runId: Id<"presenterRuns">; companyId: Id<"companies">; timezone: string; anchorDay: number; smsNumber: string };

function makeKit(ctx: Kit["ctx"], run: RunRef, scenario: ScenarioId, refs: Record<string, string>, log: string[] = []): Kit {
  return {
    ctx,
    ...run,
    scenario,
    refs,
    remember: (name, id) => {
      refs[name] = id;
    },
    note: (words) => {
      log.push(words);
    },
    at: (days, minute) => atLocalMinute(addLocalDays(run.anchorDay, days, run.timezone), minute, run.timezone),
    customer: async (name) => {
      const found = await ctx.runQuery(internal.presenter.lookup, { companyId: run.companyId, kind: "customer", name });
      if (!found || !("customerId" in found)) throw new Error(`The demo has no client named ${name}. Reset the demo.`);
      return found as { customerId: Id<"customers">; propertyId: Id<"properties"> };
    },
    cleaner: async (name) => {
      const found = await ctx.runQuery(internal.presenter.lookup, { companyId: run.companyId, kind: "cleaner", name });
      if (!found || !("cleanerId" in found)) throw new Error(`The demo has no cleaner named ${name}. Reset the demo.`);
      return found.cleanerId as Id<"cleaners">;
    },
    text: async (from, body, name) => {
      await ctx.runMutation(internal.presenter.recordInbound, { companyId: run.companyId, channel: "sms", address: from, ...(name ? { name } : {}), body, scenario });
      await ctx.runMutation(internal.inbound.telnyx, { eventId: `presenter-${run.runId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`, to: run.smsNumber, from, body, receivedAt: Date.now() });
    },
    lastSent: async (address, match) => {
      const rows = await ctx.runQuery(internal.presenter.outboxFor, { companyId: run.companyId, address });
      return rows.find((row) => !match || match.test(row.body)) ?? null;
    },
    linkToken: async (address, path) => {
      const rows = await ctx.runQuery(internal.presenter.outboxFor, { companyId: run.companyId, address });
      const pattern = new RegExp(`${path.replace(/[/.]/g, (c) => `\\${c}`)}([A-Za-z0-9_.-]+)`);
      for (const row of rows) {
        const found = row.body.match(pattern);
        // A sentence may end right after the link: its full stop is not part of the token.
        if (found) return found[1].replace(/\.+$/, "");
      }
      return null;
    },
  };
}

export const scenarioState = internalQuery({
  args: { presenter: v.string(), scenario: scenarioValidator },
  handler: async (ctx, args) => {
    const run = await latestRun(ctx, args.presenter);
    if (!run || run.status !== "ready" || !run.companyId || !run.smsNumber) return null;
    const companyId = run.companyId;
    const state = await ctx.db
      .query("presenterScenarios")
      .withIndex("by_company_scenario", (q) => q.eq("companyId", companyId).eq("scenario", args.scenario))
      .first();
    return { run: { runId: run._id, companyId, timezone: run.timezone, anchorDay: run.anchorDay, smsNumber: run.smsNumber }, state };
  },
});

const logKind = v.union(v.literal("setup"), v.literal("external"), v.literal("presenter"), v.literal("note"));

export const saveScenario = internalMutation({
  args: { runId: v.id("presenterRuns"), scenario: scenarioValidator, step: v.number(), status: v.union(v.literal("running"), v.literal("done")), refs: v.record(v.string(), v.string()), log: v.array(v.object({ step: v.number(), kind: logKind, words: v.string() })), restart: v.boolean(), expectedStep: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "ready" || !run.companyId) throw userError("This demo run is no longer current. Reset the demo.");
    const companyId = run.companyId;
    const now = Date.now();
    const existing = await ctx.db
      .query("presenterScenarios")
      .withIndex("by_company_scenario", (q) => q.eq("companyId", companyId).eq("scenario", args.scenario))
      .first();
    // Two clicks at once: the second finds the step already moved and changes nothing.
    if (!args.restart && (existing?.step ?? null) !== args.expectedStep) throw userError("This scenario moved on in the meantime. Look again, then continue.");
    const log = [...(args.restart ? [] : (existing?.log ?? [])), ...args.log.map((row) => ({ ...row, at: now }))].slice(-100);
    if (existing) await ctx.db.patch(existing._id, { step: args.step, status: args.status, refs: args.refs, log, updatedAt: now, ...(args.restart ? { startedAt: now } : {}) });
    else await ctx.db.insert("presenterScenarios", { companyId, runId: run._id, scenario: args.scenario, step: args.step, status: args.status, refs: args.refs, log, startedAt: now, updatedAt: now });
    return null;
  },
});

/**
 * Starts a scenario, or starts it again: its own starting records are made fresh (a new inquiry, a new visit),
 * so starting again never repeats a message to the same thread or doubles a record already in use.
 */
export const startScenario = presenterAction({
  args: { scenario: scenarioValidator },
  handler: async (ctx, args): Promise<{ words: string }> => {
    const scenario = scenarioById(args.scenario);
    const found = await ctx.runQuery(internal.presenter.scenarioState, { presenter: ctx.userId, scenario: args.scenario });
    if (!found) throw userError("Reset the demo first: there is no ready demo company.");
    const refs: Record<string, string> = {};
    const log: string[] = [];
    const kit = makeKit(ctx, found.run, args.scenario, refs, log);
    const words = await scenario.setup(kit);
    await ctx.runMutation(internal.presenter.saveScenario, { runId: found.run.runId, scenario: args.scenario, step: 0, status: "running", refs, log: [{ step: 0, kind: "setup", words }, ...log.map((line) => ({ step: 0, kind: "note" as const, words: line }))], restart: true, expectedStep: null });
    return { words };
  },
});

/**
 * Moves a scenario on by one event. An outside event (a text, a cleaner's answer, a customer's click) is made to
 * happen through the door the outside world uses. An agent's step or the presenter's own step is only checked:
 * if it has not happened yet, nothing moves and the presenter is told what is being waited for.
 */
export const advance = presenterAction({
  args: { scenario: scenarioValidator },
  handler: async (ctx, args): Promise<{ moved: boolean; words: string; done: boolean }> => {
    const scenario = scenarioById(args.scenario);
    const found = await ctx.runQuery(internal.presenter.scenarioState, { presenter: ctx.userId, scenario: args.scenario });
    if (!found) throw userError("Reset the demo first: there is no ready demo company.");
    if (!found.state) throw userError("Start the scenario first.");
    if (found.state.status === "done") return { moved: false, words: "This scenario is complete. Restart it to show it again.", done: true };
    const refs = { ...found.state.refs };
    const log: string[] = [];
    const kit = makeKit(ctx, found.run, args.scenario, refs, log);
    const entries: { step: number; kind: "external" | "presenter" | "note"; words: string }[] = [];
    let index = found.state.step;
    // Steps already done (an agent finished, the presenter acted) are passed, then one outside event happens.
    let words = "";
    let moved = false;
    while (index < scenario.steps.length) {
      const step = scenario.steps[index];
      if (step.who === "external") {
        if (moved) break;
        words = await step.run!(kit);
        entries.push({ step: index, kind: "external", words });
        index += 1;
        moved = true;
        continue;
      }
      if (!(await step.done!(kit))) {
        if (!moved) words = step.who === "presenter" ? `Your turn: ${step.explain}` : `Still working: ${step.explain}`;
        break;
      }
      entries.push({ step: index, kind: step.who === "presenter" ? "presenter" : "note", words: `Done: ${step.title}` });
      index += 1;
      moved = true;
      if (!words) words = `Done: ${step.title}`;
    }
    for (const line of log) entries.push({ step: index, kind: "note", words: line });
    const done = index >= scenario.steps.length;
    if (moved || entries.length) await ctx.runMutation(internal.presenter.saveScenario, { runId: found.run.runId, scenario: args.scenario, step: index, status: done ? "done" : "running", refs, log: entries, restart: false, expectedStep: found.state.step });
    const sentence = words && !/[.!?]$/.test(words) ? `${words}.` : words;
    return { moved, words: done ? `${sentence} The scenario is complete.`.trim() : words, done };
  },
});

/** Who holds or was offered a visit of a demo company, for a scenario to read where its visit stands. */
export const jobCrew = internalQuery({
  args: { companyId: v.id("companies"), jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", args.companyId).eq("jobId", args.jobId))
      .collect();
    return Promise.all(
      rows.map(async (row) => {
        const cleaner = await ctx.db.get(row.cleanerId);
        return { assignmentId: row._id, cleanerId: row.cleanerId, name: cleaner?.name ?? "", phone: cleaner?.phone ?? null, status: row.status, offerKind: row.offerKind ?? null };
      }),
    );
  },
});
