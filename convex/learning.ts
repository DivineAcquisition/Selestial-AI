/**
 * Learning from operations, for one company (docs/learning/00-architecture.md): history imported for measurement
 * only, the decisions its Sales agent made on quote follow-ups, what they came to, corrections and replays.
 *
 * The company and the caller's role always come from the signed-in member (lib/builders.ts), never from arguments,
 * and every read checks the row's company again. Nothing here sends a message, enters a queue, schedules a visit,
 * moves money, charges for AI or changes a live record: history lives in its own tables, a replay only records what
 * each policy would have done, and a correction becomes an entry in Company Knowledge › Needs review, where approving
 * it is what changes anything.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { managerMutation, managerQuery, ownerMutation } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { recordEvent } from "./lib/events";
import { saveCorrection } from "./lib/knowledge/improve";
import { captureFollowUp } from "./lib/learning/capture";
import { classifyQuoteOutcome, CATEGORY_WORDS, OUTCOME_CATEGORIES, QUOTE_TRIAL_PLAN, type OutcomeCategory } from "./lib/learning/cases";
import { COMPANY_RECORD_FITTING, privacyPosition, withdrawalPlan } from "./lib/learning/dataUse";
import { Boundary } from "./lib/learning/harness";
import { HISTORY_ENTITIES, HISTORY_FIELDS, preview, readRow, reconstructQuotes, resolveLinks, SOURCE_PATTERN, type ImportSettings, type StoredRecord } from "./lib/learning/history";
import { measureAreas } from "./lib/learning/agents";
import { ACTIONS, baselinePolicy, candidatePolicy, type QuoteDecision, type QuoteSnapshot } from "./lib/learning/quoteFollowUp";
import { CORRECTION_SCOPES, IMPORT_STATUSES } from "./lib/learning/schema";
import { literals } from "./lib/statuses";

/** Rows per file: a larger history is split into several files, each previewed on its own. */
export const MAX_ROWS = 4000;
/** Rows a staging call takes, and rows a background batch writes. */
export const STAGE_CHUNK = 500;
export const BATCH = 200;
const RETAIN_MONTHS = { min: 1, max: 36, default: 24 };

type Ctx = QueryCtx | MutationCtx;

async function ownImport(ctx: Ctx, companyId: Id<"companies">, importId: string): Promise<Doc<"historyImports">> {
  const id = ctx.db.normalizeId("historyImports", importId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== companyId) notFound();
  return row;
}

async function ownCase(ctx: Ctx, companyId: Id<"companies">, caseId: string): Promise<Doc<"learningCases">> {
  const id = ctx.db.normalizeId("learningCases", caseId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== companyId) notFound();
  return row;
}

function settingsOf(row: Doc<"historyImports">): ImportSettings {
  return { entity: row.entity, source: row.source, mapping: row.mapping, timezone: row.timezone, dateOrder: row.dateOrder, currency: row.currency };
}

async function stagedRows(ctx: Ctx, row: Doc<"historyImports">, from = 0, count = MAX_ROWS): Promise<Doc<"historyRows">[]> {
  return ctx.db
    .query("historyRows")
    .withIndex("by_company_import_index", (q) => q.eq("companyId", row.companyId).eq("importId", row._id).gte("index", from))
    .take(count);
}

// ── History import ──────────────────────────────────────────────────────────────────────────────

/**
 * Starts a history file. Only the Owner may, because only the Owner can say the company has the right to use it for
 * measuring its own decisions. Support sessions cannot (the builder's default). Only mapped columns are kept.
 */
