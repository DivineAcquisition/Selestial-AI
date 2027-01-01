/**
 * Bringing existing pricing into Services. Code reads every row, and Selestial then organizes the list: which rows are one
 * service, which are extras, what is neither (lib/services/arrange.ts). It never writes an amount; code reads each from
 * the file. Neither costs credits. Everything waits for a person: a proposed service or a row becomes a draft or is skipped. A draft from an import carries the row's source as evidence into
 * its review, and a flagged value is held as illustrative until confirmed.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { recordMeter } from "./agentUsage";
import { usageMeter } from "./lib/ai/meter";
import { paidAi } from "./lib/aiBudget/paid";
import { companyQuery, managerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { allow } from "./lib/rateLimit";
import { isManager } from "./lib/roles";
import { ARRANGE_LIMITS, checkArrangement, specFromArranged, tagNumbers, type RawArrangement } from "./lib/services/arrange";
import { arrangerReady, arrangeWithModel } from "./lib/services/arranger";
import { FLAG_WORDS, flagDuplicates, IMPORT_LIMITS, rowsFromCsv, rowsFromText, specFromRow } from "./lib/services/imports";
import { categoryValidator } from "./lib/services/spec";
import { draftOf, normalizeSpec, openChanges } from "./lib/services/store";
import { bookingForms, createDraft } from "./lib/services/workflow";

const DAY = 24 * 60 * 60 * 1000;
/** Organizing is free to the company, so one company can ask this many times a day. */
const ARRANGED_PER_DAY = 20;
/** Longer than the call's own timeout and its one retry. After it, the page says it didn't finish instead of waiting. */
const GIVE_UP_AFTER = 9 * 60 * 1000;

const canArrange = (source: string) => arrangerReady() && source.length <= ARRANGE_LIMITS.characters;

/** Starts one attempt. A later attempt has a higher `run`, so an answer that comes back late is ignored. */
async function startArranging(ctx: MutationCtx, record: Doc<"serviceImports">) {
  const run = (record.arrangement?.run ?? 0) + 1;
  await ctx.db.patch(record._id, { arrangement: { state: "working", run, startedAt: Date.now(), services: [], extras: [], left: [], questions: [], missed: [] }, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.servicesImports.runArranging, { importId: record._id, run });
  await ctx.scheduler.runAfter(GIVE_UP_AFTER, internal.servicesImports.finishArranging, { importId: record._id, run, problem: "Selestial didn't finish organizing this list. Try again." });
}

/**
 * The drafts this import's rows already became that nobody has touched: still the first revision, never live, with
 * nothing waiting for review and on no booking form. Only these can be replaced by the organized services.
 */
async function untouchedRowDrafts(ctx: QueryCtx, record: Doc<"serviceImports">) {
  const out: { rowId: string; serviceId: Id<"services">; draftId: Id<"serviceDrafts"> }[] = [];
  for (const row of record.rows) {
    if (row.decision !== "drafted" || !row.serviceId) continue;
    const service = await ctx.db.get(row.serviceId);
    if (!service || service.companyId !== record.companyId || service.status !== "draft" || service.latestVersion !== 0) continue;
    const draft = await draftOf(ctx, record.companyId, service._id);
    if (!draft || draft.revision !== 1) continue;
    if ((await openChanges(ctx, record.companyId, service._id)).length) continue;
    if ((await bookingForms(ctx, record.companyId, service.key)).length) continue;
    out.push({ rowId: row.id, serviceId: service._id, draftId: draft._id });
  }
  return out;
}

/** Imports, newest first. */
export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("serviceImports")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(20);
    return rows.map((row) => ({ id: row._id, name: row.name, kind: row.kind, state: row.state, error: row.error ?? null, rows: row.rows.length, pending: row.rows.filter((r) => r.decision === "pending").length, createdAt: row.createdAt }));
  },
});

/** One import: every row with its source, what was read, and what is unclear. */
export const get = companyQuery({
  args: { importId: v.id("serviceImports") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.importId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    return {
      id: row._id,
      name: row.name,
      kind: row.kind,
      state: row.state,
      error: row.error ?? null,
      source: row.source,
      rows: row.rows.map((r) => ({ ...r, flagWords: r.flags.map((f) => FLAG_WORDS[f]) })),
      arrangement: row.arrangement ?? null,
      canArrange: row.state === "review" && canArrange(row.source),
      /** One-row drafts from this file that nobody has edited, which the organized services can replace. */
      replaceable: row.state === "review" && row.arrangement?.state === "ready" ? (await untouchedRowDrafts(ctx, row)).length : 0,
      canEdit: isManager(ctx.role),
    };
  },
});

