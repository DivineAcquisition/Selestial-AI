/**
 * One clock for a missing check-in. Every step after an arrival window (asking the cleaner, telling a person, a
 * no-show) and everything that says when a step is due (tasks, message keys, countdowns, approval previews, the audit
 * trail) reads its times here, so no two of them can disagree. Pure: convex/lib/dispatch/arrival.test.ts.
 *
 * The clock starts at the later of the arrival window's end and the latest ETA given for this assignment. Someone who took
 * the visit after its window had closed was not late before they were on it: their clock starts when they accepted. The
 * original window never moves: `windowEndsAt` is what the customer was told, and is what "waiting since" is counted from.
 *
 * A step that ran late moves the ones after it. If the cleaner could only be asked at 11:30, they still get the whole
 * wait the Owner set between being asked and a no-show, however long Dispatch was paused or the texts were down.
 */
import type { Doc } from "../../_generated/dataModel";
import type { DispatchPolicy } from "./policy";

const MINUTE = 60_000;

/** The latest moment the customer was told to expect someone: the end of the arrival window, not its start. */
export function arrivalEndsAt(job: Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes">): number {
  return job.startsAt + (job.arrivalWindowMinutes ?? 0) * MINUTE;
}

type Waits = Pick<DispatchPolicy, "contactAfterMinutes" | "alertAfterMinutes" | "noShowAfterMinutes">;
type Arriving = Pick<Doc<"assignments">, "late" | "contact" | "respondedAt">;

export type ArrivalClock = {
  /** The end of the original arrival window. An ETA never moves it. */
  windowEndsAt: number;
  /** The latest ETA given for this assignment, or null. */
  etaAt: number | null;
  /** The latest of the two and when they took the visit: when the cleaner is overdue. */
  deadlineAt: number;
  contactAt: number;
  alertAt: number;
  /** The earliest a no-show can be declared by Dispatch, or suggested to a person. */
  noShowAt: number;
  /** A step ran later than the Owner's waits, so the ones after it moved. */
  moved: boolean;
};

/** Sweeps run on the minute, give or take a second. A step that ran at 11:13:07 counts from 11:13. */
const minuteOf = (at: number) => Math.floor(at / MINUTE) * MINUTE;

/**
 * The clock for one accepted assignment. `now` is given to say what would happen from here: a cleaner nobody could ask
 * yet is counted as asked now at the earliest, so a screen never counts down to a no-show that cannot happen.
 */
export function arrivalClock(job: Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes">, assignment: Arriving, waits: Waits, now?: number): ArrivalClock {
  const windowEndsAt = arrivalEndsAt(job);
  const etaAt = assignment.late && Number.isFinite(assignment.late.etaAt) ? assignment.late.etaAt : null;
  const deadlineAt = Math.max(windowEndsAt, etaAt ?? windowEndsAt, assignment.respondedAt !== undefined ? minuteOf(assignment.respondedAt) : windowEndsAt);
  const due = (minutes: number) => deadlineAt + minutes * MINUTE;
  const contactAt = due(waits.contactAfterMinutes);
  const contacted = assignment.contact?.contactedAt;
  const asked = contacted !== undefined ? minuteOf(contacted) : now !== undefined && now > contactAt ? minuteOf(now) : contactAt;
  const alertAt = Math.max(due(waits.alertAfterMinutes), asked + (waits.alertAfterMinutes - waits.contactAfterMinutes) * MINUTE);
  // An alert raised before the cleaner was asked was about not being able to ask. The wait after asking starts over.
  const told = contacted !== undefined && assignment.contact?.alertedAt !== undefined && assignment.contact.alertedAt >= contacted ? minuteOf(assignment.contact.alertedAt) : alertAt;
  const noShowAt = Math.max(due(waits.noShowAfterMinutes), asked + (waits.noShowAfterMinutes - waits.contactAfterMinutes) * MINUTE, told + (waits.noShowAfterMinutes - waits.alertAfterMinutes) * MINUTE);
  return { windowEndsAt, etaAt, deadlineAt, contactAt, alertAt, noShowAt, moved: alertAt > due(waits.alertAfterMinutes) || noShowAt > due(waits.noShowAfterMinutes) };
}

/** What the clock started from, to finish "40 minutes after …" and "since …". `clockOf` says a time, where it is worth saying. */
export function startedFrom(clock: Pick<ArrivalClock, "deadlineAt" | "windowEndsAt" | "etaAt">, clockOf: (at: number) => string): string {
  if (clock.deadlineAt === clock.windowEndsAt) return "the arrival window closed";
  return clock.deadlineAt === clock.etaAt ? `the ETA they gave (${clockOf(clock.etaAt)})` : `they took the visit (${clockOf(clock.deadlineAt)})`;
}

/** Names the question one cycle asks. A new ETA starts a new cycle, so an old text can never stand in for its answer. */
export const nudgeKey = (assignmentId: string, clock: Pick<ArrivalClock, "deadlineAt">) => `check_in_nudge:${assignmentId}:${clock.deadlineAt}`;

/** Whether a text, or a retry of it, belongs to the cycle the assignment is in now. */
export const inCycle = (dedupeKey: string, assignmentId: string, clock: Pick<ArrivalClock, "deadlineAt">) => {
  const key = nudgeKey(assignmentId, clock);
  return dedupeKey === key || dedupeKey.startsWith(`${key}:`);
};

/** Whether two ETAs are the same news: said twice, or a form sent twice. */
export const sameEta = (a: number, b: number) => Math.abs(a - b) < MINUTE;

/**
 * Where asking a cleaner about a missing check-in stands. Handing a text over and its arriving are different facts, and
 * neither is claimed for a text that is waiting, held, refused or lost.
 */
export type AskState = "not_due" | "due" | "awaiting_review" | "queued" | "held" | "sent" | "delivered" | "failed" | "unknown" | "blocked" | "not_needed";

type Text = Pick<Doc<"messages">, "status" | "problem"> | null;

export function askState(input: { clock: ArrivalClock; now: number; checkedIn: boolean; text: Text; awaitingReview: boolean; skipped: boolean; blocked: string | null }): { state: AskState; why: string | null } {
  if (input.checkedIn) return { state: "not_needed", why: null };
  const why = input.text?.problem ?? null;
  switch (input.text?.status) {
    case "delivered":
      return { state: "delivered", why: null };
    case "sent":
      return { state: "sent", why: null };
    case "queued":
    case "sending":
      return { state: "queued", why };
    case "held":
      return { state: "held", why };
    case "failed":
      return { state: "failed", why };
    case "unconfirmed":
      return { state: "unknown", why: why ?? "Nobody knows whether the text went." };
    default:
      break;
  }
  if (input.now < input.clock.contactAt) return { state: "not_due", why: null };
  if (input.awaitingReview) return { state: "awaiting_review", why: null };
  if (input.skipped) return { state: "blocked", why: "A person decided not to ask them." };
  if (input.blocked) return { state: "blocked", why: input.blocked };
  // Refused by the sending policy or never planned for want of a number.
  if (input.text) return { state: "blocked", why };
  return { state: "due", why: null };
}

/** Only a text the provider took counts as having asked. Waiting, held, refused, failed and unknown never do. */
export const reachedBy = (text: Text): boolean => text !== null && (text.status === "sent" || text.status === "delivered");
