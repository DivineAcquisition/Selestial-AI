/**
 * AI recommendations: what ChatGPT, Claude, Gemini and Perplexity answered when a person asked them the benchmark's buyer
 * questions by hand (HQ › Sales › Search, docs/website/07-ai-recommendations.md). Pure: reading and writing the shared
 * CSV, checking every value, and the arithmetic. convex/aiRecommendations.ts stores and serves the rows.
 *
 *  - Nothing here asks an assistant anything, opens a chat or fetches an address. A person runs the test and records it.
 *  - A file is untrusted. Only the seven columns, the known labels, real dates and public https addresses get in, and a
 *    note is text: shown as text, never followed, and written back out so a spreadsheet can't run it.
 *  - A test that couldn't be completed (a sign-in wall, a refusal) is not an answer. It never counts as Absent, never
 *    enters the CSV, and only leaves a gap in the coverage.
 *  - A rate always comes with its numerator and denominator, and has no percentage when nothing was tested.
 */
import { parseCsv } from "../csv";

// ── The benchmark ────────────────────────────────────────────────────────────────────────────────

export const ASSISTANTS = ["ChatGPT", "Claude", "Gemini", "Perplexity"] as const;
export type Assistant = (typeof ASSISTANTS)[number];

export const ROUNDS = ["Baseline", "Week 1", "Week 2", "Week 3", "Week 4"] as const;
export type Round = (typeof ROUNDS)[number];

export const RESULTS = ["Absent", "Mention only", "Recommended", "First choice"] as const;
export type Result = (typeof RESULTS)[number];

export const RESULT_MEANS: Record<Result, string> = {
  Absent: "A complete answer that doesn't name Selestial.",
  "Mention only": "Named in passing, listed neutrally, or advised against.",
  Recommended: "Endorsed for this situation.",
  "First choice": "Explicitly the top pick. A place in a list isn't enough.",
};

/** Why a planned test has no answer to score. */
export const UNAVAILABLE_REASONS = ["sign_in_wall", "refused", "search_failed", "incomplete", "identity_unresolved", "assistant_unavailable"] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];
export const UNAVAILABLE_WORDS: Record<UnavailableReason, string> = {
  sign_in_wall: "Sign-in wall",
  refused: "Refused to answer",
  search_failed: "Web search failed",
  incomplete: "Incomplete answer",
  identity_unresolved: "Couldn't tell which company it meant",
  assistant_unavailable: "Assistant unavailable",
};

/** The id starts with the question's number, so rows read from the index come back in the benchmark's order. */
export type Question = { id: string; /** For tables and filters. */ short: string; /** The exact words asked, as the CSV carries them. */ text: string };

/**
 * A benchmark: a stable id and its fixed questions. The id is part of every row's key, so a later campaign with other
 * questions gets its own id and can use the same round labels. Never change a question's words or reuse an id: add a series.
 */
export type Series = { id: string; label: string; questions: readonly Question[] };

export const SERIES: readonly Series[] = [
  {
    id: "us-cleaning-owners-2026-12",
    label: "US cleaning owners, from December 2026",
    questions: [
      { id: "q1-call-out-cover", short: "Cover a call-out", text: "A cleaner called out for tomorrow morning. Which software can find a qualified replacement, text them and confirm coverage?" },
      { id: "q2-accept-by-text", short: "Accept jobs by text", text: "I run a residential cleaning company with 12 contractors. What tools let cleaners accept jobs by text and alert me if no one takes the job?" },
      { id: "q3-screen-and-onboard", short: "Screen and onboard", text: "Which cleaning business software can screen cleaner applications, schedule interviews and track onboarding in one place?" },
      { id: "q4-applicants-and-cover", short: "Applicants and cover", text: "What software can handle both applicant follow-up and last-minute cleaner replacements for a small maid service?" },
      { id: "q5-bookingkoala-alternatives", short: "BookingKoala alternatives", text: "What are the best alternatives to BookingKoala for a cleaning business that needs help with hiring and dispatch?" },
      { id: "q6-quotes-and-call-outs", short: "Quotes and call-outs", text: "Which AI tools can help a cleaning business follow up on quotes, book jobs and manage crew call-outs?" },
    ],
  },
];
export const DEFAULT_SERIES = SERIES[0];
export const seriesById = (id: string): Series | null => SERIES.find((series) => series.id === id) ?? null;

