/**
 * AI recommendations, for HQ › Sales › Search (docs/website/07-ai-recommendations.md): what each assistant answered when
 * a person asked it the benchmark's buyer questions by hand.
 *
 *  - Selestial staff only. Reading needs `growth.read`, recording needs `growth.edit`; no company, cleaner or visitor can
 *    reach any of it, and nothing here is on a public page.
 *  - One row per series, round, assistant and question. A write reads that key and writes it in the same transaction, so
 *    a retry or two people importing the same file can't make a second row.
 *  - Nothing is overwritten quietly. A different value for a recorded test is a conflict; it is changed only when a person
 *    names the revision they saw and says why, and every version stays in `aiTestChanges`.
 *  - An imported file is read again on the server when it is committed. Its addresses are never fetched.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { audit } from "./lib/growth/records";
import {
  ASSISTANTS,
  DEFAULT_SERIES,
  OBSERVATION_LIMITS,
  ROUNDS,
  SERIES,
  alternatives,
  benchmarkToday,
  checkObservation,
  citedPages,
  cleanNotes,
  compareRounds,
  dateProblem,
  evidenceIn,
  keyOf,
  measure,
  modeIn,
  notesProblems,
  readObservationsCsv,
  reviewFlags,
  sameObservation,
  seriesById,
  writeObservationsCsv,
  type Observation,
  type ObservationKey,
  type Series,
} from "./lib/searchVisibility/recommendations";
import { assistantValidator, resultValidator, roundValidator, unavailableReasonValidator } from "./lib/searchVisibility/schema";
import { capabilitiesOf } from "./lib/support/catalog";

type Row = Doc<"aiTests">;
/** Every planned test of a series, with room to spare: 5 rounds of 24. */
const MAX_ROWS = 1000;
const MAX_PAGE = 50;

const filters = { series: v.optional(v.string()), round: v.optional(roundValidator), assistant: v.optional(assistantValidator), question: v.optional(v.string()) };
type Filters = { round?: Row["round"]; assistant?: Row["assistant"]; question?: string };

function theSeries(id: string | undefined): Series {
  const series = id === undefined ? DEFAULT_SERIES : seriesById(id);
  if (!series) throw userError("That set of questions doesn't exist.", "not_found");
  return series;
}

function theQuestion(series: Series, id: string) {
  const question = series.questions.find((row) => row.id === id);
  if (!question) throw userError("That question isn't one of the benchmark's.", "invalid");
  return question;
}

/** The completed test a row holds, or null while it is recorded as unavailable. */
const observationOf = (row: Row): Observation | null =>
  row.outcome.kind === "completed" ? { date: row.date, round: row.round, assistant: row.assistant, question: row.question, result: row.outcome.result, directCitation: row.outcome.directCitation, notes: row.notes } : null;

const matches = (row: ObservationKey, by: Filters) => (!by.round || row.round === by.round) && (!by.assistant || row.assistant === by.assistant) && (!by.question || row.question === by.question);

const rowsOf = (ctx: QueryCtx, series: Series) =>
  ctx.db
    .query("aiTests")
    .withIndex("by_key", (q) => q.eq("series", series.id))
    .take(MAX_ROWS);

const rowAt = (ctx: QueryCtx, series: Series, key: ObservationKey) =>
  ctx.db
    .query("aiTests")
    .withIndex("by_key", (q) => q.eq("series", series.id).eq("round", key.round).eq("assistant", key.assistant).eq("question", key.question))
    .unique();

const listed = (row: Row) => ({
  id: row._id,
  date: row.date,
  round: row.round,
  assistant: row.assistant,
  question: row.question,
  result: row.outcome.kind === "completed" ? row.outcome.result : null,
  directCitation: row.outcome.kind === "completed" ? row.outcome.directCitation : null,
  unavailable: row.outcome.kind === "unavailable" ? row.outcome.reason : null,
  notes: row.notes,
  revision: row.revision,
});

