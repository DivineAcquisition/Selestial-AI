/**
 * What one visit's cleaners, the office and the customer hear under a set of rules, and when, worked out without
 * sending anything. The Playbook's preview, its examples and its message counts all read it. The times come from the
 * same rules the live sweep uses (arrival.ts, residential.ts, focusLinks.ts), so an example never shows a step at a time
 * it would not run.
 *
 * Pure, over an example visit or a real one's facts. It says what would be sent; it proves nothing was.
 */
import type { Doc } from "../../_generated/dataModel";
import { arrivalClock, arrivalEndsAt } from "./arrival";
import { expectedFinish, PHOTO_LEAD_MINUTES } from "./focusLinks";
import { dispatchPolicy, type DispatchPolicy } from "./policy";
import { elapsed, type PlaybookStep } from "./residential";
import type { DispatchSettings } from "./settings";

const MINUTE = 60_000;

export type ExampleVisit = { startsAt: number; endsAt: number; arrivalWindowMinutes?: number; checklist: boolean };
/** One cleaner in the example, and what they do. */
export type ExampleCleaner = {
  name: string;
  offeredAt: number;
  acceptedAt: number;
  backup?: boolean;
  /** Answers the day-before question. Absent: they do not answer. */
  reconfirmedAt?: number;
  departedAt?: number;
  /** An ETA past the arrival window, said at `at`. */
  late?: { at: number; etaAt: number };
  checkedInAt?: number;
  /** Says they cannot come. */
  droppedAt?: number;
};

/**
 * goes: a text that is sent. if_needed: sent or raised only if nothing was heard by then. records: something a cleaner or
 * a person does. skipped: not sent, and why. office: a person is told.
 */
export type EntryState = "goes" | "if_needed" | "records" | "skipped" | "office";
export type Entry = { at: number; to: "cleaner" | "office" | "customer"; name: string | null; step: string; title: string; detail: string; state: EntryState };

type Rules = { settings: Pick<DispatchSettings, "offerWindowMinutes">; policy: DispatchPolicy };

const wantsBefore = (policy: DispatchPolicy) => policy.beforePhotosRequired > 0 || policy.sendBeforePhotoLink;
const wantsAfter = (policy: DispatchPolicy) => policy.afterPhotosRequired > 0 || policy.sendAfterPhotoLink;