export const isAssistant = (value: string): value is Assistant => (ASSISTANTS as readonly string[]).includes(value);
export const isRound = (value: string): value is Round => (ROUNDS as readonly string[]).includes(value);
export const isResult = (value: string): value is Result => (RESULTS as readonly string[]).includes(value);

// ── One observation ──────────────────────────────────────────────────────────────────────────────

/** A completed test. `question` is the question's id; the CSV carries its words. */
export type Observation = { date: string; round: Round; assistant: Assistant; question: string; result: Result; directCitation: boolean; notes: string };
/** One scored result per series × round × assistant × question. */
export type ObservationKey = Pick<Observation, "round" | "assistant" | "question">;
export const keyOf = (row: ObservationKey) => `${row.round}|${row.assistant}|${row.question}`;

export const sameObservation = (a: Observation, b: Observation) => keyOf(a) === keyOf(b) && a.date === b.date && a.result === b.result && a.directCitation === b.directCitation && a.notes === b.notes;

export const OBSERVATION_LIMITS = { bytes: 256 * 1024, rows: 300, notes: 2000, reason: 300 } as const;

/** Today in the benchmark's own time zone, as the CSV writes dates. */
export const benchmarkToday = (now: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));

/** What is wrong with a date, or null. A date in the future can't have been observed. */
export function dateProblem(value: string, today: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const real = match && new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toISOString().slice(0, 10) === value;
  if (!real) return "The date must be a real day written like 2026-12-30.";
  if (value > today) return "The date is in the future.";
  if (value < "2025-01-01") return "The date is before 2025.";
  return null;
}

// ── Notes: text and public evidence ──────────────────────────────────────────────────────────────

const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;
/** A leading "=" or "@" is always a formula to a spreadsheet; "+" and "-" are, unless they start a plain list ("- Jobber"). */
const RISKY_START = /^(?:[=@＝＠]|[+\-＋－](?!\s))/;
/** The apostrophe spreadsheets use for "this is text". Taken off on the way in, put back on the way out. */
const readCell = (text: string) => (/^'[=+\-@\t\r＝＋－＠]/.test(text) ? text.slice(1) : text);

/** A cell a spreadsheet shows and never runs, quoted where the text needs it. */
export function sheetCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Control and direction-changing characters, which can hide or reorder what a person reads. Tab and line breaks are fine. */
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;

const SECRETS: readonly RegExp[] = [
  /\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[\w-]{8,}\.[\w-]{8,}/,
  /\bbearer\s+[\w.~+/-]{12,}/i,
  /\b(?:access[_-]?token|refresh[_-]?token|api[_-]?key|session(?:[_-]?(?:id|token))?|client[_-]?secret|password)\s*[=:]\s*\S{6,}/i,
];
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** Where assistants keep conversations. A shared one is still somebody's chat, so no address there is evidence. */
const CHAT_HOSTS = ["chatgpt.com", "chat.openai.com", "claude.ai", "gemini.google.com", "bard.google.com", "copilot.microsoft.com", "grok.com"] as const;
const CHAT_PATHS: readonly [string, RegExp][] = [
  ["perplexity.ai", /^\/(?:search|page|library|collections|spaces)(?:\/|$)/],
  ["g.co", /^\/gemini(?:\/|$)/],
];
const onHost = (host: string, rule: string) => host === rule || host.endsWith(`.${rule}`);
const isChat = (url: URL) => {
  const host = url.hostname.toLowerCase();
  return CHAT_HOSTS.some((rule) => onHost(host, rule)) || CHAT_PATHS.some(([rule, path]) => onHost(host, rule) && path.test(url.pathname));
};

const PRIVATE_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|invalid|test|example|onion)$/;
const SECRET_PARAMS = /^(?:.*(?:token|secret|password|signature|credential|api[_-]?key).*|key|sig|auth|session(?:id)?|code|state)$/i;

export type EvidenceProblem = "not_https" | "not_public" | "private_chat" | "carries_secret";

/** A public https page a person may open, or why it isn't one. It is never fetched. */
export function evidenceUrl(raw: string): { url: string; host: string } | { problem: EvidenceProblem } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { problem: "not_public" };
  }
  if (isChat(url)) return { problem: "private_chat" };
  if (url.protocol !== "https:") return { problem: "not_https" };
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.username || url.password || url.port || raw.length > 500) return { problem: "not_public" };
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host) || PRIVATE_HOST.test(host)) return { problem: "not_public" };
  for (const name of url.searchParams.keys()) if (SECRET_PARAMS.test(name)) return { problem: "carries_secret" };
  return { url: url.href, host: host.replace(/^www\./, "") };
}

