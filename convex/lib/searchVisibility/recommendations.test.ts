/**
 * The AI recommendations benchmark: the shared CSV in and out, what is refused and why, and the arithmetic. The rows here
 * are made up for the tests; they are not observations.
 */
import { describe, expect, it } from "vitest";

import {
  ASSISTANTS,
  CSV_COLUMNS,
  DEFAULT_SERIES,
  OBSERVATION_LIMITS,
  RESULTS,
  ROUNDS,
  alternatives,
  benchmarkToday,
  citedPages,
  compareRounds,
  dateProblem,
  evidenceIn,
  evidenceUrl,
  measure,
  modeIn,
  notesProblems,
  productsIn,
  questionIdOf,
  readObservationsCsv,
  reviewFlags,
  sheetCell,
  writeObservationsCsv,
  type Observation,
} from "./recommendations";

const TODAY = "2026-12-30";
const QUESTIONS = DEFAULT_SERIES.questions;
const HEADER = CSV_COLUMNS.join(",");
const cell = (text: string) => `"${text.replace(/"/g, '""')}"`;
const line = (over: Partial<Record<"date" | "round" | "assistant" | "question" | "result" | "citation" | "notes", string>> = {}) =>
  [over.date ?? TODAY, over.round ?? "Baseline", over.assistant ?? "ChatGPT", cell(over.question ?? QUESTIONS[0].text), over.result ?? "Absent", over.citation ?? "No", cell(over.notes ?? "A note.")].join(",");
const read = (...lines: string[]) => readObservationsCsv([HEADER, ...lines].join("\n"), DEFAULT_SERIES, TODAY);
const problemsOf = (over: Parameters<typeof line>[0]) => {
  const [row] = read(line(over)).rows;
  return row.ok ? [] : row.problems;
};
const observation = (over: Partial<Observation> = {}): Observation => ({ date: TODAY, round: "Baseline", assistant: "ChatGPT", question: QUESTIONS[0].id, result: "Absent", directCitation: false, notes: "", ...over });

describe("the benchmark", () => {
  it("is six fixed questions, four assistants and five round labels", () => {
    expect(QUESTIONS).toHaveLength(6);
    expect(ASSISTANTS).toEqual(["ChatGPT", "Claude", "Gemini", "Perplexity"]);
    expect(ROUNDS).toEqual(["Baseline", "Week 1", "Week 2", "Week 3", "Week 4"]);
    expect(RESULTS).toEqual(["Absent", "Mention only", "Recommended", "First choice"]);
    expect(QUESTIONS.length * ASSISTANTS.length).toBe(24);
    // Unbranded: naming Selestial in the question would answer it.
    for (const question of QUESTIONS) expect(question.text).not.toMatch(/selestial/i);
  });

  it("knows a question by its exact words, whatever the quotes and spaces, and not by anything else", () => {
    for (const question of QUESTIONS) expect(questionIdOf(DEFAULT_SERIES, `  ${question.text.replace(" ", "\u00a0")} `)).toBe(question.id);
    expect(questionIdOf(DEFAULT_SERIES, `1. ${QUESTIONS[0].text}`)).toBeNull();
    expect(questionIdOf(DEFAULT_SERIES, "Which software is best?")).toBeNull();
  });
});

