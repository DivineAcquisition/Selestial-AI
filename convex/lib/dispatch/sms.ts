/**
 * The words of every text Dispatch sends a cleaner. Each has one purpose and at most one link, names
 * the company, and says only what the record supports. "{link}" is filled in at the moment of sending.
 * An offer gives the area, never the street address: that comes after acceptance.
 */
import type { Doc } from "../../_generated/dataModel";
import { greetingName, knownFirstName } from "../greeting";
import { clock, dayName } from "../time";
import { money } from "./pay";
import type { TextKey } from "./policy";
import { composeText } from "./texts";

/** `zone` is set when the clock is the building's and not the company's (lib/commercial/facilities.ts atSiteClock), so the text names it. */
type Company = Pick<Doc<"companies">, "name" | "timezone"> & { zone?: string };
type Job = Pick<Doc<"jobs">, "startsAt" | "endsAt" | "serviceType" | "arrivalWindowMinutes" | "requiredCrew">;

const MINUTE = 60_000;

/** "Tue, Mar 2, arrive 10:00 AM to 10:30 AM" or "Tue, Mar 2 at 10:00 AM". An arrival window is never shown as one time. */
export function arrivalWords(job: Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes">, timezone: string): string {
  const day = dayName(job.startsAt, timezone);
  const width = job.arrivalWindowMinutes ?? 0;
  if (width <= 0) return `${day} at ${clock(job.startsAt, timezone)}`;
  return `${day}, arrive ${clock(job.startsAt, timezone)} to ${clock(job.startsAt + width * MINUTE, timezone)}`;
}

/**
 * What a person can send the client when their cleaner is late. It says who, and when: not why, which the client was
 * never told, and on a crew that it is one of them, not all of them.
 */
export function lateDraft(input: { client: string | undefined; company: string; cleaner: string; eta: string; crew?: number }): string {
  const name = knownFirstName(input.cleaner);
  const crew = input.crew ?? 1;
  const who = crew > 1 ? `${name ? `${name}, one` : "One"} of your ${crew} cleaners${name ? "," : ""} is` : name ? `${name}'s` : "Your cleaner's";
  return `Hi ${greetingName(input.client)}, it's ${input.company}. ${who} running late. ${crew > 1 ? "They should arrive" : "New arrival time is"} around ${input.eta}. Sorry about that!`;
}

/** What a person can send when the crew is at the door and can't get in. It assumes the best, and asks for a way in, never for a code. */
export function lockoutDraft(input: { client: string | undefined; company: string; cleaner: string }): string {
  return `Hi ${greetingName(input.client)}, it's ${input.company}. ${knownFirstName(input.cleaner) ?? "Your cleaner"}'s at the door but can't get in. Everything ok? Can you let them in, or give us a call?`;
}

/** "between 9:00 AM and 10:00 AM" or "at 9:00 AM", for a sentence to a client that names the day itself. */
export function arrivalSpoken(job: Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes">, timezone: string): string {
  const width = job.arrivalWindowMinutes ?? 0;
  return width > 0 ? `between ${clock(job.startsAt, timezone)} and ${clock(job.startsAt + width * MINUTE, timezone)}` : `at ${clock(job.startsAt, timezone)}`;
}

