/**
 * Who can take a visit, and in what order to ask (brief, section 11). Pure functions over facts already
 * read from the record, so the same rules run in the workflow, in the offer check and in a test.
 *
 * Filter: ready for work, not already asked for this visit, has the skills, works in the area, said they
 * can work then, not on time off, and not holding a job that overlaps or sits closer than the company's
 * time between jobs. Rank: has cleaned for this customer before, then the lighter day, then by name.
 * No distance is invented: travel is only the time the company keeps between jobs.
 */
import { localParts, overlaps, withinWeeklyWindows, type Span, type WeeklyWindow } from "../availability";
import type { CleanerStatus } from "../statuses";
import type { PayAnswer } from "./pay";

export type JobFacts = {
  span: Span;
  requiredSkills: string[];
  /** The property's postal code, upper case. */
  postalCode: string;
  timezone: string;
  travelBufferMinutes: number;
  /** Cleaners to ask first when they qualify: the cleaner the customer had, kept from a migration or set on the plan. Never a bypass of any check. */
  preferredCleanerIds?: string[];
  /**
   * The owner's callout rule asks for "someone who has cleaned that home before" first (lib/dispatch/coverRule.ts):
   * visits at this property rank above visits for the customer elsewhere. A preference only, never a bypass.
   */
  preferSameHome?: boolean;
  /** The building's own team (lib/commercial/facilities.ts): regulars are asked first, then backups. Never a bypass of any check. */
  siteTeam?: { regular: string[]; backup: string[] };
  /** An office or commercial site: two shifts there on one day need no travel time between them. */
  splitShifts?: boolean;
};

/** Why this cleaner was already ruled out for this visit at this time. */
export type Ended = "declined" | "expired" | "released" | "skipped" | "dropped" | "no_show" | "unreachable";

export type CleanerFacts = {
  id: string;
  name: string;
  status: CleanerStatus;
  skills: string[];
  serviceAreas: string[];
  windows: WeeklyWindow[];
  timeOff: Span[];
  /** Other jobs this cleaner has an offer on or has accepted. */
  held: (Span & { /** At this job's property: no time is needed to travel between them. */ samePlace?: boolean })[];
  /** Calendar events this cleaner is on (training, an inspection, a meeting…): they cannot be in two places. */
  events?: (Span & { kind: string })[];
  /** Requirements that block work and are not met for this job's service, by name (lib/cleaners/readiness.ts). */
  blockers?: string[];
  /** Why they take no work at all though their own engagement is active, finishing "<Name> …". */
  notTakingWork?: string | null;
  /** Dates the cleaner said they cannot work, outside their weekly pattern. */
  exceptionsOff?: Span[];
  /** Times the cleaner said they can work on a date, outside their weekly pattern. */
  extraAvailable?: Span[];
  endedForJob: Ended | null;
  /** A person kept a standing rule not to propose this cleaner for this customer (convex/approvalRules.ts). */
  avoidedForCustomer?: boolean;
  /** Visits for this customer the cleaner accepted before. */
  priorVisitsForCustomer: number;
  /** Of those, visits at this visit's property. */
  priorVisitsAtProperty?: number;
  pay: PayAnswer;
};

/** Which rules apply. Dispatch applies all of them. A person offering by hand may set some aside. */
export type Rules = { serviceArea: boolean; travelBuffer: boolean; ended: boolean; pay: boolean };
export const DISPATCH_RULES: Rules = { serviceArea: true, travelBuffer: true, ended: true, pay: true };

export type ExclusionCode =
  | "not_ready"
  | "requirements"
  | "date_exception"
  | "already_asked"
  | "standing_rule"
  | "missing_skill"
  | "outside_area"
  | "outside_hours"
  | "time_off"
  | "calendar_event"
  | "already_booked"
  | "too_close"
  | "no_pay";

/** `reason` finishes the sentence "<Name> …" or "This cleaner …". */
export type Exclusion = { code: ExclusionCode; reason: string; ended?: Ended };

