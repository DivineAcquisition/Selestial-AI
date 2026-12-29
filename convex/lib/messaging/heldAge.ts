/**
 * How long a message may wait before its moment has passed (docs/sms/held-messages.md). A held message keeps its words
 * and is asked the whole sending policy again before it goes: consent, a STOP, quiet hours, the sender. None of those
 * notice that a reminder about last week's visit is no longer true, so past this it is closed as not sent, never sent
 * late. A message a person scheduled is late only once its own time has passed, however far ahead they wrote it. It can't go twice either: only a queued or held row is ever claimed, and a closed one is neither.
 */
import type { Doc } from "../../_generated/dataModel";

const DAY = 86_400_000;
/** The Owner's pause and a workflow on hold wait for a person, who was told these go when it ends: a week. */
export const HELD_FOR_PERSON_MS = 7 * DAY;
/** Everything else (quiet hours, registration, a sender not ready, a provider outage). */
export const HELD_MS = 3 * DAY;

type Held = Pick<Doc<"messages">, "queuedAt" | "holdReason" | "refusal"> & { scheduledFor?: number };
const forPerson = (message: Held) => message.holdReason === "messaging_paused" || message.holdReason === "workflow_held" || message.refusal === "messaging_paused";

export function heldTooLong(message: Held, now: number): boolean {
  return now - Math.max(message.queuedAt, message.scheduledFor ?? 0) > (forPerson(message) ? HELD_FOR_PERSON_MS : HELD_MS);
}

export const TOO_LATE_WORDS = "It waited too long to still be true, so it was not sent. Write a new one if it is still needed.";
