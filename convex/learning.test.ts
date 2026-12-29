/**
 * @vitest-environment edge-runtime
 *
 * Learning from operations through the real functions (docs/learning/00-architecture.md), with fictional companies:
 * history imported for measurement only, never touching a live record or queue; identity per company; corrections,
 * rollback, partial retry and withdrawal; and Sales decisions captured, replayed with no side effects and corrected
 * through Company Knowledge review.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, refusal, start, type T } from "../tests/harness";
import { agentSetup, agentTestEnv, flush, PROSPECT } from "../tests/salesHarness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { AREA } from "../tests/harness";
import { mockOutbox } from "./lib/messaging/provider";

const LIVE_TABLES = ["messages", "sendIntents", "salesFollowUps", "salesOpportunities", "salesQuotes", "salesRuns", "approvals", "jobs", "assignments", "bookings", "tasks", "payments", "invoices", "customers", "aiExecutions", "outcomeRecords", "importedHistory", "timeEntries"] as const;

async function liveCounts(t: T): Promise<Record<string, number>> {
  return t.run(async (ctx) => {
    const out: Record<string, number> = {};
    for (const table of LIVE_TABLES) out[table] = (await ctx.db.query(table).collect()).length;
    return out;
  });
}

const QUOTE_HEADER = ["Quote ID", "Opportunity ID", "Date Sent", "Quote Total", "Version", "Valid Until", "Customer Email"];
const QUOTE_MAPPING = { externalId: 0, opportunityId: 1, eventAt: 2, amount: 3, version: 4, expiresAt: 5 };

function quoteRows(count: number, amount = "$320.00"): string[][] {
  return Array.from({ length: count }, (_, i) => [`Q-${1000 + i}`, `OPP-${i}`, "2026-03-02 10:15", amount, "1", "2026-03-16", `person${i}@example.com`]);
}

type As = Awaited<ReturnType<typeof company>>["as"];

async function importFile(t: T, as: As, companyId: Id<"companies">, rows: string[][], options: { run?: boolean } = {}) {
  const { importId } = await as.mutation(api.learning.stageImport, { companyId, source: "highlevel", entity: "quote", fileName: "quotes.csv", header: QUOTE_HEADER, mapping: QUOTE_MAPPING, dateOrder: "mdy", authority: "Our own HighLevel export, made by the Owner for measuring follow-ups." });
  for (let start = 0; start < rows.length; start += 500) await as.mutation(api.learning.addRows, { companyId, importId, start, rows: rows.slice(start, start + 500) });
  await as.mutation(api.learning.commitImport, { companyId, importId });
  if (options.run !== false) await t.finishAllScheduledFunctions(vi.runAllTimers);
  return importId;
}

const records = (t: T, companyId: Id<"companies">) => t.run(async (ctx) => (await ctx.db.query("historyRecords").collect()).filter((row) => row.companyId === companyId));
const importRow = (t: T, importId: Id<"historyImports">) => t.run((ctx) => ctx.db.get(importId));

describe("history-only import", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("previews, then imports history without creating, queueing or counting anything live", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-bright", "Brightway Home Cleaning");
    const before = await liveCounts(t);
    const eventsBefore = await t.run(async (ctx) => (await ctx.db.query("events").collect()).length);

    const rows = [...quoteRows(3), quoteRows(1)[0]!, ["", "OPP-9", "2026-03-02", "$100", "1", "", ""], ["Q-2000", "OPP-8", "03/04/2026", "about 300", "1", "", ""]];
    const { importId } = await as.mutation(api.learning.stageImport, { companyId, source: "highlevel", entity: "quote", fileName: "quotes.csv", header: QUOTE_HEADER, mapping: QUOTE_MAPPING, dateOrder: "mdy", authority: "Our own HighLevel export, made by the Owner for measuring follow-ups." });
    await as.mutation(api.learning.addRows, { companyId, importId, start: 0, rows });
    // Columns nobody mapped (the email) are never stored.
    const staged = await t.run(async (ctx) => (await ctx.db.query("historyRows").collect()).map((row) => row.cells[6]));
    expect(staged.every((cell) => cell === "")).toBe(true);

    const { preview } = await as.query(api.learning.previewImport, { companyId, importId });
    expect(preview).toMatchObject({ rows: 6, ready: 3, missingIds: 1, duplicates: { inFile: 1, alreadyImported: 0 } });
    expect(preview.invalid.count).toBe(1);
    expect(preview.dateSpan).toEqual({ from: "2026-03-02", to: "2026-03-02" });

    await as.mutation(api.learning.commitImport, { companyId, importId });
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.map((job) => job.name)).toEqual(["learning:runBatch"]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const row = (await importRow(t, importId as Id<"historyImports">))!;
    expect(row).toMatchObject({ status: "committed", written: 3, skipped: 3 });
    const kept = await records(t, companyId);
    expect(kept.map((r) => r.key).sort()).toEqual(["highlevel:quote:Q-1000#v1", "highlevel:quote:Q-1001#v1", "highlevel:quote:Q-1002#v1"]);
    expect(kept[0]).toMatchObject({ money: { minor: 32000, currency: "USD" }, precision: "minute", localDate: "2026-03-02" });
    expect(kept[0]!.ingestedAt).not.toBe(kept[0]!.eventAt);

    // Nothing live moved: no message, reminder, approval, run, visit, assignment, payment, AI charge or outcome.
    expect(await liveCounts(t)).toEqual(before);
    const scheduledAfter = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(new Set(scheduledAfter.map((job) => job.name))).toEqual(new Set(["learning:runBatch"]));
    const events = await t.run(async (ctx) => (await ctx.db.query("events").collect()).slice(eventsBefore).map((e) => e.type));
    expect(events.every((type) => type.startsWith("learning."))).toBe(true);

    // The company's report counts history apart from everything current.
    const report = await as.query(api.learning.report, { companyId });
    expect(report.history.quotes).toBe(3);
    expect(report.dataUse.fitting.allowed).toBe(false);
  });

  it("keeps the same external ids apart for two companies, and never shows one company's import to another", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Brightway Home Cleaning");
    const b = await company(t, "owner-b", "Juniper & Pine Cleaners");
    const first = await importFile(t, a.as, a.companyId, quoteRows(2));
    const { importId } = await b.as.mutation(api.learning.stageImport, { companyId: b.companyId, source: "highlevel", entity: "quote", fileName: "quotes.csv", header: QUOTE_HEADER, mapping: QUOTE_MAPPING, dateOrder: "mdy", authority: "Our own HighLevel export, made by the Owner." });
    await b.as.mutation(api.learning.addRows, { companyId: b.companyId, importId, start: 0, rows: quoteRows(2, "$150") });
    const { preview } = await b.as.query(api.learning.previewImport, { companyId: b.companyId, importId });
    expect(preview.duplicates.alreadyImported).toBe(0);
    await b.as.mutation(api.learning.commitImport, { companyId: b.companyId, importId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await records(t, a.companyId)).map((r) => r.money?.minor)).toEqual([32000, 32000]);
    expect((await records(t, b.companyId)).map((r) => r.money?.minor)).toEqual([15000, 15000]);
    expect(await refusal(b.as.query(api.learning.previewImport, { companyId: b.companyId, importId: first }))).toMatch(/not found/i);
    expect(await refusal(b.as.mutation(api.learning.rollbackImport, { companyId: b.companyId, importId: first }))).toMatch(/not found/i);
  });

  it("resumes an interrupted run from its cursor, corrects records from a later file, and rolls back in order", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-c", "Brightway Home Cleaning");
    const rows = quoteRows(450);
    const first = await importFile(t, as, companyId, rows, { run: false });
    // One batch runs, then the next one is lost (a deploy, a crash).
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    expect((await importRow(t, first as Id<"historyImports">))!).toMatchObject({ status: "committing", cursor: 200, written: 200 });
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    });
    await as.mutation(api.learning.resumeImport, { companyId, importId: first });
    expect(await refusal(as.mutation(api.learning.resumeImport, { companyId, importId: first }))).toMatch(/already waiting/);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await importRow(t, first as Id<"historyImports">))!).toMatchObject({ status: "committed", written: 450, corrected: 0 });
    expect(await records(t, companyId)).toHaveLength(450);

    // A corrected export: one amount changed, one row the same.
    const second = await importFile(t, as, companyId, [[...rows[0]!.slice(0, 3), "$340.00", ...rows[0]!.slice(4)], rows[1]!]);
    expect((await importRow(t, second as Id<"historyImports">))!).toMatchObject({ status: "committed", written: 0, corrected: 1, unchanged: 1 });
    const fixed = (await records(t, companyId)).find((r) => r.externalId === "Q-1000")!;
    expect(fixed).toMatchObject({ revision: 2, money: { minor: 34000 } });

    expect(await refusal(as.mutation(api.learning.rollbackImport, { companyId, importId: first }))).toMatch(/Roll that file back first/);
    await as.mutation(api.learning.rollbackImport, { companyId, importId: second });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await records(t, companyId)).find((r) => r.externalId === "Q-1000")).toMatchObject({ revision: 1, money: { minor: 32000 } });
    await as.mutation(api.learning.rollbackImport, { companyId, importId: first });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await records(t, companyId)).toHaveLength(0);
    expect((await importRow(t, first as Id<"historyImports">))!.status).toBe("rolled_back");
  });

  it("withdraws a file: stops it, removes its rows and records, and records each step", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-d", "Brightway Home Cleaning");
    const importId = await importFile(t, as, companyId, quoteRows(5));
    await as.mutation(api.learning.withdrawImport, { companyId, importId, reason: "The export included a client who asked to be removed." });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await records(t, companyId)).toHaveLength(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("historyRows").collect()).length)).toBe(0);
    const row = (await importRow(t, importId as Id<"historyImports">))!;
    expect(row.status).toBe("withdrawn");
    expect(row.withdrawal!.steps.every((s) => s.done)).toBe(true);
    expect(JSON.stringify(row.withdrawal!.steps)).toMatch(/fitting on company records is not allowed/);
  });

  it("removes a file once the day it is kept until has passed, whatever state it was left in", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-kept", "Brightway Home Cleaning");
    const other = await company(t, "owner-kept-2", "Harbor Maids");
    const DAY = 86_400_000;
    const imported = (await importFile(t, as, companyId, quoteRows(5))) as Id<"historyImports">;
    const { importId: staged } = await as.mutation(api.learning.stageImport, { companyId, source: "highlevel", entity: "quote", fileName: "later.csv", header: QUOTE_HEADER, mapping: QUOTE_MAPPING, dateOrder: "mdy", authority: "Our own HighLevel export, never imported.", retainMonths: 1 });
    await as.mutation(api.learning.addRows, { companyId, importId: staged, start: 0, rows: quoteRows(3) });
    const theirs = (await importFile(t, other.as, other.companyId, quoteRows(4))) as Id<"historyImports">;
    // Nothing is due: nothing is touched.
    expect(await t.mutation(internal.learning.expireImports, {})).toBe(0);
    // A month on, only the file kept for a month goes.
    vi.setSystemTime(Date.now() + 31 * DAY);
    expect(await t.mutation(internal.learning.expireImports, {})).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await importRow(t, staged as Id<"historyImports">))!.status).toBe("withdrawn");
    expect(await records(t, companyId)).toHaveLength(5);
    // Just this company's file reaches its day; the other company's is kept.
    await t.run((ctx) => ctx.db.patch(imported, { retainUntil: Date.now() }));
    expect(await t.mutation(internal.learning.expireImports, {})).toBe(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const row = (await importRow(t, imported))!;
    expect(row.withdrawal).toMatchObject({ reason: "The time it was to be kept ended." });
    expect(row.withdrawal!.by).toBeUndefined();
    expect(row.withdrawal!.steps.every((step) => step.done)).toBe(true);
    expect(await records(t, companyId)).toHaveLength(0);
    expect(await t.run(async (ctx) => (await ctx.db.query("historyRows").collect()).filter((cells) => cells.companyId === companyId).length)).toBe(0);
    expect(await records(t, other.companyId)).toHaveLength(4);
    expect((await importRow(t, theirs))!.status).toBe("committed");
    // Once removed it isn't looked at again.
    expect(await t.mutation(internal.learning.expireImports, {})).toBe(0);
  });

  it("lets only the Owner bring in history, and only managers read it", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-e", "Brightway Home Cleaning");
    const manager = await addMember(t, as, companyId, "manager-e", "manager");
    const office = await addMember(t, as, companyId, "office-e", "office");
    const args = { companyId, source: "highlevel", entity: "quote" as const, fileName: "q.csv", header: QUOTE_HEADER, mapping: QUOTE_MAPPING, dateOrder: "mdy" as const, authority: "Our own HighLevel export." };
    expect(await refusal(manager.mutation(api.learning.stageImport, args))).toBeTruthy();
    expect(await refusal(as.mutation(api.learning.stageImport, { ...args, authority: "ok" }))).toMatch(/on what basis/);
    const { importId } = await as.mutation(api.learning.stageImport, args);
    await manager.query(api.learning.previewImport, { companyId, importId });
    expect(await refusal(office.query(api.learning.previewImport, { companyId, importId }))).toBeTruthy();
    expect(await refusal(office.query(api.learning.report, { companyId }))).toBeTruthy();
  });
});

describe("Sales decisions: capture, replay with no side effects, correct through review", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = agentTestEnv();
  });
  afterEach(() => undo());

  it("captures a real quote reminder, replays it without sending anything, and routes a correction to Needs review", async () => {
    const s = await agentSetup({ autonomous: true });
    await s.text(PROSPECT.phone, `House cleaning please, 3 bed 2 bath, ${AREA}`, "evt-learn-1");
    await flush(s.t);
    const [followUp] = (await s.followUps()).filter((row) => row.status === "scheduled" && row.purpose === "quote");
    expect(followUp).toBeDefined();
    vi.setSystemTime(followUp!.dueAt + 60_000);
    await s.t.mutation((await import("./_generated/api")).internal.salesFollowUps.due, { followUpId: followUp!._id });
    await flush(s.t);

    const { captured } = await s.as.mutation(api.learning.captureRecent, { companyId: s.companyId });
    expect(captured).toBeGreaterThanOrEqual(1);
    const list = await s.as.query(api.learning.cases, { companyId: s.companyId });
    const item = list.find((row) => row.label.includes("reminder"))!;
    expect(item.action).toBe("send_reminder");
    expect(item.flags).toEqual(expect.arrayContaining(["reach_read_now", "permission_read_now", "knowledge_read_now"]));

    const detail = await s.as.query(api.learning.caseDetail, { companyId: s.companyId, caseId: item.id });
    expect(detail.inputs.quote).toMatchObject({ status: "sent" });
    expect(JSON.stringify(detail)).not.toContain(PROSPECT.phone);
    expect(JSON.stringify(detail)).not.toContain(PROSPECT.email);
    expect(detail.evaluation?.category).toBe("still_open");

    const sentBefore = mockOutbox.length;
    const live = await liveCounts(s.t);
    const { results } = await s.as.mutation(api.learning.replay, { companyId: s.companyId, caseId: item.id });
    await flush(s.t);
    expect(results.map((r) => r.policy)).toEqual(["baseline", "candidate"]);
    expect(results[0]!.action).toBe("send_reminder");
    expect(mockOutbox.length).toBe(sentBefore);
    expect(await liveCounts(s.t)).toEqual(live);

    const { entryId } = await s.as.mutation(api.learning.correct, { companyId: s.companyId, caseId: item.id, scope: "this_customer", expectedAction: "answer_question", change: "For this client, mention that the inside of the fridge is an optional extra we can add." });
    const entry = await s.t.run((ctx) => ctx.db.get(entryId));
    expect(entry).toMatchObject({ status: "in_review", kind: "exception", origin: "correction" });
    expect(entry!.appliesTo.customerIds).toHaveLength(1);
    // Correcting changed no live record and sent nothing.
    expect(mockOutbox.length).toBe(sentBefore);
    const after = await s.as.query(api.learning.caseDetail, { companyId: s.companyId, caseId: item.id });
    expect(after.corrections).toMatchObject([{ scope: "this_customer", entryStatus: "in_review" }]);

    // Another company's manager cannot open it.
    const other = await company(s.t, "owner-other", "Juniper & Pine Cleaners");
    expect(await refusal(other.as.query(api.learning.caseDetail, { companyId: other.companyId, caseId: item.id }))).toMatch(/not found/i);
    expect(await refusal(other.as.mutation(api.learning.replay, { companyId: other.companyId, caseId: item.id }))).toMatch(/not found/i);
  }, 60_000);
});