/** The benchmark, the numbers for what the filters choose, and what is still missing. */
export const overview = staffQuery({
  capability: "growth.read",
  args: filters,
  handler: async (ctx, args) => {
    const series = theSeries(args.series);
    if (args.question) theQuestion(series, args.question);
    const all = await rowsOf(ctx, series);
    const rows = all.filter((row) => matches(row, args));
    const completed = rows.map(observationOf).filter((row) => row !== null);
    // A round counts as planned once anything in it was recorded: a round nobody has run isn't missing tests.
    const started = ROUNDS.filter((round) => all.some((row) => row.round === round));
    const rounds = started.filter((round) => !args.round || round === args.round);
    const assistants = ASSISTANTS.filter((assistant) => !args.assistant || assistant === args.assistant);
    const questions = series.questions.filter((question) => !args.question || question.id === args.question);
    const byKey = new Map(rows.map((row) => [keyOf(row), row]));
    const missing = rounds.flatMap((round) =>
      assistants.flatMap((assistant) =>
        questions.flatMap((question) => {
          const row = byKey.get(keyOf({ round, assistant, question: question.id }));
          if (row?.outcome.kind === "completed") return [];
          return [{ round, assistant, question: question.id, id: row?._id ?? null, reason: row?.outcome.kind === "unavailable" ? row.outcome.reason : null }];
        }),
      ),
    );
    return {
      series: { id: series.id, label: series.label },
      allSeries: SERIES.map(({ id, label }) => ({ id, label })),
      questions: series.questions.map(({ id, short, text }) => ({ id, short, text })),
      startedRounds: started,
      /** Rows in the whole series, whatever the filters: zero means nothing was ever recorded. */
      recorded: all.length,
      totals: measure(completed, rounds.length * assistants.length * questions.length),
      byAssistant: assistants.map((assistant) => ({ assistant, ...measure(completed.filter((row) => row.assistant === assistant), rounds.length * questions.length) })),
      byRound: rounds.map((round) => ({ round, ...measure(completed.filter((row) => row.round === round), assistants.length * questions.length) })),
      // Rounds are compared whatever round is chosen: a comparison needs two of them.
      comparisons: compareRounds(all.filter((row) => matches(row, { ...args, round: undefined })).map(observationOf).filter((row) => row !== null)),
      alternatives: alternatives(completed).slice(0, 12),
      cited: citedPages(completed).slice(0, 12),
      missing,
      can: { edit: capabilitiesOf(ctx.staff).has("growth.edit") },
    };
  },
});

/** The recorded tests, a page at a time. */
export const list = staffQuery({
  capability: "growth.read",
  args: { ...filters, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const series = theSeries(args.series);
    const page = await ctx.db
      .query("aiTests")
      .withIndex("by_key", (q) => (args.round ? q.eq("series", series.id).eq("round", args.round) : q.eq("series", series.id)))
      .filter((q) => {
        let cond = q.eq(q.field("series"), series.id);
        if (args.assistant) cond = q.and(cond, q.eq(q.field("assistant"), args.assistant));
        if (args.question) cond = q.and(cond, q.eq(q.field("question"), args.question));
        return cond;
      })
      .paginate({ ...args.paginationOpts, numItems: Math.min(Math.max(1, Math.floor(args.paginationOpts.numItems) || 1), MAX_PAGE) });
    return { ...page, page: page.page.map(listed) };
  },
});

type Version = NonNullable<Doc<"aiTestChanges">["after"]>;
const outcomeWords = (version: Version | undefined) =>
  version ? { date: version.date, result: version.outcome.kind === "completed" ? version.outcome.result : null, directCitation: version.outcome.kind === "completed" ? version.outcome.directCitation : null, unavailable: version.outcome.kind === "unavailable" ? version.outcome.reason : null, notes: version.notes } : null;