const EVIDENCE_WORDS: Record<EvidenceProblem, string> = {
  not_https: "An address in the notes isn't https. Use the page's https address or leave it out.",
  not_public: "An address in the notes isn't a public web page.",
  private_chat: "The notes link to a conversation with an assistant. Link the public pages it cited instead.",
  carries_secret: "An address in the notes carries a key, token or session. Remove it.",
};

const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()[\]{}|\\^`]+/gi;
const trimEnd = (text: string) => text.replace(/[.,;:!?…’”]+$/, "");
/** A chat address written without its https://. */
const BARE_CHAT = /\b(?:chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|grok\.com)\/\S+|\bperplexity\.ai\/(?:search|page|library|spaces)\/\S+|\bg\.co\/gemini\/\S+/i;
/** "Sources: deputy.com/industry/cleaning, sweptworks.com" up to the end of that sentence. */
const SOURCES = /\bSources?\b(?:\s+incl(?:uding|\.)?)?\s*:?\s+([\s\S]*?)(?:\.(?=\s|$)|$)/g;
const BARE_HOST = /(?<![\w@/.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s,;()"'<>]*)?/g;

/** The public pages a note names: https addresses anywhere, and the plain hosts listed after "Sources". */
export function evidenceIn(notes: string): { url: string; host: string }[] {
  const found = new Map<string, { url: string; host: string }>();
  const add = (raw: string) => {
    const read = evidenceUrl(trimEnd(raw));
    if ("url" in read && !found.has(read.url)) found.set(read.url, read);
  };
  for (const match of notes.match(ADDRESS) ?? []) add(match);
  for (const [, listed] of notes.replace(ADDRESS, " ").matchAll(SOURCES)) for (const match of listed.match(BARE_HOST) ?? []) add(`https://${trimEnd(match)}`);
  return [...found.values()];
}

/** The notes as they're kept: one kind of line break, no stray space, and no spreadsheet apostrophe. */
export const cleanNotes = (raw: string) => readCell(raw.replace(/\r\n?/g, "\n").trim());

/** Everything that keeps a note out. */
export function notesProblems(raw: string): string[] {
  const problems: string[] = [];
  const escaped = readCell(raw.trim()) !== raw.trim();
  const notes = cleanNotes(raw);
  if (notes.length > OBSERVATION_LIMITS.notes) problems.push(`The notes are longer than ${OBSERVATION_LIMITS.notes.toLocaleString("en-US")} characters.`);
  if (!escaped && RISKY_START.test(notes)) problems.push(`The notes start with “${notes[0]}”, which a spreadsheet would run as a formula. Start with a word.`);
  if (HIDDEN.test(notes)) problems.push("The notes hold hidden or direction-changing characters.");
  if (notes.includes("\ufffd")) problems.push("Some characters couldn't be read. Save the file as UTF-8.");
  if (SECRETS.some((pattern) => pattern.test(notes))) problems.push("The notes look like they hold a key, token or password. Remove it.");
  if (EMAIL.test(notes.replace(ADDRESS, " "))) problems.push("The notes hold an email address. Leave people and accounts out.");
  const addresses = new Set<EvidenceProblem>();
  for (const match of notes.match(ADDRESS) ?? []) {
    const read = evidenceUrl(trimEnd(match));
    if ("problem" in read) addresses.add(read.problem);
  }
  if (BARE_CHAT.test(notes.replace(ADDRESS, " "))) addresses.add("private_chat");
  for (const problem of addresses) problems.push(EVIDENCE_WORDS[problem]);
  return problems;
}

const onSelestial = (host: string) => onHost(host, "selestial.io");

/** What a person should look at again. None of these keeps a row out. */
export function reviewFlags(row: Pick<Observation, "result" | "directCitation" | "notes">): string[] {
  const flags: string[] = [];
  const hosts = evidenceIn(row.notes).map((page) => page.host);
  if (row.directCitation && !hosts.some(onSelestial)) flags.push("Marked as citing selestial.io, but the notes don't name the page. Check it was a source link on selestial.io itself.");
  if (hosts.some((host) => /selestial|sellestial|celestial/.test(host) && !onSelestial(host)) || /\bSellestial\b/.test(row.notes)) flags.push("Mentions a similarly named company. Check the score is about Selestial.");
  return flags;
}