/** Reads a spreadsheet's text or pasted text. A file that cannot be read is kept as a failed import with the reason, never as half a catalog. */
export const create = managerMutation({
  fullPlan: true,
  args: { kind: v.union(v.literal("csv"), v.literal("text")), name: v.string(), source: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const name = args.name.trim().slice(0, 120) || (args.kind === "csv" ? "Spreadsheet" : "Pasted pricing");
    const fail = async (error: string) => {
      const importId = await ctx.db.insert("serviceImports", { companyId: ctx.companyId, kind: args.kind, name, source: args.source.slice(0, IMPORT_LIMITS.characters), state: "failed", error, rows: [], createdBy: byMember(ctx), createdAt: now, updatedAt: now });
      return { importId, state: "failed" as const, error };
    };
    if (!args.source.trim()) return fail("The file or text was empty.");
    if (args.source.length > IMPORT_LIMITS.characters) return fail(`That is more than ${IMPORT_LIMITS.characters.toLocaleString("en-US")} characters. Split it into smaller imports.`);
    if (/[\u0000-\u0008\u000e-\u001f]/.test(args.source.slice(0, 2000))) return fail("That does not look like a spreadsheet saved as CSV or plain text. Save it as CSV and try again.");
    const read = args.kind === "csv" ? rowsFromCsv(args.source) : rowsFromText(args.source);
    // A list code can't take row by row can still be organized.
    const arranging = canArrange(args.source) && (await allow(ctx, `servicesImports.arrange:${ctx.companyId}`, ARRANGED_PER_DAY, DAY));
    if (read.length === 0 && !arranging) return fail(args.kind === "csv" ? "No service names were found. The first column, or a column named Service, should hold the names." : "No services were found. Put one service per line, with its price.");
    if (read.length > IMPORT_LIMITS.rows && !arranging) return fail(`That has ${read.length} rows; up to ${IMPORT_LIMITS.rows} can be imported at once.`);
    const existing = await ctx.db
      .query("services")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active"))
      .take(200);
    const rows = flagDuplicates(read.length > IMPORT_LIMITS.rows ? [] : read, existing.map((s) => s.name));
    const importId = await ctx.db.insert("serviceImports", { companyId: ctx.companyId, kind: args.kind, name, source: args.source, state: "review", rows, createdBy: byMember(ctx), createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service.import_read", actor: byMember(ctx), subject: { table: "serviceImports", id: importId }, data: { rows: rows.length, flagged: rows.filter((r) => r.flags.length).length } });
    if (arranging) await startArranging(ctx, (await ctx.db.get(importId))!);
    return { importId, state: "review" as const, error: null };
  },
});

/** A person's decision on one row: make it a draft (with edits to what was read), or skip it. */
export const decide = managerMutation({
  fullPlan: true,
  args: {
    importId: v.id("serviceImports"),
    rowId: v.string(),
    decision: v.union(v.literal("draft"), v.literal("skip")),
    category: v.optional(categoryValidator),
    /** What the person corrected before drafting. */
    name: v.optional(v.string()),
    priceCents: v.optional(v.union(v.number(), v.null())),
    method: v.optional(v.union(v.literal("fixed"), v.literal("hourly_per_cleaner"), v.literal("hourly_per_crew"), v.literal("per_area"), v.literal("per_unit"), v.literal("recurring_package"), v.null())),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.importId);
    if (!record || record.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (record.state !== "review") throw userError("This import is closed.");
    const index = record.rows.findIndex((r) => r.id === args.rowId);
    if (index < 0) throw userError("That row is not in this import.");
    const current = record.rows[index];
    if (current.decision !== "pending") throw userError("That row was already decided.");
    let next = { ...current, decision: args.decision === "draft" ? ("drafted" as const) : ("skipped" as const) };
    if (args.decision === "draft") {
      // A row's price is in millicents for a per-area rate and in cents otherwise. Changing the unit without retyping the
      // price keeps the price the person saw (platform review P3-011: "$0.12" became $0.00012 per sq ft).
      let kept = current.priceCents;
      if (args.priceCents === undefined && args.method !== undefined && args.method !== current.method && kept !== null) {
        if (args.method === "per_area" && current.method !== "per_area") kept = kept * 1000;
        else if (current.method === "per_area" && args.method !== "per_area") kept = Math.round(kept / 1000);
      }
      const corrected = { ...current, ...(args.name?.trim() ? { name: args.name.trim().slice(0, 80) } : {}), priceCents: args.priceCents !== undefined ? args.priceCents : kept, ...(args.method !== undefined ? { method: args.method } : {}) };
      // A corrected unit or price clears that flag: the person has now said what it is.
      if (args.method !== undefined && args.method !== null) corrected.flags = corrected.flags.filter((f) => f !== "unclear_unit");
      if (args.priceCents !== undefined && args.priceCents !== null) corrected.flags = corrected.flags.filter((f) => f !== "missing_price");
      const spec = normalizeSpec(specFromRow(corrected, args.category ?? "residential"));
      const { serviceId } = await createDraft(ctx, { category: spec.category, spec, origin: "import", via: "workspace", actor: byMember(ctx) });
      const draft = await draftOf(ctx, ctx.companyId, serviceId);
      if (draft) await ctx.db.patch(draft._id, { evidence: [{ kind: "import", label: `Imported from ${record.name}`, detail: `${current.sourceRef}: ${current.raw}`.slice(0, 600), ref: record._id }] });
      next = { ...corrected, decision: "drafted", serviceId };
    }
    const rows = record.rows.map((r, i) => (i === index ? next : r));
    const done = rows.every((r) => r.decision !== "pending");
    await ctx.db.patch(record._id, { rows, state: done ? "done" : "review", updatedAt: Date.now() });
    return { serviceId: next.serviceId ?? null };
  },
});

export const discard = managerMutation({
  fullPlan: true,
  args: { importId: v.id("serviceImports") },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.importId);
    if (!record || record.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (record.state === "review") await ctx.db.patch(record._id, { state: "discarded", updatedAt: Date.now() });
    return null;
  },
});

// ── Organized by Selestial ──────────────────────────────────────────────────────────────────────────

/** Organizes an import again, or for the first time when it was read before Selestial did this. */
export const arrange = managerMutation({
  fullPlan: true,
  args: { importId: v.id("serviceImports") },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.importId);
    if (!record || record.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (record.state !== "review") throw userError("This import is closed.");
    if (record.arrangement?.state === "working") return null;
    if (record.arrangement?.services.some((s) => s.decision === "drafted")) throw userError("Some of these services are already drafts. Finish this list, or import the file again to start over.");
    if (!arrangerReady()) throw userError("Organizing a price list isn't available right now.");
    if (record.source.length > ARRANGE_LIMITS.characters) throw userError(`Selestial organizes lists up to ${ARRANGE_LIMITS.characters.toLocaleString("en-US")} characters. Split this one into smaller files.`);
    if (!(await allow(ctx, `servicesImports.arrange:${ctx.companyId}`, ARRANGED_PER_DAY, DAY))) throw userError("That's a lot of lists in one day. Try again tomorrow, or review the rows yourself.", "limit");
    await startArranging(ctx, record);
    return null;
  },
});

