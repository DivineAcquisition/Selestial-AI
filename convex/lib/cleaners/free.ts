/**
 * Who is free for a window of time, read from the same records Dispatch uses: weekly hours, single dates,
 * time away, work already held, and what the Calendar or Jobber has them on. Free is not ready: each answer
 * also says whether they can be offered work at all, and what stops them if not. The directory's "free at a
 * time", Chat and the office's bookings (lib/sales/capacity.ts) all read this.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { availabilityFor, type Span } from "../availability";
import { calendarEventsAround, cleanerEvents } from "../dispatch/facts";
import { cleanerJobberSpans, jobberVisitsAround } from "../jobber/busy";
import { startOfLocalDay } from "../time";
import { companyCleaners, companyFacts, readinessOf } from "./records";
import { commitmentsBetween, companyTime } from "./schedule";

const DAY = 86_400_000;

export const FREE_REASON_WORDS = {
  outside_hours: "has not said they can work then",
  time_off: "has time away then",
  already_booked: "already has work then",
  exception: "said they cannot work that day",
  not_active: "is not active",
  calendar_event: "is on something else on the Calendar then",
} as const;

export type FreeAnswer = { cleanerId: Id<"cleaners">; name: string; available: boolean; reason: string | null; ready: boolean; notReady: string[] };

/** Everything about the team that decides who is free between two instants. Read once, it answers for any time in between. */
export type Team = Awaited<ReturnType<typeof teamBetween>>;
export async function teamBetween(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, from: number, to: number, jobberVisits?: number) {
  const cleaners = await companyCleaners(ctx, company._id);
  const facts = await companyFacts(ctx, company);
  const commitments = await commitmentsBetween(ctx, company, startOfLocalDay(from, company.timezone) - DAY, to + DAY, "later");
  const time = await companyTime(ctx, company, from - DAY);
  // A training session, an inspection or a Jobber visit takes a cleaner's time too: Dispatch won't ask them then.
  const events = await calendarEventsAround(ctx, { companyId: company._id, startsAt: from, endsAt: to });
  const jobber = await jobberVisitsAround(ctx, company._id, from, to, jobberVisits);
  return { cleaners, facts, commitments, time, events, jobber: jobber.visits, jobberCut: jobber.limited };
}

/** `keepMinutes`: the time kept between two jobs, when the answer is for a visit Dispatch will have to staff. */
export async function whoIsFree(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, span: Span, keepMinutes = 0): Promise<FreeAnswer[]> {
  return freeAt(await teamBetween(ctx, company, span.startsAt, span.endsAt), company, span, keepMinutes);
}

/** The same for one time inside what was read. */
export function freeAt({ cleaners, facts, commitments, time, events, jobber }: Team, company: Doc<"companies">, span: Span, keepMinutes = 0): FreeAnswer[] {
  const keep = keepMinutes * 60_000;
  return cleaners.map((cleaner) => {
    const readiness = readinessOf(cleaner, facts, company, span.startsAt);
    const base = { cleanerId: cleaner._id, name: cleaner.name, ready: readiness.eligible, notReady: readiness.blockers.map((view) => view.label) };
    const windows = (facts.windows.get(cleaner._id) ?? []).map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: row.endMinute }));
    const own = time.get(cleaner._id) ?? { absences: [], extraAvailable: [] };
    const held = (commitments.get(cleaner._id) ?? []).map((row) => ({ startsAt: row.startsAt - keep, endsAt: row.endsAt + keep }));
    if (cleaner.status !== "ready") return { ...base, available: false, reason: FREE_REASON_WORDS.not_active };
    if (own.absences.some((row) => row.kind === "exception" && row.span.startsAt < span.endsAt && span.startsAt < row.span.endsAt)) return { ...base, available: false, reason: FREE_REASON_WORDS.exception };
    if ([...cleanerEvents(events, cleaner._id), ...cleanerJobberSpans(jobber, cleaner._id)].some((row) => row.startsAt < span.endsAt && span.startsAt < row.endsAt)) return { ...base, available: false, reason: FREE_REASON_WORDS.calendar_event };
    const extra = own.extraAvailable.some((row) => row.startsAt <= span.startsAt && span.endsAt <= row.endsAt);
    const answer = availabilityFor({ windows: extra ? [] : windows, timeOff: own.absences.filter((row) => row.kind === "time_off").map((row) => row.span), booked: held, span, timezone: company.timezone });
    if (extra && !answer.available && answer.reason === "outside_hours") {
      // Hours aside, the rest still holds: time away booked after the extra date wins over it (platform review P3-053: the
      // check stopped at "outside hours", so a cleaner on vacation read as free).
      const overlaps = (row: Span) => row.startsAt < span.endsAt && span.startsAt < row.endsAt;
      if (own.absences.some((row) => row.kind === "time_off" && overlaps(row.span))) return { ...base, available: false, reason: FREE_REASON_WORDS.time_off };
      const booked = held.some(overlaps);
      return booked ? { ...base, available: false, reason: FREE_REASON_WORDS.already_booked } : { ...base, available: true, reason: null };
    }
    return answer.available ? { ...base, available: true, reason: null } : { ...base, available: false, reason: FREE_REASON_WORDS[answer.reason] };
  });
}