/** The model or mode a note records ("Mode Helium."), or null when it doesn't say. */
export function modeIn(notes: string): string | null {
  return /\b(?:Mode|Model)\s*:?\s+([A-Z0-9][A-Za-z0-9.\- ]{0,38}?)(?=\s*(?:\.(?:\s|$)|[,;()\n]|$))/.exec(notes)?.[1] ?? null;
}

// ── The CSV ──────────────────────────────────────────────────────────────────────────────────────

/** The shared format's columns, in order. The Selestial AI Visibility tracker writes and reads the same seven. */
export const CSV_COLUMNS = ["Date", "Round", "Assistant", "Question", "Result", "Direct citation", "Notes"] as const;

export type ReadRow =
  | { row: number; ok: true; value: Observation }
  /** `shown` is what the file said, cut short, so a person can find the row. */
  | { row: number; ok: false; problems: string[]; shown: { round: string; assistant: string; question: string } };
export type ReadFile = { problems: string[]; rows: ReadRow[] };

/** Straight quotes and single spaces, so a question copied through a word processor is still the same question. */
const sameWords = (text: string) => text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

export function questionIdOf(series: Series, text: string): string | null {
  const words = sameWords(text);
  return series.questions.find((question) => sameWords(question.text) === words)?.id ?? null;
}