/** One test: the exact question, the evidence its notes name, what to look at again, and every change made to it. */
export const get = staffQuery({
  capability: "growth.read",
  args: { id: v.id("aiTests") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) return null;
    const series = theSeries(row.series);
    const observation = observationOf(row);
    const changes = await ctx.db
      .query("aiTestChanges")
      .withIndex("by_key", (q) => q.eq("series", row.series).eq("round", row.round).eq("assistant", row.assistant).eq("question", row.question))
      .order("desc")
      .take(50);
    const names = new Map<string, string>();
    for (const id of new Set(changes.map((change) => change.staffId))) names.set(id, (await ctx.db.get(id))?.name ?? "Someone no longer on staff");
    return {
      ...listed(row),
      questionText: series.questions.find((question) => question.id === row.question)?.text ?? row.question,
      evidence: evidenceIn(row.notes),
      mode: modeIn(row.notes),
      flags: observation ? reviewFlags(observation) : [],
      history: changes.map((change) => ({ id: change._id, kind: change.kind, at: change.at, by: names.get(change.staffId)!, reason: change.reason ?? null, file: change.file ?? null, before: outcomeWords(change.before), after: outcomeWords(change.after) })),
      can: { edit: capabilitiesOf(ctx.staff).has("growth.edit") },
    };
  },
});

// ── Recording ────────────────────────────────────────────────────────────────────────────────────

type Change = { date: string; outcome: Row["outcome"]; notes: string };
const sameVersion = (a: Change, b: Change) => a.date === b.date && a.notes === b.notes && JSON.stringify(sorted(a.outcome)) === JSON.stringify(sorted(b.outcome));
const sorted = (outcome: Row["outcome"]) => (outcome.kind === "completed" ? [outcome.kind, outcome.result, outcome.directCitation] : [outcome.kind, outcome.reason]);

type Editing = MutationCtx & { staff: Doc<"staff"> };
type How = { source: "manual" | "import"; file?: string };

/** Writes one test and its history line. The caller has already settled whether it may replace what is there. */
async function write(ctx: Editing, series: Series, key: ObservationKey, change: Change, existing: Row | null, how: How, reason?: string) {
  const at = Date.now();
  const last = existing
    ? existing.revision
    : ((
        await ctx.db
          .query("aiTestChanges")
          .withIndex("by_key", (q) => q.eq("series", series.id).eq("round", key.round).eq("assistant", key.assistant).eq("question", key.question))
          .order("desc")
          .first()
      )?.revision ?? 0);
  const revision = last + 1;
  const stored = { ...change, revision, source: how.source, updatedAt: at, updatedBy: ctx.staff._id };
  if (existing) await ctx.db.patch(existing._id, stored);
  else await ctx.db.insert("aiTests", { series: series.id, round: key.round, assistant: key.assistant, question: key.question, ...stored });
  await ctx.db.insert("aiTestChanges", {
    series: series.id,
    round: key.round,
    assistant: key.assistant,
    question: key.question,
    kind: existing ? "corrected" : "recorded",
    revision,
    ...(existing ? { before: { date: existing.date, outcome: existing.outcome, notes: existing.notes } } : {}),
    after: change,
    ...(reason ? { reason } : {}),
    source: how.source,
    ...(how.file ? { file: how.file } : {}),
    staffId: ctx.staff._id,
    at,
  });
}

function theReason(value: string | undefined): string {
  const reason = (value ?? "").trim();
  if (!reason) throw userError("Say why the recorded answer is being changed.", "invalid");
  if (reason.length > OBSERVATION_LIMITS.reason) throw userError(`Keep the reason under ${OBSERVATION_LIMITS.reason} characters.`, "invalid");
  const problem = notesProblems(reason)[0];
  // The same rules as the notes, in the reason's own words.
  if (problem) throw userError(problem.replace(/^The notes are/, "The reason is").replace(/^The notes (\w+)/, "The reason $1s").replace(/the notes/g, "the reason"), "invalid");
  return reason;
}

const CHANGED = "Someone changed this test since you opened it. Look at it again before correcting it.";

/** Records or corrects one test. The same values again change nothing; different ones need the revision seen and a reason. */
async function record(ctx: Editing, series: Series, key: ObservationKey, change: Change, correcting: { revision?: number; reason?: string }) {
  const existing = await rowAt(ctx, series, key);
  if (existing && sameVersion(existing, change)) return { state: "unchanged" as const };
  if (existing) {
    if (correcting.revision === undefined) throw userError("This test is already recorded with a different answer. Open it to correct it.", "conflict");
    if (correcting.revision !== existing.revision) throw userError(CHANGED, "conflict");
    await write(ctx, series, key, change, existing, { source: "manual" }, theReason(correcting.reason));
    return { state: "corrected" as const };
  }
  if (correcting.revision !== undefined) throw userError(CHANGED, "conflict");
  await write(ctx, series, key, change, null, { source: "manual" });
  return { state: "recorded" as const };
}

