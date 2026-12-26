/**
 * The team's next seven days, one answer per person per day, for the week board (docs/cleaners/03-pages.md). It reads the
 * same records as "who is free": weekly hours, single dates, time away, and the visits people hold. Pure, so the board
 * and a test agree. A day someone gave no hours for is "off", never "free".
 */
import type { Span } from "../availability";
import type { Absence, Commitment } from "./attention";

export type DayState = "working" | "asked" | "free" | "away" | "clash" | "off";
export type DayAnswer = {
  state: DayState;
  /** The visits they hold or were offered that day, in order. */
  visits: { jobId: string; startsAt: number; endsAt: number; status: "offered" | "accepted" }[];
  /** The hours still open that day: what they gave, less time away and the visits above. */
  open: Span[];
  /** Why a visit clashes, in words. */
  clash: { jobId: string; startsAt: number; endsAt: number; label: string; reason: string } | null;
};

/** `spans` joined where they touch, less everything in `taken`. */
export function openHours(spans: Span[], taken: Span[]): Span[] {
  const joined: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.startsAt - b.startsAt)) {
    const last = joined.at(-1);
    if (last && span.startsAt <= last.endsAt) last.endsAt = Math.max(last.endsAt, span.endsAt);
    else joined.push({ startsAt: span.startsAt, endsAt: span.endsAt });
  }
  return taken.reduce<Span[]>(
    (left, cut) =>
      left.flatMap((span) => {
        if (cut.endsAt <= span.startsAt || cut.startsAt >= span.endsAt) return [span];
        return [
          { startsAt: span.startsAt, endsAt: cut.startsAt },
          { startsAt: cut.endsAt, endsAt: span.endsAt },
        ].filter((part) => part.endsAt > part.startsAt);
      }),
    joined,
  );
}

/** One person's one day. A visit belongs to the day it starts on, so overnight work is on the evening it begins. */
export function dayAnswer(input: { day: Span; hours: Span[]; extraAvailable: Span[]; absences: Absence[]; held: Commitment[]; conflicts: { commitment: Commitment; reason: string }[] }): DayAnswer {
  const { day } = input;
  const within = (at: number) => at >= day.startsAt && at < day.endsAt;
  const held = input.held.filter((row) => within(row.startsAt)).sort((a, b) => a.startsAt - b.startsAt);
  const given = [...input.hours, ...input.extraAvailable.map((span) => ({ startsAt: Math.max(span.startsAt, day.startsAt), endsAt: Math.min(span.endsAt, day.endsAt) })).filter((span) => span.endsAt > span.startsAt)];
  const away = input.absences.map((row) => row.span).filter((span) => span.startsAt < day.endsAt && span.endsAt > day.startsAt);
  const present = openHours(given, away);
  const conflict = input.conflicts.find((row) => within(row.commitment.startsAt)) ?? null;
  const state: DayState = conflict ? "clash" : held.some((row) => row.status === "accepted") ? "working" : held.length > 0 ? "asked" : present.length > 0 ? "free" : away.length > 0 ? "away" : "off";
  return {
    state,
    visits: held.map((row) => ({ jobId: row.jobId, startsAt: row.startsAt, endsAt: row.endsAt, status: row.status })),
    open: openHours(present, held),
    clash: conflict ? { jobId: conflict.commitment.jobId, startsAt: conflict.commitment.startsAt, endsAt: conflict.commitment.endsAt, label: conflict.commitment.label, reason: conflict.reason } : null,
  };
}
