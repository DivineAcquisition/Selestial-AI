/**
 * Results by revision (docs/workflows/14-results-and-rollout.md): what happened to the work each published revision
 * started. Every number is counted from the agent's own records, each pinned to the revision it started under, so a
 * later publish never moves work from one revision to another.
 *
 *   starts      the records a revision started in the window (one per visit, deal, applicant, request or case:
 *               a second reminder to the same deal is not a second start)
 *   finished    reached an ending; `open` is still running, `stopped` ended early (cancelled, opted out, declined)
 *   unresolved  came to a person without the outcome
 *   outcome     the workflow's own business outcome, out of the starts that can still be judged: finished ones
 *   messages    messages the workflow sent for them; the cost is an estimate at today's text rate
 *
 * A rate is shown only once a revision has MIN_SAMPLE judged starts; below that the counts are shown and the rate
 * is withheld. Two revisions are compared only when both have enough, and the comparison says whether the
 * difference is clear (its 95% interval excludes zero). An association is never called a cause: a quote won after a
 * reminder was won while the reminder ran, not because of it.
 *
 * Pure, and safe to load in the browser.
 */

export const MIN_SAMPLE = 20;
export const WINDOW_DAYS = 90;

export type MeasuredState = "open" | "finished" | "unresolved" | "stopped";

/** One start, as the reader found it. */
export type MeasuredRow = {
  revision: number;
  startedAt: number;
  state: MeasuredState;
  /** The business outcome came about. Only read for finished or unresolved rows. */
  outcome: boolean;
  /** They answered. Absent: this workflow doesn't measure replies. */
  replied?: boolean;
  messages: number;
  /** Hours a person took to approve or decline, for each approval it waited on. */
  approvalHours?: readonly number[];
  /** The one-setting test it was assigned to, and which side (docs/workflows/15-one-setting-tests.md). */
  test?: { id: string; arm: "a" | "b" };
};

export type Rate = { count: number; of: number; rate: number | null };

export type RevisionResult = {
  revision: number;
  starts: number;
  open: number;
  finished: number;
  stopped: number;
  unresolved: number;
  outcome: Rate;
  replies: Rate | null;
  messages: number;
  costCents: number | null;
  /** Median hours to a decision, with how many decisions. */
  approval: { medianHours: number | null; decisions: number } | null;
};

export type Comparison = {
  newer: number;
  older: number;
  /** Newer minus older, in percentage points, with its 95% interval. */
  differencePoints: number;
  low: number;
  high: number;
  clear: boolean;
  words: string;
};

export type Definitions = { starts: string; outcome: string; window: string; dedupe: string; cost: string };

export type Results = {
  windowDays: number;
  since: number;
  definitions: Definitions;
  revisions: RevisionResult[];
  comparison: Comparison | null;
  /** Said when nothing can be compared yet. */
  thin: string | null;
};

const rate = (count: number, of: number): Rate => ({ count, of, rate: of >= MIN_SAMPLE ? count / of : null });