export const stageImport = ownerMutation({
  args: {
    source: v.string(),
    entity: literals(HISTORY_ENTITIES),
    fileName: v.string(),
    header: v.array(v.string()),
    mapping: v.record(v.string(), v.number()),
    timezone: v.optional(v.string()),
    currency: v.optional(v.string()),
    dateOrder: v.union(v.literal("mdy"), v.literal("dmy"), v.null()),
    authority: v.string(),
    retainMonths: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const source = args.source.trim().toLowerCase();
    if (!SOURCE_PATTERN.test(source)) throw userError("Name the source in lowercase letters, digits and dashes, like highlevel or jobber-2025.");
    const authority = args.authority.trim();
    if (authority.length < 12) throw userError("Say on what basis the company may use this file (for example: our own HighLevel export, exported by the Owner).");
    if (args.header.length === 0 || args.header.length > 200) throw userError("The file needs a header row of up to 200 columns.");
    const fields = HISTORY_FIELDS[args.entity];
    for (const [key, column] of Object.entries(args.mapping)) {
      if (!fields.some((f) => f.key === key)) throw userError(`"${key}" is not a field of this kind of record.`);
      if (!Number.isInteger(column) || column < 0 || column >= args.header.length) throw userError(`The column chosen for ${key} is not in the file.`);
    }
    for (const field of fields.filter((f) => f.required || f.key === "externalId")) {
      if (args.mapping[field.key] === undefined) throw userError(`Choose the column for ${field.label}.`);
    }
    const company = (await ctx.db.get(ctx.companyId))!;
    const timezone = args.timezone ?? company.timezone;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      throw userError("That time zone is not recognized.");
    }
    const months = Math.round(args.retainMonths ?? RETAIN_MONTHS.default);
    if (months < RETAIN_MONTHS.min || months > RETAIN_MONTHS.max) throw userError(`Keep history between ${RETAIN_MONTHS.min} and ${RETAIN_MONTHS.max} months.`);
    const now = Date.now();
    const importId = await ctx.db.insert("historyImports", {
      companyId: ctx.companyId,
      source,
      entity: args.entity,
      fileName: args.fileName.trim().slice(0, 120) || "history.csv",
      header: args.header.map((h) => h.slice(0, 80)),
      mapping: args.mapping,
      timezone,
      currency: (args.currency ?? "USD").toUpperCase().slice(0, 3),
      dateOrder: args.dateOrder,
      status: "staged",
      purpose: "review_decision",
      authority: authority.slice(0, 500),
      authorizedBy: ctx.member._id,
      retainUntil: now + months * 30 * 86_400_000,
      rows: 0,
      cursor: 0,
      written: 0,
      unchanged: 0,
      corrected: 0,
      skipped: 0,
      batches: 0,
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "learning.history_staged", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "companies", id: ctx.companyId }, data: { importId, entity: args.entity, source } });
    return { importId };
  },
});

/** Adds rows to a staged file, by their position. Sending the same position again replaces it, so a retry is safe. */
export const addRows = ownerMutation({
  args: { importId: v.string(), start: v.number(), rows: v.array(v.array(v.string())) },
  handler: async (ctx, args) => {
    const row = await ownImport(ctx, ctx.companyId, args.importId);
    if (row.status !== "staged") throw userError("This file is no longer being staged.");
    if (args.rows.length > STAGE_CHUNK) throw userError(`Send at most ${STAGE_CHUNK} rows at a time.`);
    if (!Number.isInteger(args.start) || args.start < 0 || args.start + args.rows.length > MAX_ROWS) throw userError(`A file holds at most ${MAX_ROWS} rows. Split a longer history into several files.`);
    const mapped = new Set(Object.values(row.mapping));
    const existing = new Map((await stagedRows(ctx, row, args.start, args.rows.length)).map((r) => [r.index, r]));
    for (const [offset, cells] of args.rows.entries()) {
      const index = args.start + offset;
      // Columns nobody mapped are never stored: they may hold contact details or notes the measure doesn't need.
      const kept = Array.from({ length: row.header.length }, (_, i) => (mapped.has(i) ? String(cells[i] ?? "").slice(0, 500) : ""));
      const prior = existing.get(index);
      if (prior) await ctx.db.patch(prior._id, { cells: kept });
      else await ctx.db.insert("historyRows", { companyId: ctx.companyId, importId: row._id, index, cells: kept });
    }
    const rows = Math.max(row.rows, args.start + args.rows.length);
    await ctx.db.patch(row._id, { rows, updatedAt: Date.now() });
    return { rows };
  },
});

/** What the file would bring in, before anything is written: mapped fields, duplicates, gaps, dates and measures. */
export const previewImport = managerQuery({
  args: { importId: v.string() },
  handler: async (ctx, args) => {
    const row = await ownImport(ctx, ctx.companyId, args.importId);
    const rows = await stagedRows(ctx, row);
    const settings = settingsOf(row);
    const keys = new Set<string>();
    for (const staged of rows) {
      const read = readRow(staged.cells, staged.index, settings);
      if (read.record) keys.add(read.record.key);
    }
    // Already imported: the same key from an earlier file of this company (never another company's).
    const existing = new Set<string>();
    for (const key of keys) {
      const found = await ctx.db.query("historyRecords").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).first();
      if (found && found.importId !== row._id) existing.add(key);
    }
    const result = preview(
      rows.map((r) => r.cells),
      row.header,
      settings,
      existing,
    );
    return { import: summary(row), preview: result.preview };
  },
});