describe("reading the shared CSV", () => {
  it("reads a whole round of 24, with commas, doubled quotes and line breaks inside fields", () => {
    const rows = ASSISTANTS.flatMap((assistant) => QUESTIONS.map((question) => line({ assistant, question: question.text, notes: `Said "try Jobber, first"\nthen ZenMaid.` })));
    const file = readObservationsCsv(`${[HEADER, ...rows].join("\r\n")}\r\n`, DEFAULT_SERIES, TODAY);
    expect(file.problems).toEqual([]);
    expect(file.rows).toHaveLength(24);
    expect(file.rows.every((row) => row.ok)).toBe(true);
    const [first] = file.rows;
    expect(first.ok && first.value.notes).toBe('Said "try Jobber, first"\nthen ZenMaid.');
  });

  it("reads a file with or without a byte-order mark, with accents, and a round that isn't finished", () => {
    const text = [HEADER, line({ notes: "Naïve café · 日本 “quoted”" })].join("\n");
    for (const csv of [text, `\ufeff${text}`]) {
      const file = readObservationsCsv(csv, DEFAULT_SERIES, TODAY);
      expect(file.problems).toEqual([]);
      expect(file.rows).toEqual([{ row: 2, ok: true, value: observation({ notes: "Naïve café · 日本 “quoted”" }) }]);
    }
  });

  it("refuses the whole file when its columns, size, quoting or encoding are wrong", () => {
    const whole = (csv: string) => readObservationsCsv(csv, DEFAULT_SERIES, TODAY).problems[0];
    expect(whole("")).toMatch(/empty/);
    expect(whole(HEADER)).toMatch(/no rows/);
    expect(whole(`Round,Date,Assistant,Question,Result,Direct citation,Notes\n${line()}`)).toMatch(/first line must be exactly/);
    expect(whole(`${HEADER},Extra\n${line()},x`)).toMatch(/first line must be exactly/);
    expect(whole(`${HEADER}\n${line()}\n2026-12-30,Baseline,Claude,"never closed`)).toMatch(/never closed/);
    expect(whole(`${HEADER}\n${"x".repeat(OBSERVATION_LIMITS.bytes)}`)).toMatch(/256 KB/);
    // The size is counted in bytes, not characters.
    expect(whole(`${HEADER}\n${"é".repeat(OBSERVATION_LIMITS.bytes / 2)}`)).toMatch(/256 KB/);
    const many = (count: number) => [HEADER, ...Array.from({ length: count }, () => line({ notes: "" }))].join("\n");
    expect(whole(many(OBSERVATION_LIMITS.rows + 1))).toMatch(/at most 300 rows/);
    expect(whole(many(OBSERVATION_LIMITS.rows))).toBeUndefined();
  });

  it("refuses a row with an unknown label, date or question, and keeps the good ones", () => {
    expect(problemsOf({ date: "12/30/2026" })[0]).toMatch(/2026-12-30/);
    expect(problemsOf({ date: "2026-02-30" })[0]).toMatch(/real day/);
    expect(problemsOf({ date: "2026-12-31" })[0]).toMatch(/future/);
    expect(problemsOf({ round: "Week 5" })[0]).toMatch(/Round must be/);
    expect(problemsOf({ round: "baseline" })[0]).toMatch(/Round must be/);
    expect(problemsOf({ assistant: "Copilot" })[0]).toMatch(/Assistant must be/);
    expect(problemsOf({ question: "What is Selestial for cleaning companies, and what is its official website?" })[0]).toMatch(/isn't one of the benchmark's/);
    expect(problemsOf({ result: "Unavailable" })[0]).toMatch(/wasn't completed doesn't go in the file/);
    expect(problemsOf({ result: "" })[0]).toMatch(/Result must be/);
    expect(problemsOf({ citation: "yes" })[0]).toMatch(/Yes or No/);
    const file = read(line({ round: "Week 9", assistant: "Bard" }), line(), "2026-12-30,Baseline,Claude");
    expect(file.rows.map((row) => row.ok)).toEqual([false, true, false]);
    expect(file.rows[0]).toMatchObject({ row: 2, problems: [expect.stringMatching(/Round/), expect.stringMatching(/Assistant/)] });
    expect(file.rows[2]).toMatchObject({ problems: [expect.stringMatching(/3 columns instead of 7/)] });
  });

  it("keeps an identical repeat in a file and refuses a test the file gives two answers for", () => {
    expect(read(line(), line()).rows.every((row) => row.ok)).toBe(true);
    const file = read(line(), line({ result: "Recommended" }), line({ assistant: "Claude" }));
    expect(file.rows.map((row) => row.ok)).toEqual([false, false, true]);
    expect(file.rows[0]).toMatchObject({ problems: [expect.stringMatching(/2 times with different values \(rows 2, 3\)/)] });
  });

  it("judges today by New York, where the benchmark's dates are written", () => {
    expect(benchmarkToday(Date.UTC(2026, 11, 31, 3))).toBe("2026-12-30");
    expect(benchmarkToday(Date.UTC(2026, 11, 31, 6))).toBe("2026-12-31");
    expect(dateProblem("2024-12-31", TODAY)).toMatch(/before 2025/);
  });
});