const key = { series: v.optional(v.string()), round: roundValidator, assistant: assistantValidator, question: v.string() };
const correction = { revision: v.optional(v.number()), reason: v.optional(v.string()) };

/** One completed answer, typed in by hand. */
export const save = staffMutation({
  capability: "growth.edit",
  args: { ...key, date: v.string(), result: resultValidator, directCitation: v.boolean(), notes: v.string(), ...correction },
  handler: async (ctx, args) => {
    const series = theSeries(args.series);
    const question = theQuestion(series, args.question);
    const read = checkObservation({ date: args.date, round: args.round, assistant: args.assistant, question: question.text, result: args.result, citation: args.directCitation ? "Yes" : "No", notes: args.notes }, series, benchmarkToday(Date.now()));
    if ("problems" in read) throw userError(read.problems.join(" "), "invalid");
    const { value } = read;
    return record(ctx, series, value, { date: value.date, outcome: { kind: "completed", result: value.result, directCitation: value.directCitation }, notes: value.notes }, args);
  },
});

/** A planned test that couldn't be completed: a gap in the coverage with its reason, never an Absent. */
export const markUnavailable = staffMutation({
  capability: "growth.edit",
  args: { ...key, date: v.string(), unavailable: unavailableReasonValidator, notes: v.string(), ...correction },
  handler: async (ctx, args) => {
    const series = theSeries(args.series);
    theQuestion(series, args.question);
    const problems = [dateProblem(args.date, benchmarkToday(Date.now())), ...notesProblems(args.notes)].filter((problem) => problem !== null);
    if (problems.length) throw userError(problems.join(" "), "invalid");
    return record(ctx, series, args, { date: args.date, outcome: { kind: "unavailable", reason: args.unavailable }, notes: cleanNotes(args.notes) }, args);
  },
});

/** Takes a test out of the numbers, for one recorded under the wrong round or question. Its history stays. */
export const remove = staffMutation({
  capability: "growth.edit",
  args: { id: v.id("aiTests"), revision: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) throw userError("That test was already removed.", "not_found");
    if (row.revision !== args.revision) throw userError(CHANGED, "conflict");
    const reason = theReason(args.reason);
    await ctx.db.delete(row._id);
    await ctx.db.insert("aiTestChanges", { series: row.series, round: row.round, assistant: row.assistant, question: row.question, kind: "removed", revision: row.revision + 1, before: { date: row.date, outcome: row.outcome, notes: row.notes }, reason, source: "manual", staffId: ctx.staff._id, at: Date.now() });
    await audit(ctx, ctx.staff._id, "ai_test_removed", `Removed ${row.assistant}, ${row.round}, “${row.question}”: ${reason}`);
    return null;
  },
});

// ── Importing ────────────────────────────────────────────────────────────────────────────────────

/** What a file would do to the record, row by row. Reads only. */
async function plan(ctx: QueryCtx, series: Series, csv: string) {
  const read = readObservationsCsv(csv, series, benchmarkToday(Date.now()));
  const seen = new Set<string>();
  const rows = [];
  for (const row of read.rows) {
    if (!row.ok) {
      rows.push({ row: row.row, state: "invalid" as const, problems: row.problems, shown: row.shown });
      continue;
    }
    const { value } = row;
    if (seen.has(keyOf(value))) {
      rows.push({ row: row.row, state: "repeated" as const, value });
      continue;
    }
    seen.add(keyOf(value));
    const existing = await rowAt(ctx, series, value);
    const held = existing ? observationOf(existing) : null;
    if (!existing) rows.push({ row: row.row, state: "new" as const, value, flags: reviewFlags(value) });
    else if (held && sameObservation(held, value)) rows.push({ row: row.row, state: "unchanged" as const, value });
    else rows.push({ row: row.row, state: "conflict" as const, value, flags: reviewFlags(value), existing });
  }
  return { problems: read.problems, rows };
}