const median = (values: readonly number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Counts one revision's starts. `textCents` prices one message; null when the workflow's messages aren't priced here. */
export function summarize(revision: number, rows: readonly MeasuredRow[], textCents: number | null): RevisionResult {
  const judged = rows.filter((row) => row.state === "finished" || row.state === "unresolved");
  const replyRows = rows.filter((row) => row.replied !== undefined && row.state !== "open");
  const approvals = rows.flatMap((row) => row.approvalHours ?? []);
  const measuresApprovals = rows.some((row) => row.approvalHours !== undefined);
  const messages = rows.reduce((sum, row) => sum + row.messages, 0);
  return {
    revision,
    starts: rows.length,
    open: rows.filter((row) => row.state === "open").length,
    finished: rows.filter((row) => row.state === "finished").length,
    stopped: rows.filter((row) => row.state === "stopped").length,
    unresolved: rows.filter((row) => row.state === "unresolved").length,
    outcome: rate(judged.filter((row) => row.outcome).length, judged.length),
    replies: rows.some((row) => row.replied !== undefined) ? rate(replyRows.filter((row) => row.replied).length, replyRows.length) : null,
    messages,
    costCents: textCents === null ? null : Math.ceil(messages * textCents),
    approval: measuresApprovals ? { medianHours: median(approvals), decisions: approvals.length } : null,
  };
}

/** The two latest revisions, compared on the outcome only when both have enough judged starts. */
export function compare(newer: RevisionResult, older: RevisionResult, outcomeWords: string): Comparison | null {
  const a = newer.outcome;
  const b = older.outcome;
  if (a.rate === null || b.rate === null) return null;
  const difference = a.rate - b.rate;
  const se = Math.sqrt((a.rate * (1 - a.rate)) / a.of + (b.rate * (1 - b.rate)) / b.of);
  const low = difference - 1.96 * se;
  const high = difference + 1.96 * se;
  const clear = low > 0 || high < 0;
  const points = (n: number) => Math.round(n * 1000) / 10;
  const words = clear
    ? `${outcomeWords}: ${points(Math.abs(difference))} points ${difference > 0 ? "higher" : "lower"} under revision ${newer.revision} than under ${older.revision} (${a.count} of ${a.of} against ${b.count} of ${b.of}). This is what happened while each ran, not proof that the change caused it.`
    : `${outcomeWords}: no clear difference between revision ${newer.revision} and ${older.revision} yet (${a.count} of ${a.of} against ${b.count} of ${b.of}).`;
  return { newer: newer.revision, older: older.revision, differencePoints: points(difference), low: points(low), high: points(high), clear, words };
}

/** Groups rows by revision, newest first, and compares the two newest. */
export function measure(rows: readonly MeasuredRow[], input: { since: number; definitions: Definitions; textCents: number | null; outcomeWords: string }): Results {
  const byRevision = new Map<number, MeasuredRow[]>();
  for (const row of rows) byRevision.set(row.revision, [...(byRevision.get(row.revision) ?? []), row]);
  const revisions = [...byRevision.entries()].sort((a, b) => b[0] - a[0]).map(([revision, group]) => summarize(revision, group, input.textCents));
  const comparison = revisions.length >= 2 ? compare(revisions[0], revisions[1], input.outcomeWords) : null;
  const judged = revisions[0]?.outcome.of ?? 0;
  const thin = !revisions.length
    ? "Nothing has started under a published revision in this window yet."
    : judged < MIN_SAMPLE
      ? `Too little to judge yet: ${judged} of the ${MIN_SAMPLE} finished starts a rate needs under revision ${revisions[0].revision}. The counts are shown; rates and comparisons wait.`
      : revisions.length >= 2 && !comparison
        ? `Revision ${revisions[1].revision} has too few finished starts to compare with.`
        : null;
  return { windowDays: WINDOW_DAYS, since: input.since, definitions: input.definitions, revisions, comparison, thin };
}

// ── One-setting tests ────────────────────────────────────────────────────────────────────────────────

export type TestResults = {
  a: RevisionResult;
  b: RevisionResult;
  /** The change's side against live, on the outcome, once both sides have MIN_SAMPLE judged starts. */
  comparison: Comparison | null;
  /** Set when the change does clearly worse: on the outcome, or more of its starts stopped early. */
  guard: string | null;
  thin: string | null;
};

/** The difference of two shares with its 95% interval, in percentage points; null under MIN_SAMPLE on either side. */
function interval(a: Rate, b: Rate): { difference: number; low: number; high: number } | null {
  if (a.rate === null || b.rate === null) return null;
  const difference = b.rate - a.rate;
  const se = Math.sqrt((a.rate * (1 - a.rate)) / a.of + (b.rate * (1 - b.rate)) / b.of);
  return { difference, low: difference - 1.96 * se, high: difference + 1.96 * se };
}

const points = (n: number) => Math.round(n * 1000) / 10;

/**
 * A test's two sides, counted like revisions. Records were assigned at random while both sides ran, so unlike two
 * revisions the difference can be put down to the change, within its interval; it is still only called clear when the
 * interval excludes zero, and nothing is said under MIN_SAMPLE judged starts a side.
 */
export function measureTest(rows: readonly MeasuredRow[], input: { testId: string; revision: number; textCents: number | null; outcomeWords: string }): TestResults {
  const mine = rows.filter((row) => row.test?.id === input.testId);
  const a = summarize(input.revision, mine.filter((row) => row.test!.arm === "a"), input.textCents);
  const b = summarize(input.revision, mine.filter((row) => row.test!.arm === "b"), input.textCents);
  const outcome = interval(a.outcome, b.outcome);
  let comparison: Comparison | null = null;
  if (outcome) {
    const clear = outcome.low > 0 || outcome.high < 0;
    const words = clear
      ? `${input.outcomeWords}: ${points(Math.abs(outcome.difference))} points ${outcome.difference > 0 ? "higher" : "lower"} with the change than without it (${b.outcome.count} of ${b.outcome.of} against ${a.outcome.count} of ${a.outcome.of}). Records were split at random while both ran, so the change is the likely reason, within the range shown.`
      : `${input.outcomeWords}: no clear difference between the change and what is live yet (${b.outcome.count} of ${b.outcome.of} against ${a.outcome.count} of ${a.outcome.of}).`;
    comparison = { newer: input.revision, older: input.revision, differencePoints: points(outcome.difference), low: points(outcome.low), high: points(outcome.high), clear, words };
  }
  // Stopped early, out of the starts that ended: opt-outs, declines and cancellations.
  const ended = (side: RevisionResult) => rate(side.stopped, side.starts - side.open);
  const stops = interval(ended(a), ended(b));
  const guard =
    outcome && outcome.high < 0
      ? `The change did clearly worse on “${input.outcomeWords.toLowerCase()}” (${b.outcome.count} of ${b.outcome.of} against ${a.outcome.count} of ${a.outcome.of}).`
      : stops && stops.low > 0
        ? `More stopped early with the change (${b.stopped} of ${b.starts - b.open} against ${a.stopped} of ${a.starts - a.open}).`
        : null;
  const fewest = Math.min(a.outcome.of, b.outcome.of);
  const thin = !mine.length
    ? "Nothing has started under the test yet."
    : fewest < MIN_SAMPLE
      ? `Too little to judge yet: each side needs ${MIN_SAMPLE} finished starts, and the smaller has ${fewest}. The counts are shown; rates and comparisons wait.`
      : null;
  return { a, b, comparison, guard, thin };
}