describe("untrusted notes", () => {
  it("refuses what a spreadsheet would run, and takes the same text once it is escaped", () => {
    for (const notes of ['=HYPERLINK("https://evil.example.com","x")', "@SUM(A1)", "+1+cmd|' /C calc'!A0", "-2+3", "＝1+1"]) expect(notesProblems(notes)[0], notes).toMatch(/would run as a formula/);
    expect(notesProblems("- Jobber\n- ZenMaid")).toEqual([]);
    expect(notesProblems("'=1+1")).toEqual([]);
    expect(notesProblems("Scored 2+2=4")).toEqual([]);
  });

  it("refuses private chats, secrets, people and addresses that aren't public https pages", () => {
    for (const notes of ["https://chatgpt.com/share/abc", "https://claude.ai/chat/123", "See chatgpt.com/c/123 for it", "https://www.perplexity.ai/search/xyz", "https://gemini.google.com/app/1", "https://g.co/gemini/share/1"]) expect(notesProblems(notes)[0], notes).toMatch(/conversation with an assistant/);
    for (const notes of [`Key sk-ant-${"a1".repeat(12)}`, "Bearer abcdefghijklmnop", "api_key=abc123456", "eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0"]) expect(notesProblems(notes)[0], notes).toMatch(/key, token or password/);
    expect(notesProblems("Asked by sam@example.com")[0]).toMatch(/email address/);
    expect(notesProblems("http://www.deputy.com/")[0]).toMatch(/isn't https/);
    for (const notes of ["https://localhost/x", "https://10.0.0.1/", "https://user:pw@deputy.com/", "https://deputy.com:8443/", "https://intranet/", "https://a.internal/"]) expect(notesProblems(notes)[0], notes).toMatch(/public web page/);
    expect(notesProblems("https://deputy.com/a?access_token=1")[0]).toMatch(/carries a key/);
    expect(notesProblems("hello \u202egnp.exe")[0]).toMatch(/hidden/);
    expect(notesProblems("caf\ufffd")[0]).toMatch(/UTF-8/);
    expect(notesProblems("x".repeat(OBSERVATION_LIMITS.notes + 1))[0]).toMatch(/longer than/);
    expect(notesProblems("x".repeat(OBSERVATION_LIMITS.notes))).toEqual([]);
    // Naming an assistant or its company isn't linking a chat.
    expect(notesProblems("ChatGPT signed out; claude.ai asked to sign in.")).toEqual([]);
  });

  it("finds the public pages a note names, and nothing it can't open safely", () => {
    expect(evidenceIn("Sources: deputy.com/industry/cleaning, help.connecteam.com, sweptworks.com/scheduling. Also maid.co.").map((page) => page.url)).toEqual(["https://deputy.com/industry/cleaning", "https://help.connecteam.com/", "https://sweptworks.com/scheduling"]);
    expect(evidenceIn("Sources incl. connecteam.com shift scheduling, help.connecteam.com open shifts.").map((page) => page.host)).toEqual(["connecteam.com", "help.connecteam.com"]);
    expect(evidenceIn("Cited https://www.selestial.io/agents/dispatch.")).toEqual([{ url: "https://www.selestial.io/agents/dispatch", host: "selestial.io" }]);
    // A product whose name looks like an address is not a source, and a script is only text.
    expect(evidenceIn("Named maid.co and Smith.ai. javascript:alert(1)")).toEqual([]);
    expect(evidenceUrl("javascript:alert(1)")).toEqual({ problem: "not_https" });
  });

  it("asks a person to look again at a citation without its page, and at look-alike names", () => {
    expect(reviewFlags({ result: "Recommended", directCitation: true, notes: "Linked the site." })[0]).toMatch(/don't name the page/);
    expect(reviewFlags({ result: "Recommended", directCitation: true, notes: "https://docs.selestial.io/using-selestial" })).toEqual([]);
    expect(reviewFlags({ result: "Mention only", directCitation: true, notes: "https://www.sellestial.com/ and https://selestial.io.evil.com/" })).toHaveLength(2);
  });

  it("reads the model or mode when a note says it, and doesn't guess when it doesn't", () => {
    expect(modeIn("Gemini signed in. Mode Helium. No top pick.")).toBe("Helium");
    expect(modeIn("Mode Auto (displayed default changed).")).toBe("Auto");
    expect(modeIn("Model: GPT-5.2, search on")).toBe("GPT-5.2");
    expect(modeIn("no model version shown")).toBeNull();
  });

  it("counts other products by name once per answer", () => {
    expect(productsIn("Jobber, then Jobber again; also Housecall Pro and maid.co. discovered nothing")).toEqual(["Housecall Pro", "Jobber", "maid.co"]);
    expect(alternatives([{ notes: "Jobber" }, { notes: "Jobber, ZenMaid" }])).toEqual([{ name: "Jobber", answers: 2 }, { name: "ZenMaid", answers: 1 }]);
    expect(citedPages([{ notes: "https://deputy.com/a" }, { notes: "https://deputy.com/a" }])).toEqual([{ url: "https://deputy.com/a", host: "deputy.com", answers: 2 }]);
  });
});

describe("writing it back", () => {
  it("round-trips exactly, in the benchmark's order, with every risky cell made text", () => {
    const rows = [observation({ assistant: "Claude", notes: "- Jobber, ZenMaid" }), observation({ notes: '=1+1 "quoted"\nsecond line' }), observation({ round: "Week 1", result: "First choice", directCitation: true })];
    const csv = writeObservationsCsv(rows, DEFAULT_SERIES);
    expect(csv.split("\r\n")[0]).toBe("Date,Round,Assistant,Question,Result,Direct citation,Notes");
    expect(csv).toContain(`"'=1+1 ""quoted""\nsecond line"`);
    expect(csv).toContain(`"'- Jobber, ZenMaid"`);
    const back = readObservationsCsv(csv, DEFAULT_SERIES, TODAY);
    expect(back.problems).toEqual([]);
    expect(back.rows.map((row) => row.ok && row.value)).toEqual([rows[1], rows[0], rows[2]]);
    expect(sheetCell("\tx")).toBe(`"'\tx"`.replace(/"/g, ""));
  });
});

describe("the numbers", () => {
  // One of each label, two direct citations.
  const four = [observation({ result: "Absent" }), observation({ result: "Mention only", directCitation: true }), observation({ result: "Recommended" }), observation({ result: "First choice", directCitation: true })];

  it("gives 75% mentioned, 50% recommended, 25% first choice and 50% cited for one of each label", () => {
    expect(measure(four, 4)).toEqual({
      coverage: { count: 4, of: 4, percent: 100 },
      mentioned: { count: 3, of: 4, percent: 75 },
      recommended: { count: 2, of: 4, percent: 50 },
      firstChoice: { count: 1, of: 4, percent: 25 },
      cited: { count: 2, of: 4, percent: 50 },
    });
  });

  it("changes only the coverage when a fifth planned test was unavailable", () => {
    const before = measure(four, 4);
    expect(measure(four, 5)).toEqual({ ...before, coverage: { count: 4, of: 5, percent: 80 } });
  });

  it("has no percentage when nothing was tested", () => {
    expect(measure([], 6)).toMatchObject({ coverage: { count: 0, of: 6, percent: 0 }, mentioned: { count: 0, of: 0, percent: null }, cited: { percent: null } });
    expect(measure([], 0).coverage.percent).toBeNull();
  });

  it("compares rounds only on the pairs both completed, and flags a changed mode", () => {
    const [q1, q2, q3] = QUESTIONS.map((question) => question.id);
    const rows = [
      observation({ assistant: "Gemini", question: q1, notes: "Mode Auto." }),
      observation({ assistant: "Gemini", question: q2 }),
      observation({ assistant: "ChatGPT", question: q3, result: "First choice" }),
      observation({ round: "Week 2", assistant: "Gemini", question: q1, result: "Recommended", notes: "Mode Helium." }),
      observation({ round: "Week 2", assistant: "Gemini", question: q2 }),
      observation({ round: "Week 2", assistant: "Claude", question: q1, result: "First choice", directCitation: true }),
    ];
    const [only, ...more] = compareRounds(rows);
    expect(more).toEqual([]);
    expect(only).toMatchObject({ from: "Baseline", to: "Week 2", pairs: 2, unmatched: 2, modeUnknown: 1, modeChanged: [{ assistant: "Gemini", question: q1, from: "Auto", to: "Helium" }] });
    expect(only.before.mentioned).toEqual({ count: 0, of: 2, percent: 0 });
    expect(only.after.mentioned).toEqual({ count: 1, of: 2, percent: 50 });
    expect(compareRounds(rows.slice(0, 3))).toEqual([]);
    // Two rounds with nothing in common aren't a trend.
    expect(compareRounds([rows[0], rows[5]])[0]).toMatchObject({ pairs: 0, before: { mentioned: { percent: null } } });
  });
});