const countStates = (rows: readonly { state: string }[]) => {
  const count = (state: string) => rows.filter((row) => row.state === state).length;
  return { new: count("new"), unchanged: count("unchanged") + count("repeated"), conflict: count("conflict"), invalid: count("invalid") };
};

/** What importing this file would do. Nothing is written, and a file that can't be read is an answer, not an error. */
export const preview = staffQuery({
  capability: "growth.edit",
  args: { series: v.optional(v.string()), csv: v.string() },
  handler: async (ctx, args) => {
    const planned = await plan(ctx, theSeries(args.series), args.csv);
    return {
      problems: planned.problems,
      counts: countStates(planned.rows),
      rows: planned.rows.map((row) => {
        if (row.state === "invalid") return { row: row.row, state: row.state, problems: row.problems, shown: row.shown, value: null, flags: [], existing: null };
        const existing = row.state === "conflict" ? { revision: row.existing.revision, ...outcomeWords({ date: row.existing.date, outcome: row.existing.outcome, notes: row.existing.notes })! } : null;
        return { row: row.row, state: row.state, problems: [], shown: null, value: row.value, flags: row.state === "new" || row.state === "conflict" ? row.flags : [], existing };
      }),
    };
  },
});

/**
 * Imports the file: new tests are recorded, the same ones are left alone, and a conflict is corrected only if it is named
 * in `corrections` with the revision the person saw. Everything else is left out and counted. All or nothing: one
 * out-of-date correction stops the whole import. Importing the same file again writes nothing at all.
 */
export const importCsv = staffMutation({
  capability: "growth.edit",
  args: { series: v.optional(v.string()), csv: v.string(), file: v.string(), corrections: v.array(v.object({ round: roundValidator, assistant: assistantValidator, question: v.string(), revision: v.number() })), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const series = theSeries(args.series);
    const planned = await plan(ctx, series, args.csv);
    if (planned.problems.length) throw userError(planned.problems.join(" "), "invalid");
    const how: How = { source: "import", file: cleanNotes(args.file.replace(/[^\p{L}\p{N} ._()-]/gu, "")).slice(0, 80) || "file.csv" };
    const confirmed = new Map(args.corrections.map((row) => [keyOf(row), row.revision]));
    const reason = confirmed.size ? theReason(args.reason) : undefined;
    let recorded = 0;
    let corrected = 0;
    for (const row of planned.rows) {
      if (row.state !== "new" && row.state !== "conflict") continue;
      const { value } = row;
      const change: Change = { date: value.date, outcome: { kind: "completed", result: value.result, directCitation: value.directCitation }, notes: value.notes };
      if (row.state === "new") {
        if (confirmed.has(keyOf(value))) throw userError(CHANGED, "conflict");
        await write(ctx, series, value, change, null, how);
        recorded += 1;
        continue;
      }
      const revision = confirmed.get(keyOf(value));
      if (revision === undefined) continue;
      if (revision !== row.existing.revision) throw userError(CHANGED, "conflict");
      await write(ctx, series, value, change, row.existing, how, reason);
      corrected += 1;
    }
    const counts = countStates(planned.rows);
    if (recorded || corrected) await audit(ctx, ctx.staff._id, "ai_tests_imported", `Imported ${how.file}: ${recorded} recorded, ${corrected} corrected, ${counts.conflict - corrected} conflicting and ${counts.invalid} unreadable left out`);
    return { recorded, corrected, unchanged: counts.unchanged, conflicts: counts.conflict - corrected, invalid: counts.invalid };
  },
});

/** The shared CSV of the completed tests the filters choose, written so a spreadsheet can't run any of it. */
export const exportCsv = staffQuery({
  capability: "growth.read",
  args: filters,
  handler: async (ctx, args) => {
    const series = theSeries(args.series);
    const rows = (await rowsOf(ctx, series)).filter((row) => matches(row, args)).map(observationOf).filter((row) => row !== null);
    return { csv: writeObservationsCsv(rows, series), count: rows.length };
  },
});