export const arrangingContext = internalQuery({
  args: { importId: v.id("serviceImports"), run: v.number() },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.importId);
    if (!record || record.state !== "review" || record.arrangement?.state !== "working" || record.arrangement.run !== args.run) return null;
    return { companyId: record.companyId, kind: record.kind, source: record.source };
  },
});

export const runArranging = internalAction({
  args: { importId: v.id("serviceImports"), run: v.number() },
  handler: async (ctx, args) => {
    const work = await ctx.runQuery(internal.servicesImports.arrangingContext, args);
    if (!work) return null;
    const meter = usageMeter(paidAi(ctx, { payer: { companyId: work.companyId }, agent: "services", what: "services.import_arrange", leaseMs: 6 * 60_000 }));
    const outcome = await arrangeWithModel(tagNumbers(work.kind, work.source).text, meter);
    await recordMeter(ctx, meter, { companyId: work.companyId, agent: "services", task: "services.import_arrange" });
    await ctx.runMutation(internal.servicesImports.finishArranging, { ...args, ...(outcome.ok ? { answer: JSON.stringify(outcome.raw) } : { problem: outcome.why }) });
    return null;
  },
});

/** Checks the answer against the file itself and keeps the proposal, or says why there is none. */
export const finishArranging = internalMutation({
  args: { importId: v.id("serviceImports"), run: v.number(), answer: v.optional(v.string()), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.importId);
    const current = record?.arrangement;
    if (!record || record.state !== "review" || current?.state !== "working" || current.run !== args.run) return null;
    const checked = args.answer ? checkArrangement(JSON.parse(args.answer) as RawArrangement, tagNumbers(record.kind, record.source).tags, record.source) : null;
    const ready = checked && checked.services.length > 0;
    await ctx.db.patch(record._id, {
      arrangement: ready ? { ...checked, state: "ready", run: current.run, startedAt: current.startedAt } : { ...current, state: "failed", problem: args.problem ?? "Selestial found no services in this list." },
      updatedAt: Date.now(),
    });
    if (ready) await recordEvent(ctx, { companyId: record.companyId, type: "service.import_organized", actor: { kind: "system" }, subject: { table: "serviceImports", id: record._id }, data: { services: checked.services.length, extras: checked.extras.length, unused: checked.missed.length } });
    return null;
  },
});