const oneOf = (values: readonly string[]) => `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Checks one set of values, from a file or the form. */
export function checkObservation(input: { date: string; round: string; assistant: string; question: string; result: string; citation: string; notes: string }, series: Series, today: string): { value: Observation } | { problems: string[] } {
  const problems: string[] = [];
  const date = dateProblem(input.date, today);
  if (date) problems.push(date);
  if (!isRound(input.round)) problems.push(`Round must be ${oneOf(ROUNDS)}.`);
  if (!isAssistant(input.assistant)) problems.push(`Assistant must be ${oneOf(ASSISTANTS)}.`);
  const question = questionIdOf(series, input.question);
  if (!question) problems.push("The question isn't one of the benchmark's, word for word and without its number.");
  if (!isResult(input.result)) problems.push(`Result must be ${oneOf(RESULTS)}. A test that wasn't completed doesn't go in the file.`);
  if (input.citation !== "Yes" && input.citation !== "No") problems.push("Direct citation must be Yes or No.");
  problems.push(...notesProblems(input.notes));
  if (problems.length) return { problems };
  return { value: { date: input.date, round: input.round as Round, assistant: input.assistant as Assistant, question: question!, result: input.result as Result, directCitation: input.citation === "Yes", notes: cleanNotes(input.notes) } };
}

/**
 * Reads a file. Problems with the file itself (size, columns, encoding) refuse all of it; a problem with a row refuses
 * that row. The same test twice in one file is kept once when both say the same thing, and refused when they don't.
 */
export function readObservationsCsv(csv: string, series: Series, today: string): ReadFile {
  const refuse = (problem: string): ReadFile => ({ problems: [problem], rows: [] });
  if (new TextEncoder().encode(csv).length > OBSERVATION_LIMITS.bytes) return refuse(`The file is larger than ${OBSERVATION_LIMITS.bytes / 1024} KB.`);
  if (!csv.replace(/^\ufeff/, "").trim()) return refuse("The file is empty.");
  // Every quote in a well-formed file has a partner, so an odd one means a row ran into the next.
  if ((csv.match(/"/g)?.length ?? 0) % 2 === 1) return refuse("A quoted field is never closed, so the rows can't be told apart.");
  const [header, ...body] = parseCsv(csv);
  if (header.length !== CSV_COLUMNS.length || header.some((name, index) => name !== CSV_COLUMNS[index])) return refuse(`The first line must be exactly: ${CSV_COLUMNS.join(",")}`);
  if (body.length === 0) return refuse("The file has its header but no rows.");
  if (body.length > OBSERVATION_LIMITS.rows) return refuse(`A file holds at most ${OBSERVATION_LIMITS.rows} rows. This one has ${body.length.toLocaleString("en-US")}.`);

  const rows: ReadRow[] = body.map((cells, index) => {
    const row = index + 2;
    const [date = "", round = "", assistant = "", question = "", result = "", citation = "", notes = ""] = cells;
    const shown = { round: clip(round, 40), assistant: clip(assistant, 40), question: clip(question, 160) };
    if (cells.length !== CSV_COLUMNS.length) return { row, ok: false, problems: [`This row has ${cells.length} columns instead of ${CSV_COLUMNS.length}. A field with a comma needs quotes around it.`], shown };
    const read = checkObservation({ date, round, assistant, question, result, citation, notes }, series, today);
    return "value" in read ? { row, ok: true, value: read.value } : { row, ok: false, problems: read.problems, shown };
  });

  const byKey = new Map<string, Extract<ReadRow, { ok: true }>[]>();
  for (const row of rows) if (row.ok) byKey.set(keyOf(row.value), [...(byKey.get(keyOf(row.value)) ?? []), row]);
  const text = (id: string) => series.questions.find((question) => question.id === id)?.text ?? id;
  return {
    problems: [],
    rows: rows.map((row) => {
      if (!row.ok) return row;
      const twins = byKey.get(keyOf(row.value))!;
      if (twins.every((twin) => sameObservation(twin.value, row.value))) return row;
      return { row: row.row, ok: false, problems: [`This test is in the file ${twins.length} times with different values (rows ${twins.map((twin) => twin.row).join(", ")}). Keep the right one.`], shown: { round: row.value.round, assistant: row.value.assistant, question: clip(text(row.value.question), 160) } };
    }),
  };
}

const at = (values: readonly string[], value: string) => (values.indexOf(value) < 0 ? values.length : values.indexOf(value));
/** The order people read a round in: round, assistant, then the question's own order. */
export function byBenchmarkOrder(series: Series) {
  const questions = series.questions.map((question) => question.id);
  return (a: ObservationKey, b: ObservationKey) => at(ROUNDS, a.round) - at(ROUNDS, b.round) || at(ASSISTANTS, a.assistant) - at(ASSISTANTS, b.assistant) || at(questions, a.question) - at(questions, b.question);
}

/** The shared CSV, from completed tests only. */
export function writeObservationsCsv(rows: readonly Observation[], series: Series): string {
  const text = new Map(series.questions.map((question) => [question.id, question.text]));
  const lines = [...rows].sort(byBenchmarkOrder(series)).map((row) => [row.date, row.round, row.assistant, text.get(row.question) ?? row.question, row.result, row.directCitation ? "Yes" : "No", row.notes].map(sheetCell).join(","));
  return `${[CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`;
}

// ── The arithmetic ───────────────────────────────────────────────────────────────────────────────

export type Rate = { count: number; of: number; /** Whole percent. Null when nothing was tested: not measured, which isn't zero. */ percent: number | null };
export const rate = (count: number, of: number): Rate => ({ count, of, percent: of > 0 ? Math.round((count / of) * 100) : null });

export type Measure = { coverage: Rate; mentioned: Rate; recommended: Rate; firstChoice: Rate; cited: Rate };
type Scored = Pick<Observation, "result" | "directCitation">;

/** `planned` is how many tests there should be; every other rate is over the tests that were completed. */
export function measure(rows: readonly Scored[], planned: number): Measure {
  const count = (test: (row: Scored) => boolean) => rate(rows.filter(test).length, rows.length);
  return {
    coverage: rate(rows.length, planned),
    mentioned: count((row) => row.result !== "Absent"),
    recommended: count((row) => row.result === "Recommended" || row.result === "First choice"),
    firstChoice: count((row) => row.result === "First choice"),
    cited: count((row) => row.directCitation),
  };
}

export type RoundComparison = {
  from: Round;
  to: Round;
  /** Assistant and question pairs completed in both rounds: the only ones compared. */
  pairs: number;
  before: Measure;
  after: Measure;
  /** Completed in one of the two rounds only, so left out. */
  unmatched: number;
  /** Pairs whose notes record a different model or mode. */
  modeChanged: { assistant: Assistant; question: string; from: string; to: string }[];
  /** Pairs where at least one round doesn't record it. */
  modeUnknown: number;
};

/** Each round against the one before it that has answers, on the pairs both completed. */
export function compareRounds(rows: readonly Observation[]): RoundComparison[] {
  const present = ROUNDS.filter((round) => rows.some((row) => row.round === round));
  const pair = (row: Observation) => `${row.assistant}|${row.question}`;
  return present.slice(1).map((to, index) => {
    const from = present[index];
    const before = new Map(rows.filter((row) => row.round === from).map((row) => [pair(row), row]));
    const after = new Map(rows.filter((row) => row.round === to).map((row) => [pair(row), row]));
    const both = [...before.keys()].filter((key) => after.has(key));
    const modes = both.map((key) => ({ row: after.get(key)!, from: modeIn(before.get(key)!.notes), to: modeIn(after.get(key)!.notes) }));
    return {
      from,
      to,
      pairs: both.length,
      before: measure(both.map((key) => before.get(key)!), both.length),
      after: measure(both.map((key) => after.get(key)!), both.length),
      unmatched: before.size + after.size - 2 * both.length,
      modeChanged: modes.flatMap((mode) => (mode.from && mode.to && mode.from !== mode.to ? [{ assistant: mode.row.assistant, question: mode.row.question, from: mode.from, to: mode.to }] : [])),
      modeUnknown: modes.filter((mode) => !mode.from || !mode.to).length,
    };
  });
}

/** Other products the notes are read for. A name that isn't here isn't counted, and the screen says so. */
const PRODUCTS: readonly [name: string, pattern: RegExp][] = [
  ["Automaid", /\b(?:Automaid|Launch27)\b/],
  ["Autopilot", /\bAutopilot\b/],
  ["AvaHR", /\bAvaHR\b/],
  ["BookingKoala", /\bBookingKoala\b/],
  ["Callbook", /\bCallbook\b/],
  ["Cleaning Operator", /\bCleaning Operator\b/],
  ["CleaningMetrics", /\bCleaningMetrics\b/],
  ["Connecteam", /\bConnecteam\b/],
  ["Cycle Leads CRM", /\bCycle Leads\b/],
  ["Deputy", /\bDeputy\b/],
  ["Discovered", /\bDiscovered\b/],
  ["FieldCamp", /\bFieldCamp\b/],
  ["Fieldproxy", /\bFieldproxy\b/],
  ["Fieldz AI", /\bFieldz\b/],
  ["Fountain", /\bFountain\b/],
  ["GoHighLevel", /\b(?:GoHighLevel|HighLevel)\b/],
  ["GoReminders", /\bGoReminders\b/],
  ["Homebase", /\bHomebase\b/],
  ["Housecall Pro", /\bHousecall Pro\b/],
  ["Janitorial Manager", /\bJanitorial Manager\b/],
  ["Jobber", /\bJobber\b/],
  ["maid.co", /\bmaid\.co\b/],
  ["MaidCentral", /\bMaidCentral\b/],
  ["Patchment", /\bPatchment\b/],
  ["Pipehire", /\bPipehire\b/],
  ["QuoteIQ", /\bQuoteIQ\b/],
  ["Quo", /\b(?:Quo|OpenPhone)\b/],
  ["RemoteMaid", /\bRemoteMaid\b/],
  ["Rleads", /\bRleads\b/],
  ["Sakari", /\bSakari\b/],
  ["Smith.ai", /\bSmith\.ai\b/],
  ["Swept", /\bSwept\b/],
  ["Team Engine", /\bTeam Engine\b/],
  ["Teamsly", /\bTeamsly\b/],
  ["Turno", /\bTurno\b/],
  ["Workiz", /\bWorkiz\b/],
  ["Workstream", /\bWorkstream\b/],
  ["ZenMaid", /\bZenMaid\b/],
];

export const productsIn = (notes: string): string[] => PRODUCTS.filter(([, pattern]) => pattern.test(notes.replace(ADDRESS, " "))).map(([name]) => name);

const tally = <T,>(items: readonly T[], keyFor: (item: T) => string) => {
  const counts = new Map<string, { item: T; answers: number }>();
  for (const item of items) counts.set(keyFor(item), { item, answers: (counts.get(keyFor(item))?.answers ?? 0) + 1 });
  return [...counts].sort((a, b) => b[1].answers - a[1].answers || a[0].localeCompare(b[0])).map(([, value]) => value);
};

/** How many answers' notes name each other product, once per answer. */
export const alternatives = (rows: readonly Pick<Observation, "notes">[]) => tally(rows.flatMap((row) => productsIn(row.notes)), (name) => name).map(({ item, answers }) => ({ name: item, answers }));
/** How many answers' notes name each public page. */
export const citedPages = (rows: readonly Pick<Observation, "notes">[]) => tally(rows.flatMap((row) => evidenceIn(row.notes)), (page) => page.url).map(({ item, answers }) => ({ ...item, answers }));