function summary(row: Doc<"historyImports">) {
  return {
    id: row._id,
    source: row.source,
    entity: row.entity,
    fileName: row.fileName,
    status: row.status,
    rows: row.rows,
    cursor: row.cursor,
    written: row.written,
    unchanged: row.unchanged,
    corrected: row.corrected,
    skipped: row.skipped,
    batches: row.batches,
    timezone: row.timezone,
    currency: row.currency,
    purpose: row.purpose,
    authority: row.authority,
    retainUntil: row.retainUntil,
    lastError: row.lastError ?? null,
    withdrawal: row.withdrawal ?? null,
    createdAt: row.createdAt,
    committedAt: row.committedAt ?? null,
  };
}

/** Writes the staged file into history, in restartable batches. Records already there with the same key are corrected. */
export const commitImport = ownerMutation({
  args: { importId: v.string() },
  handler: async (ctx, args) => {
    const row = await ownImport(ctx, ctx.companyId, args.importId);
    if (row.status !== "staged") throw userError("Only a staged file can be imported.");
    if (row.rows === 0) throw userError("Add the file's rows first.");
    await ctx.db.patch(row._id, { status: "committing", cursor: 0, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.learning.runBatch, { importId: row._id });
    return { status: "committing" as const };
  },
});

/** Continues a run that stopped (an error, a deploy). It starts from the stored cursor: nothing is written twice. */
export const resumeImport = ownerMutation({
  args: { importId: v.string() },
  handler: async (ctx, args) => {
    const row = await ownImport(ctx, ctx.companyId, args.importId);
    if (row.status !== "committing" && row.status !== "rolling_back" && row.status !== "withdrawn") throw userError("Nothing is running for this file.");
    if (await pendingBatch(ctx, row._id)) throw userError("This file's next batch is already waiting to run.");
    await ctx.db.patch(row._id, { lastError: undefined, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.learning.runBatch, { importId: row._id });
    return { status: row.status };
  },
});

/** Whether a batch for this file is already scheduled, so a resume never starts a second chain. */
async function pendingBatch(ctx: MutationCtx, importId: Id<"historyImports">): Promise<boolean> {
  const pending = await ctx.db.system.query("_scheduled_functions").filter((q) => q.or(q.eq(q.field("state.kind"), "pending"), q.eq(q.field("state.kind"), "inProgress"))).take(500);
  return pending.some((job) => job.name.includes("runBatch") && (job.args[0] as { importId?: string } | undefined)?.importId === importId);
}

/**
 * Undoes an import: records it created are deleted, records it corrected go back to what they were. A later import
 * that corrected this one's records is rolled back first, so nothing is restored out of order.
 */
export const rollbackImport = ownerMutation({
  args: { importId: v.string() },
  handler: async (ctx, args) => {
    const row = await ownImport(ctx, ctx.companyId, args.importId);
    if (row.status !== "committed") throw userError("Only an imported file can be rolled back.");
    const later = await ctx.db.query("historyRecords").withIndex("by_company_prior", (q) => q.eq("companyId", ctx.companyId).eq("priorImportId", row._id)).first();
    if (later && later.importId !== row._id) throw userError("A later file corrected records from this one. Roll that file back first.");
    await ctx.db.patch(row._id, { status: "rolling_back", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.learning.runBatch, { importId: row._id });
    return { status: "rolling_back" as const };
  },
});

/**
 * Withdraws a file: processing stops at once, its rows and records are removed in batches (records it corrected go
 * back to the earlier file's values), and the steps are recorded. No dataset or model has been fitted on company
 * records (lib/learning/dataUse.ts), so there is nothing to retrain; if one ever were, it would be flagged here,
 * because deleting rows does not remove what a model already learned from them.
 */
export const withdrawImport = ownerMutation({
  args: { importId: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ownImport(ctx, ctx.companyId, args.importId);
    if (row.status === "withdrawn") throw userError("This file was already withdrawn.");
    await startWithdrawal(ctx, row, { by: ctx.member._id, reason: args.reason.trim().slice(0, 500) || "Withdrawn by the Owner." });
    return { status: "withdrawn" as const };
  },
});

/** Stops the file and starts removing it. Without `by`, because the time it was to be kept ended. */
async function startWithdrawal(ctx: MutationCtx, row: Doc<"historyImports">, input: { by?: Id<"members">; reason: string }): Promise<void> {
  const plan = withdrawalPlan(`history:${row._id}`, [{ kind: "history_record", id: row._id, sourceKeys: [`history:${row._id}`], deletable: true }]);
  const steps = [
    { step: "stop", target: "Import and rollback runs for this file", done: true },
    { step: "remove", target: "Staged rows of this file", done: false },
    { step: "remove", target: "History records from this file (records it corrected go back to the earlier file's values)", done: false },
    { step: "invalidate", target: "Previews and reports: they are computed when read, so none is kept", done: true },
    ...plan.review.map((r) => ({ step: "review", target: r.kind, done: true, note: r.note })),
    { step: "review", target: "Datasets and model versions: none uses company records (fitting on company records is not allowed)", done: true, note: COMPANY_RECORD_FITTING.why },
  ];
  const now = Date.now();
  await ctx.db.patch(row._id, { status: "withdrawn", withdrawal: { at: now, ...(input.by ? { by: input.by } : {}), reason: input.reason, steps }, updatedAt: now });
  await recordEvent(ctx, { companyId: row.companyId, type: input.by ? "learning.history_withdrawn" : "learning.history_expired", actor: input.by ? { kind: "member", memberId: input.by } : { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { importId: row._id } });
  await ctx.scheduler.runAfter(0, internal.learning.runBatch, { importId: row._id });
}

/** Files looked at in one run. More wait for the next page, started at once. */
const EXPIRE_BATCH = 25;

/**
 * Daily: a file whose "kept until" day has passed is removed, the same way as one the Owner withdraws, whatever state it
 * was left in: imported, never imported, or rolled back (its rows are still staged).
 */
export const expireImports = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    let started = 0;
    for (const status of IMPORT_STATUSES) {
      if (status === "withdrawn" || started >= EXPIRE_BATCH) continue;
      const due = await ctx.db
        .query("historyImports")
        .withIndex("by_status_retain", (q) => q.eq("status", status).lte("retainUntil", now))
        .take(EXPIRE_BATCH - started);
      for (const row of due) await startWithdrawal(ctx, row, { reason: "The time it was to be kept ended." });
      started += due.length;
    }
    if (started >= EXPIRE_BATCH) await ctx.scheduler.runAfter(0, internal.learning.expireImports, {});
    return started;
  },
});

/** Key order differs between a stored row and a freshly read one, so values are compared with sorted keys. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
  return value;
}

function sameRecord(a: StoredRecord, b: StoredRecord): boolean {
  const pick = (r: StoredRecord) => JSON.stringify(canonical([r.eventAt, r.precision, r.localDate, r.money ?? null, r.fields, r.refs]));
  return pick(a) === pick(b);
}

function stored(row: Doc<"historyRecords">): StoredRecord & { entity: Doc<"historyRecords">["entity"] } {
  return { entity: row.entity, source: row.source, externalId: row.externalId, key: row.key, eventAt: row.eventAt, precision: row.precision, localDate: row.localDate, money: row.money, fields: row.fields, refs: row.refs as StoredRecord["refs"] };
}

/**
 * One batch of an import, a rollback or a withdrawal. It reads its import's status first: a withdrawn file stops
 * importing at the next batch. It writes only history tables, and schedules only itself.
 */
export const runBatch = internalMutation({
  args: { importId: v.id("historyImports") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.importId);
    if (!row) return;
    const now = Date.now();
    const again = () => ctx.scheduler.runAfter(0, internal.learning.runBatch, { importId: row._id });
    const actor = { kind: "member" as const, memberId: row.authorizedBy };

    if (row.status === "committing") {
      const staged = await stagedRows(ctx, row, row.cursor, BATCH);
      let { written, unchanged, corrected, skipped } = row;
      const settings = settingsOf(row);
      const seen = new Set<string>();
      for (const cells of staged) {
        const read = readRow(cells.cells, cells.index, settings);
        if (!read.record || seen.has(read.record.key)) {
          skipped++;
          continue;
        }
        seen.add(read.record.key);
        const record = read.record;
        const existing = await ctx.db.query("historyRecords").withIndex("by_company_key", (q) => q.eq("companyId", row.companyId).eq("key", record.key)).first();
        const values = { entity: record.entity, source: record.source, externalId: record.externalId, key: record.key, eventAt: record.eventAt, precision: record.precision, localDate: record.localDate, money: record.money, fields: record.fields, refs: record.refs as Record<string, string> };
        if (!existing) {
          await ctx.db.insert("historyRecords", { companyId: row.companyId, ...values, importId: row._id, revision: 1, ingestedAt: now, updatedAt: now });
          written++;
        } else if (sameRecord(stored(existing), record)) unchanged++;
        else if (existing.importId === row._id) {
          // This same file, run again after an interruption: the later row wins, without a second revision.
          await ctx.db.patch(existing._id, { ...values, updatedAt: now });
          unchanged++;
        } else {
          const was = { entity: existing.entity, source: existing.source, externalId: existing.externalId, key: existing.key, eventAt: existing.eventAt, precision: existing.precision, localDate: existing.localDate, money: existing.money, fields: existing.fields, refs: existing.refs };
          await ctx.db.patch(existing._id, { ...values, importId: row._id, revision: existing.revision + 1, prior: { importId: existing.importId, revision: existing.revision, ...was }, priorImportId: existing.importId, updatedAt: now });
          corrected++;
        }
      }
      const cursor = staged.length ? staged[staged.length - 1]!.index + 1 : row.cursor;
      const done = staged.length < BATCH;
      await ctx.db.patch(row._id, { cursor, written, unchanged, corrected, skipped, batches: row.batches + 1, updatedAt: now, ...(done ? { status: "committed" as const, committedAt: now } : {}) });
      if (done) await recordEvent(ctx, { companyId: row.companyId, type: "learning.history_committed", actor, subject: { table: "companies", id: row.companyId }, data: { importId: row._id, written, corrected, unchanged, skipped } });
      else await again();
      return;
    }

    if (row.status === "rolling_back" || row.status === "withdrawn") {
      const records = await ctx.db.query("historyRecords").withIndex("by_company_import", (q) => q.eq("companyId", row.companyId).eq("importId", row._id)).take(BATCH);
      for (const record of records) {
        if (record.prior) {
          const { importId, revision, ...was } = record.prior;
          await ctx.db.patch(record._id, { ...was, importId, revision, prior: undefined, priorImportId: undefined, updatedAt: now });
        } else await ctx.db.delete(record._id);
      }
      // A withdrawn file's values kept as a later file's "prior" go too: that later file can no longer roll back to them.
      const heldAsPrior = row.status === "withdrawn" ? await ctx.db.query("historyRecords").withIndex("by_company_prior", (q) => q.eq("companyId", row.companyId).eq("priorImportId", row._id)).take(BATCH) : [];
      for (const record of heldAsPrior) await ctx.db.patch(record._id, { prior: undefined, priorImportId: undefined, updatedAt: now });
      const staged = row.status === "withdrawn" ? await stagedRows(ctx, row, 0, BATCH) : [];
      for (const cells of staged) await ctx.db.delete(cells._id);
      const more = records.length === BATCH || heldAsPrior.length === BATCH || staged.length === BATCH;
      if (more) {
        await ctx.db.patch(row._id, { batches: row.batches + 1, updatedAt: now });
        await again();
        return;
      }
      if (row.status === "rolling_back") {
        await ctx.db.patch(row._id, { status: "rolled_back", batches: row.batches + 1, updatedAt: now });
        await recordEvent(ctx, { companyId: row.companyId, type: "learning.history_rolled_back", actor, subject: { table: "companies", id: row.companyId }, data: { importId: row._id } });
      } else {
        const steps = (row.withdrawal?.steps ?? []).map((s) => ({ ...s, done: true }));
        await ctx.db.patch(row._id, { batches: row.batches + 1, updatedAt: now, ...(row.withdrawal ? { withdrawal: { ...row.withdrawal, steps } } : {}) });
      }
    }
  },
});