const ENDED_WORDS: Record<Ended, string> = {
  declined: "already declined this visit",
  expired: "did not answer an earlier offer for this visit",
  released: "was released from this visit",
  skipped: "was passed over for this visit by a person",
  dropped: "said they cannot attend this visit",
  no_show: "did not arrive for this visit",
  unreachable: "could not be reached: the offer message for this visit was not delivered",
};

/** The first rule this cleaner fails for this job, or null when they can be asked. */
export function assess(cleaner: CleanerFacts, job: JobFacts, rules: Rules = DISPATCH_RULES): Exclusion | null {
  if (cleaner.status !== "ready") return { code: "not_ready", reason: "is not marked ready for work" };
  // Active is not eligible: every requirement for work must be met, the same readiness the Cleaners workspace shows.
  if (cleaner.notTakingWork) return { code: "not_ready", reason: cleaner.notTakingWork };
  if (cleaner.blockers && cleaner.blockers.length > 0) return { code: "requirements", reason: `has not met what is needed before work: ${cleaner.blockers.map((label) => label.toLowerCase()).join(", ")}` };
  if (rules.ended && cleaner.endedForJob) return { code: "already_asked", reason: ENDED_WORDS[cleaner.endedForJob], ended: cleaner.endedForJob };
  // Kept with the "already asked" rules: a person offering by hand may still choose this cleaner.
  if (rules.ended && cleaner.avoidedForCustomer) return { code: "standing_rule", reason: "is not proposed for this customer, by a standing rule you kept" };
  const missing = job.requiredSkills.filter((skill) => !cleaner.skills.includes(skill));
  if (missing.length > 0) return { code: "missing_skill", reason: `does not have a skill the job needs: ${missing.join(", ")}` };
  if (rules.serviceArea && !cleaner.serviceAreas.includes(job.postalCode)) {
    return { code: "outside_area", reason: cleaner.serviceAreas.length === 0 ? "has no service area set" : `does not work in ${job.postalCode}` };
  }
  const extra = (cleaner.extraAvailable ?? []).some((span) => span.startsAt <= job.span.startsAt && job.span.endsAt <= span.endsAt);
  if (!extra && !withinWeeklyWindows(cleaner.windows, job.span, job.timezone)) return { code: "outside_hours", reason: "has not said they can work at that time" };
  if ((cleaner.exceptionsOff ?? []).some((off) => overlaps(off, job.span))) return { code: "date_exception", reason: "said they cannot work that day" };
  if (cleaner.timeOff.some((off) => overlaps(off, job.span))) return { code: "time_off", reason: "has time off then" };
  const event = (cleaner.events ?? []).find((row) => overlaps(row, job.span));
  if (event?.kind === "jobber_visit") return { code: "calendar_event", reason: "is on a visit in Jobber then" };
  if (event) return { code: "calendar_event", reason: event.kind === "unavailable" ? "is marked unavailable on the Calendar then" : `is booked into ${event.kind === "inspection" ? "an inspection" : `a ${event.kind}`} on the Calendar then` };
  if (cleaner.held.some((other) => overlaps(other, job.span))) return { code: "already_booked", reason: "already has an offer or a job that overlaps this one" };
  if (rules.travelBuffer && job.travelBufferMinutes > 0) {
    const buffer = job.travelBufferMinutes * 60000;
    const padded = { startsAt: job.span.startsAt - buffer, endsAt: job.span.endsAt + buffer };
    if (cleaner.held.some((other) => !(job.splitShifts && other.samePlace) && overlaps(other, padded))) {
      return { code: "too_close", reason: `has another job within ${job.travelBufferMinutes} minutes of this one` };
    }
  }
  if (rules.pay && !cleaner.pay.ok) return { code: "no_pay", reason: cleaner.pay.reason };
  return null;
}

export type Candidate = {
  cleanerId: string;
  name: string;
  /** Why this cleaner fits, each finishing the sentence "<Name> …". */
  reasons: string[];
  priorVisitsForCustomer: number;
  /** Visits at this property, when the job ranks by the same home (JobFacts.preferSameHome). */
  priorVisitsAtProperty?: number;
  otherVisitsThatDay: number;
  pay: PayAnswer;
  /** The customer's preferred cleaner for this visit, asked first. */
  preferred?: boolean;
  /** Their place on the building's team. */
  siteRole?: "regular" | "backup";
};
export type Excluded = { cleanerId: string; name: string } & Exclusion;