/** Everything one cleaner's part of the visit would bring, in order. */
export function timelineFor(visit: ExampleVisit, cleaner: ExampleCleaner, { settings, policy }: Rules): Entry[] {
  const out: Entry[] = [];
  const { name } = cleaner;
  const text = (at: number, step: string, title: string, detail: string, state: EntryState = "goes") => out.push({ at, to: "cleaner", name, step, title, detail, state });
  const office = (at: number, step: string, title: string, detail: string, state: EntryState = "office") => out.push({ at, to: "office", name, step, title, detail, state });
  const says = (at: number, step: string, title: string, detail: string) => out.push({ at, to: "office", name, step, title, detail, state: "records" });
  const lead = (minutes: number) => visit.startsAt - minutes * MINUTE;

  const window = cleaner.backup ? policy.backupOfferWindowMinutes : settings.offerWindowMinutes;
  text(cleaner.offeredAt, "offer", cleaner.backup ? "Cover offer" : "Job offer", `${window} minutes to answer, then the next cleaner is asked.`);
  says(cleaner.acceptedAt, "accepted", `${name} accepts`, "Only an acceptance counts as covered.");
  text(cleaner.acceptedAt, "confirmed", "Confirmation", "Their job link, with the address and the way in behind it.");

  const missed = (dueAt: number) => policy.skipElapsed && cleaner.acceptedAt > dueAt;
  const gone = (at: number) => cleaner.droppedAt !== undefined && at >= cleaner.droppedAt;
  const late = "Its time had passed when they took the visit, so the confirmation is the only text.";
  const answeredBy = (at: number, ...times: (number | undefined)[]) => times.some((time) => time !== undefined && time <= at);
  const step = (dueAt: number, key: string, title: string, detail: string, heard: string | null) => {
    if (gone(dueAt)) return;
    if (missed(dueAt)) text(dueAt, key, title, late, "skipped");
    else if (heard) text(dueAt, key, title, heard, "skipped");
    else text(dueAt, key, title, detail);
  };

  if (visit.checklist) {
    if (missed(lead(policy.reminderLeadMinutes))) text(cleaner.acceptedAt, "checklist", "Checklist link", "The job link they just got opens the checklist too.", "skipped");
    else text(cleaner.acceptedAt, "checklist", "Checklist link", "Once, when the visit has a checklist.");
  }
  if (cleaner.reconfirmedAt !== undefined) says(cleaner.reconfirmedAt, "reconfirmed", `${name} says they're still coming`, "Recorded apart from the acceptance.");
  if (policy.reconfirmLeadMinutes > 0) step(lead(policy.reconfirmLeadMinutes), "reconfirm", "Still coming?", "No answer is shown to you. It never takes them off the visit.", answeredBy(lead(policy.reconfirmLeadMinutes), cleaner.departedAt, cleaner.late?.at) ? "They had already said." : null);
  if (policy.reminderEnabled) step(lead(policy.reminderLeadMinutes), "reminder", "Job reminder", "Their job link: directions, the way in and running late.", answeredBy(lead(policy.reminderLeadMinutes), cleaner.checkedInAt) ? "They had already checked in." : null);
  if (policy.departureLeadMinutes > 0) step(lead(policy.departureLeadMinutes), "departure", "On your way?", "On my way, running late, or can't attend.", answeredBy(lead(policy.departureLeadMinutes), cleaner.departedAt, cleaner.late?.at, cleaner.checkedInAt) ? "They had already said." : null);
  if (cleaner.departedAt !== undefined) says(cleaner.departedAt, "departed", `${name} says they're on the way`, "Nothing is said about anyone else on the crew.");
  const flagAt = lead(policy.departureFlagMinutes);
  // Someone who was never asked isn't silent, so nothing is raised about them.
  if (policy.departureFlagMinutes > 0 && !gone(flagAt) && !missed(flagAt) && !(policy.departureLeadMinutes > 0 && missed(lead(policy.departureLeadMinutes)))) {
    const heard = answeredBy(flagAt, cleaner.departedAt, cleaner.late?.at, cleaner.checkedInAt);
    office(flagAt, "departure_flag", "No word they've left", heard ? "They had said, so nothing is raised." : "Shown on Live Jobs. No second text, and not a no-show.", heard ? "skipped" : "if_needed");
  }
  if (cleaner.droppedAt !== undefined) {
    says(cleaner.droppedAt, "dropped", `${name} says they can't come`, "Their links close at once and cover starts.");
    return out;
  }
  if (cleaner.late) {
    const past = cleaner.late.etaAt > arrivalEndsAt(visit);
    says(cleaner.late.at, "eta", `${name} sends a new ETA`, "Every step for a missing check-in now counts from it.");
    if (past) out.push({ at: cleaner.late.at, to: "customer", name, step: "customer_delay", title: "Update for the customer, drafted", detail: "Care has it, naming only this cleaner. A person sends it.", state: "office" });
  }

  const beforeAt = lead(PHOTO_LEAD_MINUTES);
  if (wantsBefore(policy)) {
    const early = answeredBy(beforeAt, cleaner.checkedInAt);
    if (early || missed(beforeAt)) text(cleaner.checkedInAt ?? visit.startsAt, "before_photos", "Before photos", "Sent when they check in.");
    else text(beforeAt, "before_photos", "Before photos", policy.beforePhotosRequired > 0 ? `${policy.beforePhotosRequired} required.` : "Optional.");
  }

  const steps = arrivalClock(visit, { late: cleaner.late ? { reportedAt: cleaner.late.at, etaAt: cleaner.late.etaAt } : undefined }, policy);
  const from = steps.deadlineAt > steps.windowEndsAt ? "their ETA" : "the arrival window";
  const arrived = (at: number) => answeredBy(at, cleaner.checkedInAt);
  if (!arrived(steps.contactAt)) text(steps.contactAt, "missing_check_in", "Where are you?", `${policy.contactAfterMinutes} minutes after ${from}, only with no check-in.`, "if_needed");
  if (!arrived(steps.alertAt)) office(steps.alertAt, "alert", "You're told to call", `${policy.alertAfterMinutes} minutes after ${from}, only with no check-in.`, "if_needed");
  if (!arrived(steps.noShowAt)) office(steps.noShowAt, "no_show", "A no-show can be confirmed", `${policy.noShowAfterMinutes} minutes after ${from}, once they were asked. A person decides unless you allowed Dispatch to.`, "if_needed");
  if (cleaner.checkedInAt !== undefined) says(cleaner.checkedInAt, "checked_in", `${name} checks in`, "Every question to them stops. The checklist and photos open.");

  const finish = cleaner.checkedInAt !== undefined ? cleaner.checkedInAt + (visit.endsAt - visit.startsAt) : visit.endsAt;
  if (wantsAfter(policy)) text(finish - PHOTO_LEAD_MINUTES * MINUTE, "after_photos", "After photos", `${policy.afterPhotosRequired > 0 ? `${policy.afterPhotosRequired} required.` : "Optional."} Counted from their own check-in.`);
  return out;
}