// ── Decisions ───────────────────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;

/** The production rules' decision for a captured case, recorded with it. Pure: it only reads the snapshot. */
function proposedOf(decision: QuoteDecision) {
  return { policy: baselinePolicy.version, action: decision.action, reasonCodes: decision.reasonCodes, ...(decision.draft ? { draft: decision.draft } : {}), evidence: decision.evidence.map((e) => ({ kind: e.kind, ref: e.ref, ...(e.version !== undefined ? { version: e.version } : {}) })) };
}

/** What the reminder came to, from the live outcome tracker, kept apart from the case. */
async function evaluateCase(ctx: MutationCtx, row: Doc<"learningCases">, now: number): Promise<void> {
  const snapshot = row.snapshot as QuoteSnapshot;
  const outcome = (await ctx.db.query("outcomeRecords").withIndex("by_company_workflow_key_open", (q) => q.eq("companyId", row.companyId).eq("workflow", "quote_follow_up").eq("key", `customer:${snapshot.customerRef}`)).take(20))
    .filter((o) => o.createdAt <= row.asOf + DAY)
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const classified = outcome
    ? classifyQuoteOutcome({ state: outcome.state, open: outcome.open, outcomeKind: outcome.outcome?.kind ?? null, rulesVersion: outcome.rulesVersion || null, windowEndsAt: outcome.windowEndsAt, hasActionRef: Boolean(outcome.action.ref?.id) }, now)
    : { category: (row.asOf + 14 * DAY > now ? "still_open" : "missing_evidence") as OutcomeCategory, flags: ["no_outcome_record"] };
  const values = {
    companyId: row.companyId,
    caseId: row._id,
    windowEndsAt: outcome?.windowEndsAt ?? row.asOf + 14 * DAY,
    category: classified.category,
    finalEvidence: outcome?.outcome?.ref ? [{ kind: "record", ref: `${outcome.outcome.ref.table}:${outcome.outcome.ref.id}` }] : [],
    attribution: outcome?.outcome?.attribution ?? ("none" as const),
    costMicros: 0,
    flags: classified.flags,
    evaluatedAt: now,
  };
  const prior = await ctx.db.query("learningEvaluations").withIndex("by_company_case", (q) => q.eq("companyId", row.companyId).eq("caseId", row._id)).first();
  if (prior) await ctx.db.patch(prior._id, values);
  else await ctx.db.insert("learningEvaluations", values);
}

