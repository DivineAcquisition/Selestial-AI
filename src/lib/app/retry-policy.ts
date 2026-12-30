/**
 * The one retry policy for the browser (docs/reliability/02-retry-policy.md). Pure, so every rule is tested
 * without timers.
 *
 * What may be retried automatically is decided per kind of operation, never globally:
 *  - reads and status checks: a few times, with backoff and jitter, inside a time budget;
 *  - a connection that dropped: Convex reconnects by itself, so nothing here retries on top of it;
 *  - anything that could have an outside effect (a payment, a message, an agent action): never retried
 *    automatically. It is checked (the same request read again), never sent again with a new key.
 *  - a visitor's own choice, saved as a value (a time, their details): asked again a few times when the server gave up on it.
 *    A mutation that failed there wrote nothing, and saving the same value twice is saving it once (src/lib/app/again.ts);
 *  - validation and permission refusals: never retried; the person changes something first.
 *
 * Convex already retries a mutation that never reached the server, with the same request, so a second layer
 * here would stack retries. These policies cover what happens after the server answered, or for polling.
 */

export type OperationKind = "read" | "status_check" | "page_load" | "auth_refresh" | "own_choice" | "side_effect" | "validation" | "permission";

export type RetryRule = {
  /** Attempts after the first. 0: never retried automatically. */
  retries: number;
  baseMs: number;
  maxMs: number;
  /** Give up after this long from the first attempt, whatever the count. */
  budgetMs: number;
};

export const RETRY_RULES: Record<OperationKind, RetryRule> = {
  read: { retries: 3, baseMs: 1_000, maxMs: 8_000, budgetMs: 30_000 },
  // Polling for an outcome someone is waiting on (a payment confirming, a purchase settling): bounded, then a person decides.
  status_check: { retries: 8, baseMs: 15_000, maxMs: 120_000, budgetMs: 10 * 60_000 },
  page_load: { retries: 2, baseMs: 1_500, maxMs: 6_000, budgetMs: 20_000 },
  auth_refresh: { retries: 2, baseMs: 2_000, maxMs: 8_000, budgetMs: 20_000 },
  // Somebody is looking at the button: soon, and not for long.
  own_choice: { retries: 3, baseMs: 600, maxMs: 2_500, budgetMs: 12_000 },
  side_effect: { retries: 0, baseMs: 0, maxMs: 0, budgetMs: 0 },
  validation: { retries: 0, baseMs: 0, maxMs: 0, budgetMs: 0 },
  permission: { retries: 0, baseMs: 0, maxMs: 0, budgetMs: 0 },
};

/**
 * The wait before attempt `attempt` (1 for the first retry): exponential from `baseMs`, capped at `maxMs`, with
 * "equal jitter" (half fixed, half random) so many browsers retrying after the same outage don't arrive together.
 * `random` is injectable for tests.
 */
export function backoffDelay(rule: RetryRule, attempt: number, random: () => number = Math.random): number {
  if (rule.retries === 0 || attempt < 1) return 0;
  const exp = Math.min(rule.maxMs, rule.baseMs * 2 ** (attempt - 1));
  const half = exp / 2;
  return Math.round(half + random() * half);
}

/** Whether another automatic attempt is allowed: within the count and inside the time budget. */
export function mayRetry(rule: RetryRule, attempt: number, startedAt: number, now: number): boolean {
  return rule.retries > 0 && attempt <= rule.retries && now - startedAt < rule.budgetMs;
}

/**
 * The plan for polling an outcome: when the next check is due, or null once the budget is spent and the
 * screen should stop and offer a manual check and support instead.
 */
export function nextCheckIn(rule: RetryRule, attempt: number, startedAt: number, now: number, random: () => number = Math.random): number | null {
  if (!mayRetry(rule, attempt, startedAt, now)) return null;
  const wait = backoffDelay(rule, attempt, random);
  // Never schedule past the budget.
  return Math.max(0, Math.min(wait, startedAt + rule.budgetMs - now));
}