/** What Dispatch does next about one accepted cleaner, and exactly when. Null when nothing more is planned for them. */
export type NextStep = { at: number; key: "reconfirm" | "reminder" | "departure" | "departure_flag" | "before_photos" | "missing_check_in" | "alert" | "no_show" | "after_photos"; words: string };

/**
 * Read from the same times the sweep runs on, for the assignment as it is now: what they already said, and what was
 * skipped because it had passed before they took the visit, are left out. Whether it may go (a pause, an approval) is
 * for the caller to say beside it.
 */
export function nextStepFor(company: Pick<Doc<"companies">, "dispatchPolicy" | "residentialPlaybook">, job: Pick<Doc<"jobs">, "startsAt" | "endsAt" | "arrivalWindowMinutes" | "status">, assignment: Doc<"assignments">, now: number): NextStep | null {
  if (job.status !== "scheduled" && job.status !== "in_progress") return null;
  const policy = dispatchPolicy(company);
  const steps: NextStep[] = [];
  if (assignment.checkIn) {
    if (!assignment.completion && wantsAfter(policy)) steps.push({ at: expectedFinish(job, assignment) - PHOTO_LEAD_MINUTES * MINUTE, key: "after_photos", words: "Dispatch texts the after-photos link" });
  } else {
    const lead = (minutes: number) => job.startsAt - minutes * MINUTE;
    const heard = assignment.departed !== undefined || assignment.late !== undefined;
    const due = (at: number, step: PlaybookStep | null) => !elapsed(company, assignment, step, at);
    const [reconfirm, reminder, departure, flag] = [lead(policy.reconfirmLeadMinutes), lead(policy.reminderLeadMinutes), lead(policy.departureLeadMinutes), lead(policy.departureFlagMinutes)];
    if (policy.reconfirmLeadMinutes > 0 && !assignment.reconfirmed && !heard && due(reconfirm, "reconfirm")) steps.push({ at: reconfirm, key: "reconfirm", words: "Dispatch asks if they're still coming" });
    if (policy.reminderEnabled && assignment.reminderQueuedAt === undefined && due(reminder, "reminder")) steps.push({ at: reminder, key: "reminder", words: "Dispatch texts the reminder" });
    if (policy.departureLeadMinutes > 0 && !heard && due(departure, "departure")) steps.push({ at: departure, key: "departure", words: "Dispatch asks if they're on their way" });
    if (policy.departureFlagMinutes > 0 && !heard && assignment.departureFlaggedAt === undefined && (policy.departureLeadMinutes === 0 || due(departure, "departure"))) steps.push({ at: flag, key: "departure_flag", words: "You're told if they haven't said they left" });
    if (wantsBefore(policy) && due(lead(PHOTO_LEAD_MINUTES), null)) steps.push({ at: lead(PHOTO_LEAD_MINUTES), key: "before_photos", words: "Dispatch texts the before-photos link" });
    const clock = arrivalClock(job, assignment, policy, now);
    const asked = assignment.contact?.contactedAt !== undefined;
    if (!asked) steps.push({ at: clock.contactAt, key: "missing_check_in", words: "Dispatch asks where they are if there's no check-in" });
    if (assignment.contact?.alertedAt === undefined) steps.push({ at: clock.alertAt, key: "alert", words: "You're told to call if there's still no check-in" });
    if (assignment.contact?.stage !== "no_show_suspected") steps.push({ at: clock.noShowAt, key: "no_show", words: "A no-show can be decided if there's still no check-in" });
  }
  return steps.filter((step) => step.at > now).sort((a, b) => a.at - b.at)[0] ?? null;
}