/**
 * Captures the company's recent quote reminders as decision cases: what was known when each was decided, and what
 * the production rules chose. Capturing again refreshes a case's evaluation, not the case.
 */
export const captureRecent = managerMutation({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const days = Math.min(Math.max(Math.round(args.days ?? 30), 1), 90);
    const now = Date.now();
    const since = now - days * DAY;
    let captured = 0;
    let refreshed = 0;
    for (const status of ["sent", "scheduled", "stopped", "cancelled", "skipped", "proposed", "failed"] as const) {
      const followUps = await ctx.db.query("salesFollowUps").withIndex("by_company_status_due", (q) => q.eq("companyId", ctx.companyId).eq("status", status).gte("dueAt", since)).take(60);
      for (const followUp of followUps) {
        if (followUp.purpose !== "quote") continue;
        const key = `live:${followUp._id}`;
        const existing = await ctx.db.query("learningCases").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).first();
        if (existing) {
          await evaluateCase(ctx, existing, now);
          refreshed++;
          continue;
        }
        const found = await captureFollowUp(ctx, ctx.companyId, followUp._id);
        if (!found) continue;
        const decision = baselinePolicy.decide(found.snapshot);
        const caseId = await ctx.db.insert("learningCases", {
          companyId: ctx.companyId,
          workflow: "quote_follow_up",
          origin: "live",
          key,
          asOf: found.snapshot.asOf,
          label: found.label,
          subjects: found.subjects,
          sourceVersions: found.sourceVersions,
          snapshot: found.snapshot,
          allowedActions: [...ACTIONS],
          proposed: proposedOf(decision),
          flags: found.flags,
          capturedBy: ctx.member._id,
          createdAt: now,
        });
        await evaluateCase(ctx, (await ctx.db.get(caseId))!, now);
        captured++;
      }
    }
    return { captured, refreshed };
  },
});

