/**
 * One task's running total against its limits (lib/ai/routing.ts `TaskLimits`). A task keeps one budget from
 * its first call to its last: retries, escalations, tool steps and paid tool calls all draw on the same
 * total, so an internal call never gets a fresh allowance.
 *
 * A budget only answers "may the next step start?". It never stops a step already running, and work that
 * hits a limit ends as unfinished, never as completed: the caller offers a continuation or a review.
 */
import type { MeteredCall } from "./meter";
import type { TaskLimits } from "./routing";

export type Usage = { [K in keyof TaskLimits]: number };
export type Kind = keyof TaskLimits;

export const LIMIT_WORDS: Record<Kind, string> = {
  inputTokens: "the amount of material it may read",
  outputTokens: "the amount it may write",
  calls: "the number of model calls",
  retries: "the number of retries",
  escalations: "the number of deeper readings",
  toolSteps: "the number of steps",
  paidToolCalls: "the number of paid searches or lookups",
  pages: "the number of pages",
  images: "the number of images",
  mediaSeconds: "the length of media",
  durationMs: "the time allowed",
};

const zero = (): Usage => ({ inputTokens: 0, outputTokens: 0, calls: 0, retries: 0, escalations: 0, toolSteps: 0, paidToolCalls: 0, pages: 0, images: 0, mediaSeconds: 0, durationMs: 0 });

export type Verdict = { ok: true } | { ok: false; limit: Kind; words: string };

export class TaskBudget {
  readonly limits: TaskLimits;
  readonly used: Usage = zero();
  private readonly startedAt: number;
  private readonly now: () => number;
  /** Meter calls already counted, so reading the same meter twice never counts a call twice. */
  private counted = 0;

  constructor(limits: TaskLimits, now: () => number = Date.now) {
    this.limits = limits;
    this.now = now;
    this.startedAt = now();
  }

  private refreshDuration() {
    this.used.durationMs = Math.max(0, this.now() - this.startedAt);
  }

  /** Whether `amounts` more fits, without spending it. Duration is checked as it stands now. */
  allows(amounts: Partial<Usage> = {}): Verdict {
    this.refreshDuration();
    for (const kind of Object.keys(this.limits) as Kind[]) {
      const next = this.used[kind] + (kind === "durationMs" ? 0 : (amounts[kind] ?? 0));
      if (next > this.limits[kind]) return { ok: false, limit: kind, words: `This stopped at ${LIMIT_WORDS[kind]} one task may use. Nothing unfinished was marked as done.` };
    }
    return { ok: true };
  }

  /** Records what was used. Spending is recorded even past a limit: the record must show what really happened. */
  spend(amounts: Partial<Usage>) {
    for (const kind of Object.keys(amounts) as Kind[]) if (kind !== "durationMs") this.used[kind] += Math.max(0, amounts[kind] ?? 0);
    this.refreshDuration();
  }

  /**
   * Counts the meter's new calls: tokens, one call per answer, and each failed attempt as a retry. Cache reads and
   * writes count as input: they are still material the model read.
   */
  absorb(calls: readonly MeteredCall[]) {
    // A meter emptied by recording starts again from its first call.
    const from = calls.length < this.counted ? 0 : this.counted;
    for (const call of calls.slice(from)) {
      this.spend({ calls: call.ok ? 1 : 0, inputTokens: call.inputTokens + call.cacheReadTokens + call.cacheWriteTokens, outputTokens: call.outputTokens, retries: call.ok ? 0 : 1 });
    }
    this.counted = calls.length;
  }

  /** Whether one more model call of about this size may start: a call, its expected material, and its answer limit. */
  allowsCall(expected: { inputTokens: number; maxOutputTokens: number; escalation?: boolean }): Verdict {
    return this.allows({ calls: 1, inputTokens: expected.inputTokens, outputTokens: expected.maxOutputTokens, escalations: expected.escalation ? 1 : 0 });
  }
}

/** A rough count of tokens in text, for checking a call fits before it is made (about 4 characters a token, rounded up). */
export const roughTokens = (text: string) => Math.ceil(text.length / 4);
