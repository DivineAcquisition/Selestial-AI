/**
 * @vitest-environment edge-runtime
 *
 * HQ › Sales › Search › AI recommendations on the real backend (convex-test): who may read and record, one row per test
 * whatever is retried or sent at once, corrections that name what they replace, the history, and the file in and out.
 * Every row here is made up for the test. None is an observation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, person, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import { ASSISTANTS, CSV_COLUMNS, DEFAULT_SERIES } from "./lib/searchVisibility/recommendations";

const NOW = Date.UTC(2026, 11, 30, 18);
const QUESTIONS = DEFAULT_SERIES.questions;
const Q1 = QUESTIONS[0].id;
const cell = (text: string) => `"${text.replace(/"/g, '""')}"`;
type Line = { date?: string; round?: string; assistant?: string; question?: string; result?: string; citation?: string; notes?: string };
const line = (over: Line = {}) => [over.date ?? "2026-12-30", over.round ?? "Baseline", over.assistant ?? "ChatGPT", cell(over.question ?? QUESTIONS[0].text), over.result ?? "Absent", over.citation ?? "No", cell(over.notes ?? "")].join(",");
const file = (...lines: string[]) => [CSV_COLUMNS.join(","), ...lines].join("\n");
const round24 = (over: Line = {}) => file(...ASSISTANTS.flatMap((assistant) => QUESTIONS.map((question) => line({ assistant, question: question.text, ...over }))));
const ALL = { numItems: 50, cursor: null };

async function staffMember(t: T, name: string, role: "admin" | "growth" | "support" | "reviewer") {
  const subject = `ai-${name}`;
  await t.run((ctx) => ctx.db.insert("staff", { userId: subject, email: `${name}@selestial.test`, name, role, status: "active", addedAt: Date.now(), addedBy: "console", capabilities: [] }));
  return t.withIdentity(person(subject, { email: `${name}@selestial.test`, name }));
}

const counts = (t: T) =>
  t.run(async (ctx) => ({
    tests: (await ctx.db.query("aiTests").collect()).length,
    changes: (await ctx.db.query("aiTestChanges").collect()).length,
    audit: (await ctx.db.query("growthAudit").collect()).length,
  }));

describe("AI recommendations", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("says nothing was measured before anything is recorded", async () => {
    const rep = await staffMember(start(), "rep", "growth");
    const seen = await rep.query(api.aiRecommendations.overview, {});
    expect(seen).toMatchObject({ recorded: 0, startedRounds: [], comparisons: [], alternatives: [], cited: [], missing: [], can: { edit: true } });
    expect(seen.totals.coverage).toEqual({ count: 0, of: 0, percent: null });
    expect(seen.totals.mentioned.percent).toBeNull();
    expect((await rep.query(api.aiRecommendations.list, { paginationOpts: ALL })).page).toEqual([]);
  });

  it("is for Growth staff only: not a company's owner, a visitor, or staff without Growth", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    await rep.mutation(api.aiRecommendations.importCsv, { csv: file(line()), file: "a.csv", corrections: [] });
    const [row] = (await rep.query(api.aiRecommendations.list, { paginationOpts: ALL })).page;
    const { as: owner } = await company(t, "owner-ai", "Juniper Cleaning");
    const support = await staffMember(t, "support", "support");
    const reviewer = await staffMember(t, "reviewer", "reviewer");
    const before = await counts(t);
    for (const [who, as] of Object.entries({ owner, support, reviewer, visitor: t })) {
      const calls: (() => Promise<unknown>)[] = [
        () => as.query(api.aiRecommendations.overview, {}),
        () => as.query(api.aiRecommendations.list, { paginationOpts: ALL }),
        () => as.query(api.aiRecommendations.get, { id: row.id }),
        () => as.query(api.aiRecommendations.exportCsv, {}),
        () => as.query(api.aiRecommendations.preview, { csv: file(line()) }),
        () => as.mutation(api.aiRecommendations.importCsv, { csv: file(line({ assistant: "Claude" })), file: "b.csv", corrections: [] }),
        () => as.mutation(api.aiRecommendations.save, { round: "Baseline", assistant: "Claude", question: Q1, date: "2026-12-30", result: "Absent", directCitation: false, notes: "" }),
        () => as.mutation(api.aiRecommendations.markUnavailable, { round: "Baseline", assistant: "Claude", question: Q1, date: "2026-12-30", unavailable: "refused", notes: "" }),
        () => as.mutation(api.aiRecommendations.remove, { id: row.id, revision: 1, reason: "x" }),
      ];
      for (const [index, call] of calls.entries()) expect(await refusal(call()), `${who} ${index}`).toBeTruthy();
    }
    expect(await counts(t)).toEqual(before);
  });

  it("lets someone who may only read see everything and change nothing", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    await rep.mutation(api.aiRecommendations.importCsv, { csv: file(line()), file: "a.csv", corrections: [] });
    const { ROLE_CAPABILITIES } = await import("./lib/support/catalog");
    const growth = ROLE_CAPABILITIES.growth as unknown as string[];
    const kept = [...growth];
    growth.splice(0, growth.length, "growth.read");
    try {
      const seen = await rep.query(api.aiRecommendations.overview, {});
      expect(seen.can.edit).toBe(false);
      expect((await rep.query(api.aiRecommendations.exportCsv, {})).count).toBe(1);
      expect(await refusal(rep.query(api.aiRecommendations.preview, { csv: file(line()) }))).toBeTruthy();
      expect(await refusal(rep.mutation(api.aiRecommendations.importCsv, { csv: file(line({ assistant: "Claude" })), file: "b.csv", corrections: [] }))).toBeTruthy();
    } finally {
      growth.splice(0, growth.length, ...kept);
    }
  });

  it("imports a round of 24 once: the same file again, even twice at once, writes nothing at all", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    const csv = round24({ notes: 'Named "Jobber", then\nZenMaid.' });
    expect(await rep.query(api.aiRecommendations.preview, { csv })).toMatchObject({ problems: [], counts: { new: 24, unchanged: 0, conflict: 0, invalid: 0 } });
    // Looking writes nothing.
    expect(await counts(t)).toEqual({ tests: 0, changes: 0, audit: 0 });

    const [first, second] = await Promise.all([1, 2].map(() => rep.mutation(api.aiRecommendations.importCsv, { csv, file: "round.csv", corrections: [] })));
    expect([first.recorded, second.recorded].sort((a, b) => a - b)).toEqual([0, 24]);
    const after = { tests: 24, changes: 24, audit: 1 };
    expect(await counts(t)).toEqual(after);

    expect(await rep.mutation(api.aiRecommendations.importCsv, { csv: `\ufeff${csv.replace(/\n(?=2026)/g, "\r\n")}`, file: "again.csv", corrections: [] })).toEqual({ recorded: 0, corrected: 0, unchanged: 24, conflicts: 0, invalid: 0 });
    expect(await counts(t)).toEqual(after);

    const seen = await rep.query(api.aiRecommendations.overview, {});
    expect(seen.totals.coverage).toEqual({ count: 24, of: 24, percent: 100 });
    expect(seen.alternatives.slice(0, 2)).toEqual([{ name: "Jobber", answers: 24 }, { name: "ZenMaid", answers: 24 }]);
  });

  it("counts a partial round out of 24, by assistant and question, and never fills a gap with Absent", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    const results = ["Absent", "Mention only", "Recommended", "First choice"];
    const csv = file(...results.map((result, index) => line({ question: QUESTIONS[index].text, result, citation: index < 2 ? "Yes" : "No" })));
    await rep.mutation(api.aiRecommendations.importCsv, { csv, file: "four.csv", corrections: [] });
    const rates = { mentioned: { count: 3, of: 4, percent: 75 }, recommended: { count: 2, of: 4, percent: 50 }, firstChoice: { count: 1, of: 4, percent: 25 }, cited: { count: 2, of: 4, percent: 50 } };

    const everything = await rep.query(api.aiRecommendations.overview, {});
    expect(everything.totals).toEqual({ coverage: { count: 4, of: 24, percent: 17 }, ...rates });
    expect(everything.missing).toHaveLength(20);
    expect(everything.byAssistant.find((row) => row.assistant === "Claude")).toMatchObject({ coverage: { count: 0, of: 6 }, mentioned: { of: 0, percent: null } });

    // A fifth test that couldn't be run only leaves a gap.
    await rep.mutation(api.aiRecommendations.markUnavailable, { round: "Baseline", assistant: "ChatGPT", question: QUESTIONS[4].id, date: "2026-12-30", unavailable: "sign_in_wall", notes: "" });
    const chatgpt = await rep.query(api.aiRecommendations.overview, { assistant: "ChatGPT" });
    expect(chatgpt.totals).toEqual({ coverage: { count: 4, of: 6, percent: 67 }, ...rates });
    expect(chatgpt.missing.map((row) => row.reason)).toEqual(["sign_in_wall", null]);
    expect((await rep.query(api.aiRecommendations.overview, { assistant: "ChatGPT", question: QUESTIONS[4].id })).totals).toMatchObject({ coverage: { count: 0, of: 1, percent: 0 }, mentioned: { of: 0, percent: null } });
    expect((await rep.query(api.aiRecommendations.overview, { round: "Week 3" })).totals.coverage).toEqual({ count: 0, of: 0, percent: null });
    // The file carries completed answers only.
    expect(await rep.query(api.aiRecommendations.exportCsv, {})).toMatchObject({ count: 4 });
  });

  it("never overwrites a different answer quietly: a correction names the revision it saw and says why", async () => {
    const t = start();
    const rep = await staffMember(t, "rex", "growth");
    await rep.mutation(api.aiRecommendations.importCsv, { csv: file(line({ notes: "First read." })), file: "a.csv", corrections: [] });
    const changed = file(line({ result: "Recommended", notes: "Read again." }), line({ assistant: "Claude" }));

    const preview = await rep.query(api.aiRecommendations.preview, { csv: changed });
    expect(preview.counts).toEqual({ new: 1, unchanged: 0, conflict: 1, invalid: 0 });
    expect(preview.rows[0]).toMatchObject({ state: "conflict", existing: { revision: 1, result: "Absent", notes: "First read." } });

    // Not confirmed: the new row goes in, the conflict stays as it was and is counted.
    expect(await rep.mutation(api.aiRecommendations.importCsv, { csv: changed, file: "b.csv", corrections: [] })).toEqual({ recorded: 1, corrected: 0, unchanged: 0, conflicts: 1, invalid: 0 });
    const target = { round: "Baseline", assistant: "ChatGPT", question: Q1 } as const;
    const send = (revision: number, reason?: string) => rep.mutation(api.aiRecommendations.importCsv, { csv: changed, file: "b.csv", corrections: [{ ...target, revision }], reason });
    expect(await refusal(send(1))).toMatch(/Say why/);
    expect(await refusal(send(1, "=cmd()"))).toMatch(/^The reason starts with/);
    expect(await refusal(send(7, "Misread"))).toMatch(/changed this test since/);
    expect(await send(1, "Misread the answer")).toMatchObject({ corrected: 1, conflicts: 0 });
    // The same click again: it is already what the file says.
    expect(await send(1, "Misread the answer")).toMatchObject({ corrected: 0, unchanged: 2 });

    const [row] = (await rep.query(api.aiRecommendations.list, { assistant: "ChatGPT", paginationOpts: ALL })).page;
    expect(row).toMatchObject({ result: "Recommended", revision: 2 });
    const detail = await rep.query(api.aiRecommendations.get, { id: row.id });
    expect(detail!.questionText).toBe(QUESTIONS[0].text);
    expect(detail!.history.map(({ kind, by, reason, file: name, before, after }) => ({ kind, by, reason, name, before: before?.result, after: after?.result }))).toEqual([
      { kind: "corrected", by: "rex", reason: "Misread the answer", name: "b.csv", before: "Absent", after: "Recommended" },
      { kind: "recorded", by: "rex", reason: null, name: "a.csv", before: undefined, after: "Absent" },
    ]);
  });

  it("lets only one of two corrections made at once through", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    const base = { round: "Baseline", assistant: "Gemini", question: Q1, date: "2026-12-30", directCitation: false, notes: "" } as const;
    expect(await rep.mutation(api.aiRecommendations.save, { ...base, result: "Absent" })).toEqual({ state: "recorded" });
    expect(await rep.mutation(api.aiRecommendations.save, { ...base, result: "Absent" })).toEqual({ state: "unchanged" });
    expect(await refusal(rep.mutation(api.aiRecommendations.save, { ...base, result: "Mention only" }))).toMatch(/already recorded/);
    const both = await Promise.allSettled(["Mention only", "Recommended"].map((result) => rep.mutation(api.aiRecommendations.save, { ...base, result: result as "Recommended", revision: 1, reason: "Looked again" })));
    expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await counts(t)).toMatchObject({ tests: 1, changes: 2 });
  });

  it("stops the whole import when one correction is out of date, and leaves unreadable rows out", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    await rep.mutation(api.aiRecommendations.importCsv, { csv: file(line()), file: "a.csv", corrections: [] });
    const csv = file(line({ assistant: "Claude" }), line({ result: "Recommended" }));
    const before = await counts(t);
    expect(await refusal(rep.mutation(api.aiRecommendations.importCsv, { csv, file: "b.csv", corrections: [{ round: "Baseline", assistant: "ChatGPT", question: Q1, revision: 9 }], reason: "x" }))).toMatch(/changed this test since/);
    expect(await counts(t)).toEqual(before);

    const unsafe = file(line({ assistant: "Claude", notes: '=HYPERLINK("https://x.example.com")' }), line({ assistant: "Gemini", notes: "<script>alert(1)</script> [x](javascript:alert(1))" }), line({ assistant: "Perplexity", notes: "https://www.perplexity.ai/search/private" }));
    const preview = await rep.query(api.aiRecommendations.preview, { csv: unsafe });
    expect(preview.counts).toEqual({ new: 1, unchanged: 0, conflict: 0, invalid: 2 });
    expect(await rep.mutation(api.aiRecommendations.importCsv, { csv: unsafe, file: "../<b>.csv", corrections: [] })).toMatchObject({ recorded: 1, invalid: 2 });
    const [gemini] = (await rep.query(api.aiRecommendations.list, { assistant: "Gemini", paginationOpts: ALL })).page;
    // Kept word for word as text; it is the screen that never treats it as markup.
    expect(gemini.notes).toBe("<script>alert(1)</script> [x](javascript:alert(1))");
    const detail = await rep.query(api.aiRecommendations.get, { id: gemini.id });
    expect(detail!.evidence).toEqual([]);
    expect(detail!.history[0].file).toBe("..b.csv");
    expect(await rep.query(api.aiRecommendations.preview, { csv: "not,a,tracker" })).toMatchObject({ problems: [expect.stringMatching(/first line/)], rows: [] });
    expect(await refusal(rep.mutation(api.aiRecommendations.importCsv, { csv: "not,a,tracker", file: "x", corrections: [] }))).toMatch(/first line/);
  });

  it("checks what is typed in by hand as strictly as a file", async () => {
    const rep = await staffMember(start(), "rep", "growth");
    const base = { round: "Baseline", assistant: "Claude", question: Q1, date: "2026-12-30", result: "Absent", directCitation: false, notes: "" } as const;
    const save = (over: object) => refusal(rep.mutation(api.aiRecommendations.save, { ...base, ...over }));
    expect(await save({ question: "made-up" })).toMatch(/isn't one of the benchmark's/);
    expect(await save({ date: "2027-01-01" })).toMatch(/future/);
    expect(await save({ notes: "https://claude.ai/chat/1" })).toMatch(/conversation/);
    expect(await save({ round: "Week 9" })).toBeTruthy();
    expect(await save({ series: "another" })).toMatch(/doesn't exist/);
    expect(await refusal(rep.mutation(api.aiRecommendations.markUnavailable, { round: "Baseline", assistant: "Claude", question: Q1, date: "tomorrow", unavailable: "refused", notes: "" }))).toMatch(/real day/);
    expect(await refusal(rep.query(api.aiRecommendations.overview, { series: "another" }))).toMatch(/doesn't exist/);
  });

  it("keeps the history of a removed test, and of the answer recorded after it", async () => {
    const t = start();
    const rep = await staffMember(t, "rep", "growth");
    const csv = file(line());
    await rep.mutation(api.aiRecommendations.importCsv, { csv, file: "a.csv", corrections: [] });
    const [row] = (await rep.query(api.aiRecommendations.list, { paginationOpts: ALL })).page;
    expect(await refusal(rep.mutation(api.aiRecommendations.remove, { id: row.id, revision: 1, reason: "  " }))).toMatch(/Say why/);
    expect(await refusal(rep.mutation(api.aiRecommendations.remove, { id: row.id, revision: 4, reason: "Wrong round" }))).toMatch(/changed this test/);
    await rep.mutation(api.aiRecommendations.remove, { id: row.id, revision: 1, reason: "Wrong round" });
    expect(await rep.query(api.aiRecommendations.get, { id: row.id })).toBeNull();
    expect((await rep.query(api.aiRecommendations.overview, {})).recorded).toBe(0);
    await rep.mutation(api.aiRecommendations.importCsv, { csv, file: "a.csv", corrections: [] });
    const [again] = (await rep.query(api.aiRecommendations.list, { paginationOpts: ALL })).page;
    expect(again.revision).toBe(3);
    expect((await rep.query(api.aiRecommendations.get, { id: again.id }))!.history.map((change) => change.kind)).toEqual(["recorded", "removed", "recorded"]);
  });

  it("replaces an unavailable test with an answer only when a person confirms it", async () => {
    const rep = await staffMember(start(), "rep", "growth");
    await rep.mutation(api.aiRecommendations.markUnavailable, { round: "Baseline", assistant: "Claude", question: Q1, date: "2026-12-30", unavailable: "sign_in_wall", notes: "" });
    const csv = file(line({ assistant: "Claude", result: "First choice" }));
    expect((await rep.query(api.aiRecommendations.preview, { csv })).rows[0]).toMatchObject({ state: "conflict", existing: { unavailable: "sign_in_wall", result: null } });
    expect(await rep.mutation(api.aiRecommendations.importCsv, { csv, file: "a.csv", corrections: [{ round: "Baseline", assistant: "Claude", question: Q1, revision: 1 }], reason: "Signed in and ran it" })).toMatchObject({ corrected: 1 });
    expect((await rep.query(api.aiRecommendations.overview, { assistant: "Claude" })).totals).toMatchObject({ coverage: { count: 1, of: 6 }, firstChoice: { count: 1, of: 1 } });
  });

  it("pages the list and never hands out more than fifty rows at once", async () => {
    const rep = await staffMember(start(), "rep", "growth");
    for (const round of ["Baseline", "Week 1", "Week 2"]) await rep.mutation(api.aiRecommendations.importCsv, { csv: round24({ round }), file: "r.csv", corrections: [] });
    const first = await rep.query(api.aiRecommendations.list, { paginationOpts: { numItems: 5000, cursor: null } });
    expect(first.page).toHaveLength(50);
    expect(first.isDone).toBe(false);
    const rest = await rep.query(api.aiRecommendations.list, { paginationOpts: { numItems: 50, cursor: first.continueCursor } });
    expect(rest.page).toHaveLength(22);
    expect(new Set([...first.page, ...rest.page].map((row) => row.id)).size).toBe(72);
    expect((await rep.query(api.aiRecommendations.list, { round: "Week 1", assistant: "Gemini", paginationOpts: ALL })).page).toHaveLength(6);
    const seen = await rep.query(api.aiRecommendations.overview, { round: "Week 2" });
    expect(seen.totals.coverage).toEqual({ count: 24, of: 24, percent: 100 });
    expect(seen.comparisons.map(({ from, to, pairs }) => [from, to, pairs])).toEqual([["Baseline", "Week 1", 24], ["Week 1", "Week 2", 24]]);
  });

  it("exports what it imported, unchanged", async () => {
    const rep = await staffMember(start(), "rep", "growth");
    const csv = file(line({ notes: '- Jobber, "best"\nZenMaid' }), line({ assistant: "Claude", result: "First choice", citation: "Yes", notes: "'=2+2" }));
    await rep.mutation(api.aiRecommendations.importCsv, { csv, file: "a.csv", corrections: [] });
    const out = await rep.query(api.aiRecommendations.exportCsv, {});
    expect(out.csv).toContain(",'=2+2");
    expect((await rep.query(api.aiRecommendations.preview, { csv: out.csv })).counts).toEqual({ new: 0, unchanged: 2, conflict: 0, invalid: 0 });
    expect((await rep.query(api.aiRecommendations.exportCsv, { assistant: "Claude" })).count).toBe(1);
  });
});