export const cases = managerQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("learningCases").withIndex("by_company_workflow_asof", (q) => q.eq("companyId", ctx.companyId).eq("workflow", "quote_follow_up")).order("desc").take(100);
    return Promise.all(
      rows.map(async (row) => {
        const evaluation = await ctx.db.query("learningEvaluations").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).first();
        const corrections = await ctx.db.query("learningCorrections").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).take(10);
        return { id: row._id, label: row.label, asOf: row.asOf, origin: row.origin, action: row.proposed.action, reasonCodes: row.proposed.reasonCodes, flags: row.flags, category: evaluation?.category ?? null, corrections: corrections.length };
      }),
    );
  },
});

/** One decision: its frozen inputs, the evidence it cited with the version then and now, what it came to, corrections and replays. */
export const caseDetail = managerQuery({
  args: { caseId: v.string() },
  handler: async (ctx, args) => {
    const row = await ownCase(ctx, ctx.companyId, args.caseId);
    const snapshot = row.snapshot as QuoteSnapshot;
    const evidence = await Promise.all(
      row.proposed.evidence.map(async (e) => {
        if (e.kind !== "knowledge") return { ...e, label: e.kind === "playbook" ? `Playbook answer: ${e.ref.replace(/^playbook:/, "")}` : e.kind === "pricing" ? "Live pricing" : "Record", now: null as number | null };
        const id = ctx.db.normalizeId("knowledgeEntries", e.ref);
        const entry = id ? await ctx.db.get(id) : null;
        const own = entry && entry.companyId === ctx.companyId ? entry : null;
        return { ...e, label: own?.title ?? "Knowledge no longer available", now: own?.liveVersion ?? null };
      }),
    );
    const evaluation = await ctx.db.query("learningEvaluations").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).first();
    const corrections = await ctx.db.query("learningCorrections").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).take(20);
    const replays = await ctx.db.query("learningReplays").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", row._id)).order("desc").take(5);
    const correctionRows = await Promise.all(
      corrections.map(async (c) => {
        const entry = c.entryId ? await ctx.db.get(c.entryId) : null;
        return { id: c._id, scope: c.scope, expectedAction: c.expectedAction, change: c.change, entryStatus: entry?.status ?? null, createdAt: c.createdAt };
      }),
    );
    return {
      id: row._id,
      label: row.label,
      asOf: row.asOf,
      workflow: row.workflow,
      flags: row.flags,
      proposed: row.proposed,
      allowedActions: row.allowedActions,
      sourceVersions: row.sourceVersions,
      inputs: {
        stage: snapshot.opportunity.stage,
        quote: snapshot.quote ? { status: snapshot.quote.status, totalCents: snapshot.quote.totalCents, service: snapshot.quote.serviceName, expiresAt: snapshot.quote.expiresAt, revision: snapshot.quote.revision } : null,
        message: snapshot.message,
        openQuestion: snapshot.openQuestion,
        knowledge: snapshot.knowledge.map((k) => ({ title: k.title, version: k.version, currentVersion: k.currentVersion, scoped: Boolean(k.appliesTo.customerRefs?.length) })),
        pricing: snapshot.pricing?.addOns.map((a) => ({ label: a.label, priceCents: a.priceCents, per: a.per })) ?? [],
        reach: snapshot.reach,
        permission: snapshot.permission,
      },
      evidence,
      evaluation: evaluation ? { category: evaluation.category, words: CATEGORY_WORDS[evaluation.category as OutcomeCategory] ?? evaluation.category, windowEndsAt: evaluation.windowEndsAt, attribution: evaluation.attribution, flags: evaluation.flags, finalEvidence: evaluation.finalEvidence } : null,
      corrections: correctionRows,
      replays: replays.map((r) => ({ id: r._id, at: r.at, results: r.results, sideEffects: r.sideEffects })),
    };
  },
});