function otherVisitsThatDay(cleaner: CleanerFacts, job: JobFacts): number {
  const day = localParts(job.span.startsAt, job.timezone).day;
  return cleaner.held.filter((other) => localParts(other.startsAt, job.timezone).day === day).length;
}

const times = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function fitReasons(cleaner: CleanerFacts, job: JobFacts, sameDay: number): string[] {
  const reasons = ["is free then", `works in ${job.postalCode}`];
  if (job.requiredSkills.length > 0) reasons.push("has the skills this visit needs");
  if (cleaner.priorVisitsForCustomer > 0) reasons.push(`has taken ${times(cleaner.priorVisitsForCustomer, "visit", "visits")} for this customer before`);
  reasons.push(sameDay === 0 ? "has no other visits that day" : `has ${times(sameDay, "other visit", "other visits")} that day`);
  return reasons;
}

/** Everyone who can be asked, best first, and everyone who cannot with the reason. */
export function rankCleaners(cleaners: CleanerFacts[], job: JobFacts, rules: Rules = DISPATCH_RULES): { candidates: Candidate[]; excluded: Excluded[] } {
  const candidates: Candidate[] = [];
  const excluded: Excluded[] = [];
  for (const cleaner of cleaners) {
    const exclusion = assess(cleaner, job, rules);
    if (exclusion) {
      excluded.push({ cleanerId: cleaner.id, name: cleaner.name, ...exclusion });
      continue;
    }
    const sameDay = otherVisitsThatDay(cleaner, job);
    const preferred = job.preferredCleanerIds?.includes(cleaner.id) ?? false;
    const siteRole = job.siteTeam?.regular.includes(cleaner.id) ? ("regular" as const) : job.siteTeam?.backup.includes(cleaner.id) ? ("backup" as const) : undefined;
    const atHome = job.preferSameHome ? (cleaner.priorVisitsAtProperty ?? 0) : 0;
    candidates.push({
      ...(preferred ? { preferred: true } : {}),
      ...(siteRole ? { siteRole } : {}),
      cleanerId: cleaner.id,
      name: cleaner.name,
      reasons: [...(siteRole ? [siteRole === "regular" ? "is on this building's regular crew" : "is a backup for this building"] : []), ...(preferred ? ["is this customer's usual cleaner"] : []), ...(atHome > 0 ? [`has cleaned this home ${times(atHome, "time", "times")}`] : []), ...fitReasons(cleaner, job, sameDay)],
      priorVisitsForCustomer: cleaner.priorVisitsForCustomer,
      ...(job.preferSameHome ? { priorVisitsAtProperty: atHome } : {}),
      otherVisitsThatDay: sameDay,
      pay: cleaner.pay,
    });
  }
  const site = (row: Candidate) => (row.siteRole === "regular" ? 2 : row.preferred ? 1 : 0);
  candidates.sort(
    (a, b) =>
      site(b) - site(a) ||
      Number(b.siteRole === "backup") - Number(a.siteRole === "backup") ||
      Number(b.preferred ?? false) - Number(a.preferred ?? false) ||
      (b.priorVisitsAtProperty ?? 0) - (a.priorVisitsAtProperty ?? 0) ||
      b.priorVisitsForCustomer - a.priorVisitsForCustomer ||
      a.otherVisitsThatDay - b.otherVisitsThatDay ||
      a.name.localeCompare(b.name) ||
      a.cleanerId.localeCompare(b.cleanerId),
  );
  excluded.sort((a, b) => a.name.localeCompare(b.name) || a.cleanerId.localeCompare(b.cleanerId));
  return { candidates, excluded };
}

/**
 * A staffing gap is when nobody has the capacity or the willingness. A cleaner ruled out only because
 * their pay is not set, or because a person passed them over, could still take the visit, so that is a
 * setup problem or a person's choice and Recruiter is not told there is a gap.
 */
export function isStaffingGap(excluded: Excluded[]): boolean {
  return !excluded.some((entry) => entry.code === "no_pay" || entry.code === "standing_rule" || entry.ended === "skipped");
}