export function durationWords(job: Pick<Doc<"jobs">, "startsAt" | "endsAt">): string {
  const hours = Math.round(((job.endsAt - job.startsAt) / (60 * MINUTE)) * 10) / 10;
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** The length, and the day it ends when that is not the day it starts: an overnight shift always says so. */
export function lengthWords(job: Pick<Doc<"jobs">, "startsAt" | "endsAt">, timezone: string): string {
  const ends = dayName(job.endsAt, timezone);
  return ends === dayName(job.startsAt, timezone) || ends !== dayName(job.endsAt - 1, timezone) ? durationWords(job) : `${durationWords(job)}, ends ${ends} at ${clock(job.endsAt, timezone)}`;
}

export function roleWords(role: Doc<"assignments">["role"], crew: number): string {
  if (crew <= 1) return "Solo job";
  return role === "lead" ? `Lead of ${crew}` : `Support, crew of ${crew}`;
}

/** "about 4 mi from your other visit that day". An estimate from the straight line, and it says what from. */
export const milesWords = (miles: number) => `about ${miles < 1 ? "1" : Math.round(miles)} mi from your other visit that day`;

/** City and postal code. The street is not part of an offer. */
export function areaWords(property: Pick<Doc<"properties">, "address"> | null): string {
  return property ? `${property.address.city} ${property.address.postalCode}` : "area not on file";
}

const deadline = (at: number, timezone: string) => `${clock(at, timezone)} ${dayName(at, timezone)}`;
const arrives = (job: Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes">, company: Company) => `${arrivalWords(job, company.timezone)}${company.zone ? ` ${company.zone}` : ""}`;

export function offerSms(input: { company: Company; job: Job; property: Pick<Doc<"properties">, "address"> | null; assignment: Pick<Doc<"assignments">, "payCents" | "respondBy" | "role">; backup: boolean; moved?: boolean; /** The start they had accepted. */ movedFrom?: number; /** Straight-line miles from their nearest other visit that day, only when known. */ miles?: number | null }): string {
  const { company, job, assignment } = input;
  const crew = Math.max(1, job.requiredCrew ?? 1);
  return [
    `${company.name}: ${input.moved ? `the job you accepted${input.movedFrom !== undefined ? ` for ${arrives({ startsAt: input.movedFrom, arrivalWindowMinutes: job.arrivalWindowMinutes }, company)} has moved, so please don't go then. Confirm the new time` : " has moved. Please confirm the new time"}` : input.backup ? "cover needed" : "job offer"}.`,
    `${job.serviceType}, ${arrives(job, company)}, ${lengthWords(job, company.timezone)}.`,
    `${areaWords(input.property)}${input.miles != null ? `, ${milesWords(input.miles)}` : ""}. ${roleWords(assignment.role, crew)}.`,
    `Est. pay ${money(assignment.payCents)}.`,
    `Answer by ${deadline(assignment.respondBy, company.timezone)}: {link}`,
  ].join(" ");
}

export function confirmedSms(input: { company: Company; job: Job }): string {
  return `${input.company.name}: you're confirmed for ${arrives(input.job, input.company)}. Address, instructions, checklist and check-in are here: {link}`;
}

/** The office sent the crew's report back. The note itself is on the page, behind the link, not in the text. */
export function returnedSms(input: { company: Company }): string {
  return `${input.company.name}: your report for this visit was sent back with a note. Open it to see what needs correcting and report again: {link}`;
}

/** Says when the job is and where to check in. It never says the cleaner is on the way: nobody has confirmed that. */
export function reminderSms(input: Step): string {
  return stepSms("reminder", input);
}

/** `own` is the Owner's wording, checked when it was saved (texts.ts). Without it, Selestial's. */
type Step = { company: Company; job: Job; cleaner?: string; own?: string };

/** One of the texts an Owner may word: who it is from first, their words with the visit filled in, and the link last. */
function stepSms(key: TextKey, input: Step): string {
  const { company, job } = input;
  return composeText(key, input.own, company.name, { first_name: knownFirstName(input.cleaner) ?? "there", when: arrives(job, company), time: clock(job.startsAt, company.timezone), service: job.serviceType });
}

/** The day before: an accepted visit is still theirs whatever they answer, and whether or not they do. */
export function reconfirmSms(input: Step): string {
  return stepSms("reconfirm", input);
}

/** Shortly before the start. It asks; it never says they are on their way. */
export function departureSms(input: Step): string {
  return stepSms("departure", input);
}

export function beforePhotosSms(input: { company: Company; count: number }): string {
  const need = input.count > 0 ? ` (${input.count} needed)` : "";
  return `${input.company.name}: you're checked in. Please add your before photos${need} before you start: {link}`;
}

/** The checklist on its own, texted when the cleaner accepts: each item is ticked off on this page as the work is done. */
export function checklistSms(input: { company: Company; job: Job; items: number }): string {
  return `${input.company.name}: your checklist for ${arrives(input.job, input.company)} (${input.items} ${input.items === 1 ? "item" : "items"}). Tick each one off as you go: {link}`;
}

/** Before photos, texted shortly before arrival (or at check-in, whichever is first). */
export function beforePhotoLinkSms(input: { company: Company; count: number }): string {
  const need = input.count > 0 ? ` (${input.count} needed)` : "";
  return `${input.company.name}: when you arrive, add your before photos${need} here before you start: {link}`;
}

/** After photos, texted shortly before the visit is expected to finish. */
export function afterPhotosSms(input: { company: Company; count: number }): string {
  const need = input.count > 0 ? ` (${input.count} needed)` : "";
  return `${input.company.name}: almost done? Add your after photos${need} here, then report the job done: {link}`;
}

export function checkInNudgeSms(input: Step): string {
  return stepSms("checkInNudge", input);
}

export function withdrawnSms(input: { company: Company; job: Job }): string {
  return `${input.company.name}: the offer for ${arrives(input.job, input.company)} is no longer open. Nothing for you to do.`;
}

export function endedSms(input: { company: Company; job: Job }): string {
  return `${input.company.name}: you are no longer assigned to the job on ${arrives(input.job, input.company)}. Please don't travel to it. Your link for it has been closed.`;
}
