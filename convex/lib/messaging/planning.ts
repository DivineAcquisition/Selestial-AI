/**
 * How a planned message starts, from what the sending policy answered (docs/sms/00-architecture.md §4.2).
 * Every place that plans a message writes these same fields, so a refusal and a hold read the same way
 * wherever the message came from:
 *
 *   queued    may go now
 *   held      "not yet": waiting for sending hours, the owner's pause, an inbox; asked again at `retryAt`, kept as `nextTryAt`
 *   not_sent  refused, with the policy's code kept as `refusal` (convex/lib/messaging/lifecycle.ts)
 *
 * The code is kept on a held message too, so a screen can say what it waits for, and an owner's pause is
 * also kept as `holdReason`, so resuming finds exactly what the pause held (companies.resumeMessaging).
 */
import type { Doc } from "../../_generated/dataModel";

export type StartingState = {
  status: "queued" | "held" | "not_sent";
  /** Spread into the inserted row. */
  fields: Pick<Doc<"messages">, "refusal" | "holdReason" | "heldAt" | "nextTryAt">;
};

export function startingState(input: { problem: string | null; code: string | null | undefined; retryAt: number | undefined; now: number }): StartingState {
  const status = !input.problem ? "queued" : input.retryAt !== undefined ? "held" : "not_sent";
  if (status === "queued") return { status, fields: {} };
  const code = input.code ?? undefined;
  if (status === "not_sent") return { status, fields: code ? { refusal: code } : {} };
  return { status, fields: { nextTryAt: input.retryAt, ...(code ? { refusal: code } : {}), ...(code === "messaging_paused" ? { holdReason: "messaging_paused" as const, heldAt: input.now } : {}) } };
}

/**
 * For a message put back in the queue with a job of its own in `ms`: its time is that job's, not the one it had before it was
 * held. Without it, a message that had been tried before would look long lost the moment it was let go (messaging.ts sweepWaiting).
 */
export const dueIn = (ms: number) => ({ nextTryAt: Date.now() + ms, pickedUpAt: undefined });

/**
 * On hold. `at` is when a job of its own looks at it again, kept on the row so it is found if that job is lost (messaging.ts
 * sweepWaiting). Without one, something else ends the wait: the inbox is connected again, funds arrive, a person resumes it.
 */
export const heldUntil = (at?: number) => ({ status: "held" as const, nextTryAt: at, pickedUpAt: undefined });