/**
 * A person's go-ahead on proposed services: each becomes a draft with its prices, sizes and chosen extras. Nothing is
 * published. With `replace`, the untouched one-row drafts this same file made earlier are removed.
 */
export const acceptArranged = managerMutation({
  fullPlan: true,
  args: {
    importId: v.id("serviceImports"),
    /** The proposal on the person's screen. */
    run: v.number(),
    services: v.array(v.object({ id: v.string(), name: v.string(), category: categoryValidator, hourly: v.optional(v.union(v.literal("hourly_per_cleaner"), v.literal("hourly_per_crew"))) })),
    extras: v.array(v.string()),
    replace: v.boolean(),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.importId);
    if (!record || record.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    const arrangement = record.arrangement;
    if (record.state !== "review" || arrangement?.state !== "ready") throw userError("This import is closed.");
    if (arrangement.run !== args.run) throw userError("This list was organized again after you opened it. Check the new version first.");
    if (!args.services.length) throw userError("Choose at least one service.");
    const made = new Map<string, Id<"services">>();
    for (const pick of args.services) {
      const service = arrangement.services.find((s) => s.id === pick.id);
      if (!service || made.has(pick.id)) throw userError("That service is not in this list.");
      if (service.decision !== "pending") throw userError(`"${service.name}" is already a draft.`);
      const name = pick.name.trim();
      if (!name) throw userError("Give every service a name.");
      if (service.method === "hourly_unclear" && !pick.hourly) throw userError(`Say whether "${name}" is priced per cleaner or for the crew.`);
      const extras = arrangement.extras.filter((extra) => args.extras.includes(extra.id) && extra.serviceIds.includes(service.id));
      const spec = normalizeSpec(specFromArranged(service, extras, { name, category: pick.category, hourly: pick.hourly, file: record.name }));
      const { serviceId } = await createDraft(ctx, { category: spec.category, spec, origin: "import", via: "workspace", actor: byMember(ctx) });
      const draft = await draftOf(ctx, ctx.companyId, serviceId);
      const from = [...new Set([service.price?.ref, ...service.bands.map((band) => band.ref), ...extras.map((extra) => extra.ref)].filter(Boolean))].join("; ");
      if (draft) await ctx.db.patch(draft._id, { evidence: [{ kind: "import", label: `Imported from ${record.name}`, detail: `Organized by Selestial. Prices read from ${from || "no row: the file states none"}.`.slice(0, 600), ref: record._id }] });
      made.set(service.id, serviceId);
    }
    const replaced = args.replace ? await untouchedRowDrafts(ctx, record) : [];
    for (const row of replaced) {
      await ctx.db.delete(row.draftId);
      await ctx.db.delete(row.serviceId);
    }
    const gone = new Set(replaced.map((row) => row.rowId));
    const services = arrangement.services.map((s) => (made.has(s.id) ? { ...s, decision: "drafted" as const, serviceId: made.get(s.id)! } : s));
    const done = services.every((s) => s.decision === "drafted");
    // The rows are the same prices read one by one: once the whole list is drafted, none of them waits any more.
    const rows = record.rows.map((r) => {
      if (gone.has(r.id)) return { ...r, decision: "skipped" as const, serviceId: undefined };
      return done && r.decision === "pending" ? { ...r, decision: "skipped" as const } : r;
    });
    await ctx.db.patch(record._id, { arrangement: { ...arrangement, services }, rows, state: done ? "done" : "review", updatedAt: Date.now() });
    if (replaced.length) await recordEvent(ctx, { companyId: ctx.companyId, type: "service.import_drafts_replaced", actor: byMember(ctx), subject: { table: "serviceImports", id: record._id }, data: { removed: replaced.length } });
    return { made: made.size, removed: replaced.length };
  },
});