const ORDER: Record<Entry["state"], number> = { records: 0, goes: 1, office: 2, skipped: 3, if_needed: 4 };

export function timeline(visit: ExampleVisit, crew: ExampleCleaner[], rules: Rules): Entry[] {
  const out = crew.flatMap((cleaner) => timelineFor(visit, cleaner, rules));
  const last = Math.max(...crew.filter((row) => row.droppedAt === undefined).map((row) => (row.checkedInAt ?? visit.startsAt) + (visit.endsAt - visit.startsAt)));
  out.push({ at: last, to: "office", name: null, step: "done", title: "Work reported done", detail: "Missing checklist items or photos are named first. Quality reviews it. Nothing is paid.", state: "records" });
  return out.sort((a, b) => a.at - b.at || ORDER[a.state] - ORDER[b.state] || (a.name ?? "").localeCompare(b.name ?? ""));
}

/** Texts one cleaner gets for one visit: when it goes to plan, and when they answer nothing and never check in. */
export function textCounts(startsAt: number, rules: Rules, checklist: boolean): { usual: number; most: number } {
  const [plan] = examples(startsAt, rules, checklist);
  const booked = startsAt - 3 * 24 * 60 * MINUTE;
  const silent = timelineFor({ startsAt, endsAt: startsAt + 2 * 60 * MINUTE, checklist }, { name: "Alex", offeredAt: booked, acceptedAt: booked }, rules);
  const texts = (entries: Entry[], states: EntryState[]) => entries.filter((entry) => entry.to === "cleaner" && states.includes(entry.state)).length;
  return { usual: texts(plan!.entries.filter((entry) => entry.name === "Alex"), ["goes"]), most: texts(silent, ["goes", "if_needed"]) };
}

/** Three examples the Playbook shows: a visit that goes to plan, one cleaner's ETA changing, and a cleaner replaced that morning. */
export function examples(startsAt: number, rules: Rules, checklist: boolean): { key: "plan" | "eta" | "replaced"; title: string; entries: Entry[] }[] {
  const visit: ExampleVisit = { startsAt, endsAt: startsAt + 2 * 60 * MINUTE, checklist };
  const booked = startsAt - 3 * 24 * 60 * MINUTE;
  const at = (minutes: number) => startsAt + minutes * MINUTE;
  // Nobody is shown telling Dispatch something these rules never ask for.
  const leaves = (minutes: number) => (rules.policy.departureLeadMinutes > 0 ? at(minutes) : undefined);
  const reconfirmedAt = rules.policy.reconfirmLeadMinutes > 0 ? at(-rules.policy.reconfirmLeadMinutes + 25) : undefined;
  const alex: ExampleCleaner = { name: "Alex", offeredAt: booked, acceptedAt: booked + 6 * MINUTE, reconfirmedAt, departedAt: leaves(-24), checkedInAt: at(-2) };
  const sam: ExampleCleaner = { name: "Sam", offeredAt: booked, acceptedAt: booked + 11 * MINUTE, reconfirmedAt, departedAt: leaves(-20), checkedInAt: at(-1) };
  const offered = at(-75);
  return [
    { key: "plan", title: "Two cleaners, both on time", entries: timeline(visit, [alex, sam], rules) },
    { key: "eta", title: "Sam is running late", entries: timeline(visit, [alex, { ...sam, departedAt: undefined, late: { at: at(-10), etaAt: at(25) }, checkedInAt: at(24) }], rules) },
    { key: "replaced", title: "Sam can't come, and Jo covers", entries: timeline(visit, [alex, { ...sam, departedAt: undefined, checkedInAt: undefined, droppedAt: offered }, { name: "Jo", backup: true, offeredAt: offered, acceptedAt: at(-68), departedAt: leaves(-22), checkedInAt: at(-1) }], rules) },
  ];
}
