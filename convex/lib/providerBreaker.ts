/**
 * A circuit breaker for each of Selestial's own sending providers (section 20): the text provider every company's
 * default number uses and the email provider Selestial sends through. A company's own connections (Quo, HighLevel,
 * a connected inbox) are not covered: one company's broken account says nothing about anyone else's sends.
 *
 *   closed  every send goes. Retryable failures are counted; any success resets the count.
 *   open    after BREAKER_THRESHOLD retryable failures in a row. Sends wait, held with their content kept, and
 *           are not counted as attempts, so an outage never turns into "failed". One send is let through as a
 *           test at `probeAt`; the others wait for its answer.
 *   closed  again on the first success. The held sends come back by themselves, each asked the sending policy,
 *           consent and relevance again before it goes (convex/messaging.ts).
 *
 * Nothing switches to another provider: a text or an email goes from the sender it was planned with, or waits.
 * A message trying longer than MAX_HOLD_MS is left to retry or fail as it would have, inside the providers' replay window.
 *
 * Normal sending only reads the row; it is written when something fails, and once more by the first success.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

const MINUTE = 60_000;
export const BREAKER_THRESHOLD = 5;
/** The wait before each test send in one outage: 1, 2, 5, 10, then every 15 minutes. */
export const PROBE_BACKOFF_MS = [1, 2, 5, 10, 15].map((minutes) => minutes * MINUTE);
/** How long a test send has to answer before another may go. */
export const PROBE_GAP_MS = 2 * MINUTE;
/**
 * A send trying this long (from its first attempt) is not held again. Under the providers' 24-hour replay window for
 * the same key (Telnyx, the email service), with margin, so a late retry can never become a second copy.
 */
export const MAX_HOLD_MS = 20 * 60 * MINUTE;

export type Admission = { admit: true; probe: boolean } | { admit: false; until: number };

async function rowOf(ctx: QueryCtx, provider: string): Promise<Doc<"providerBreakers"> | null> {
  return ctx.db
    .query("providerBreakers")
    .withIndex("by_provider", (q) => q.eq("provider", provider))
    .first();
}

/** Whether the provider is paused for everyone right now. A read, for screens and checks. */
export async function breakerState(ctx: QueryCtx, provider: string): Promise<Doc<"providerBreakers"> | null> {
  return rowOf(ctx, provider);
}

/**
 * May a send go to this provider now? Closed: yes. Open before `probeAt`: no, wait until then. Open at or after
 * `probeAt`: this one goes as the test, and `probeAt` moves on so the others keep waiting for its answer.
 */
export async function admit(ctx: MutationCtx, provider: string, now: number): Promise<Admission> {
  const row = await rowOf(ctx, provider);
  if (!row || row.state === "closed") return { admit: true, probe: false };
  const probeAt = row.probeAt ?? now;
  if (now < probeAt) return { admit: false, until: probeAt };
  await ctx.db.patch(row._id, { probeAt: now + PROBE_GAP_MS, updatedAt: now });
  return { admit: true, probe: true };
}

export type Outcome = { ok: true } | { ok: false; retryable: boolean; problem: string };

/**
 * Records what the provider answered. Only a retryable failure (it didn't answer, or answered "busy" or "try later")
 * counts: a refusal of one message says nothing about the provider. Returns the breaker after the answer.
 */
export async function noteOutcome(ctx: MutationCtx, provider: string, outcome: Outcome, now: number): Promise<{ open: boolean; probeAt: number | null }> {
  const row = await rowOf(ctx, provider);
  if (outcome.ok) {
    if (row && (row.state === "open" || row.failures > 0)) {
      await ctx.db.patch(row._id, { state: "closed", failures: 0, opens: 0, openedAt: undefined, probeAt: undefined, lastSuccessAt: now, updatedAt: now });
    }
    return { open: false, probeAt: null };
  }
  if (!outcome.retryable) return { open: row?.state === "open", probeAt: row?.state === "open" ? (row.probeAt ?? null) : null };
  const problem = outcome.problem.split("\n")[0].slice(0, 200);
  if (!row) {
    await ctx.db.insert("providerBreakers", { provider, state: "closed", failures: 1, opens: 0, lastFailureAt: now, lastProblem: problem, updatedAt: now });
    return { open: false, probeAt: null };
  }
  const failures = row.failures + 1;
  if (row.state === "open") {
    // A test send failed, or one that was already on its way: wait longer before the next test.
    const opens = row.opens + 1;
    const probeAt = now + PROBE_BACKOFF_MS[Math.min(opens - 1, PROBE_BACKOFF_MS.length - 1)];
    await ctx.db.patch(row._id, { failures, opens, probeAt: Math.max(probeAt, row.probeAt ?? 0), lastFailureAt: now, lastProblem: problem, updatedAt: now });
    return { open: true, probeAt: Math.max(probeAt, row.probeAt ?? 0) };
  }
  if (failures >= BREAKER_THRESHOLD) {
    const probeAt = now + PROBE_BACKOFF_MS[0];
    await ctx.db.patch(row._id, { state: "open", failures, opens: 1, openedAt: now, probeAt, lastFailureAt: now, lastProblem: problem, updatedAt: now });
    return { open: true, probeAt };
  }
  await ctx.db.patch(row._id, { failures, lastFailureAt: now, lastProblem: problem, updatedAt: now });
  return { open: false, probeAt: null };
}