/**
 * Corrects a decision: the change, what should have happened, and its scope. It becomes a knowledge entry in Needs
 * review (scoped to this customer as an exception, or company-wide). Nothing changes until someone approves it there.
 */
export const correct = managerMutation({
  args: { caseId: v.string(), scope: literals(CORRECTION_SCOPES), expectedAction: literals(ACTIONS), change: v.string() },
  handler: async (ctx, args) => {
    const row = await ownCase(ctx, ctx.companyId, args.caseId);
    const snapshot = row.snapshot as QuoteSnapshot;
    const change = args.change.trim();
    if (change.length < 8) throw userError("Write what Selestial should do or say instead.");
    const customerId = args.scope === "this_customer" ? ctx.db.normalizeId("customers", snapshot.customerRef) : null;
    if (args.scope === "this_customer") {
      const customer = customerId ? await ctx.db.get(customerId) : null;
      if (!customer || customer.companyId !== ctx.companyId) notFound();
    }
    const entryId = await saveCorrection(ctx, {
      companyId: ctx.companyId,
      role: ctx.role,
      memberId: ctx.member._id,
      original: row.proposed.draft ?? `The agent chose: ${row.proposed.action.replace(/_/g, " ")}.`,
      corrected: change,
      record: { table: "learningCases", id: row._id, label: `Decision review: ${row.label}` },
      agents: ["sales"],
      ...(customerId ? { customerId } : {}),
    });
    const correctionId = await ctx.db.insert("learningCorrections", {
      companyId: ctx.companyId,
      caseId: row._id,
      scope: args.scope,
      expectedAction: args.expectedAction,
      change: change.slice(0, 2000),
      evidence: row.proposed.evidence,
      entryId,
      createdBy: ctx.member._id,
      createdAt: Date.now(),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "learning.decision_corrected", actor: { kind: "member", memberId: ctx.member._id }, subject: { table: "knowledgeEntries", id: entryId }, data: { scope: args.scope } });
    return { correctionId, entryId };
  },
});

/**
 * Replays one case through the production rules and the candidate. The policies read the frozen snapshot only; the
 * recording boundary stands in for the outbox, so nothing is sent, queued or charged. The replay is recorded.
 */
export const replay = managerMutation({
  args: { caseId: v.string() },
  handler: async (ctx, args) => {
    const row = await ownCase(ctx, ctx.companyId, args.caseId);
    const results = [baselinePolicy, candidatePolicy].map((policy) => {
      const decision = policy.decide(structuredClone(row.snapshot) as QuoteSnapshot);
      const routed = new Boundary().route(row.snapshot as QuoteSnapshot, decision);
      return { policy: policy.name, version: policy.version, action: decision.action, reasonCodes: decision.reasonCodes, ...(decision.draft ? { draft: decision.draft } : {}), evidence: decision.evidence.map((e) => ({ kind: e.kind, ref: e.ref, ...(e.version !== undefined ? { version: e.version } : {}) })), routed: routed.routed };
    });
    const replayId = await ctx.db.insert("learningReplays", { companyId: ctx.companyId, caseId: row._id, results, sideEffects: { sent: 0, queued: 0, charged: 0 }, by: ctx.member._id, at: Date.now() });
    return { replayId, results };
  },
});

// ── The company's own view ──────────────────────────────────────────────────────────────────────

/**
 * The company's private report: its own decisions and history only. Nothing in it is pooled with other companies,
 * and the shared thresholds that decide what Selestial shows across companies are not changed by it.
 */
export const report = managerQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const imports = await ctx.db.query("historyImports").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50);
    const outcomes = await ctx.db.query("outcomeRecords").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(2000);
    const caseRows = await ctx.db.query("learningCases").withIndex("by_company_workflow_asof", (q) => q.eq("companyId", ctx.companyId).eq("workflow", "quote_follow_up")).take(500);
    const evaluations = await Promise.all(caseRows.map((c) => ctx.db.query("learningEvaluations").withIndex("by_company_case", (q) => q.eq("companyId", ctx.companyId).eq("caseId", c._id)).first()));
    const caseTally = OUTCOME_CATEGORIES.map((category) => ({ category, count: evaluations.filter((e) => e?.category === category).length }));
    const records: StoredRecord[] = [];
    for (const entity of ["quote", "follow_up", "quote_decision", "booking", "visit", "payment", "refund"] as const) {
      const rows = await ctx.db.query("historyRecords").withIndex("by_company_entity_event", (q) => q.eq("companyId", ctx.companyId).eq("entity", entity)).take(1500);
      records.push(...rows.map((r) => stored(r)));
    }
    const rebuilt = reconstructQuotes(records, resolveLinks(records), now);
    const history = OUTCOME_CATEGORIES.map((category) => ({ category, count: rebuilt.filter((q) => q.category === category).length }));
    const pendingReview = (await ctx.db.query("learningCorrections").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50)).length;
    return {
      dataUse: { privacy: privacyPosition(), fitting: COMPANY_RECORD_FITTING },
      imports: imports.map(summary),
      cases: { total: caseRows.length, tally: caseTally, legacy: evaluations.filter((e) => e?.flags.includes("legacy_incomplete")).length },
      history: { quotes: rebuilt.length, tally: history, unevaluable: rebuilt.filter((q) => q.unevaluable.length).length, labor: records.filter((r) => r.entity === "visit" && (typeof r.fields.workedMinutes === "number" || typeof r.fields.actualStart === "number")).length },
      agents: measureAreas(outcomes.map((o) => ({ companyId: o.companyId, workflow: o.workflow, state: o.state, open: o.open, legacy: !o.rulesVersion })), "company"),
      corrections: pendingReview,
      trial: { plan: QUOTE_TRIAL_PLAN, running: false },
    };
  },
});
