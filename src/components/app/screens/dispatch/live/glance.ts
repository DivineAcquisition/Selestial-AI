/**
 * What one visit says at a glance on Live Jobs, without React: the state in a few words, who is here and who is
 * expected, what needs attention, the next step with who does it and when, and the line of what happened and what is
 * expected. Everything is read from the server's own facts (convex/fieldOps.ts); nothing is worked out that they do not
 * say. Accepting is not arriving, a finished checklist is not a finished visit, and the booked time is never an ETA.
 */
import type { FunctionReturnType } from "convex/server";

import { whenLabel, localDate, clock } from "@/lib/app/format";

import type { api } from "../../../../../../convex/_generated/api";
import type { Said } from "../../../../../../convex/lib/field/history";
import { OWNER_WORDS, type Owner } from "./logic";

export type VisitData = FunctionReturnType<typeof api.fieldOps.visit>;
/** A visit as the day's list has it. The drawer's own row is the same facts, a moment fresher. */
export type Row = VisitData["row"];
export type Member = Row["crew"][number];
export type Tab = "visit" | "progress" | "quality" | "activity";

export const firstName = (name: string) => name.split(" ")[0]!;
/** A time today as a clock time, and any other day with the day. */
export const timeOf = (at: number, now: number, timezone: string) => (localDate(at, timezone) === localDate(now, timezone) ? clock(at, timezone) : whenLabel(at, now, timezone));
const list = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

// ── Each cleaner ────────────────────────────────────────────────────────────────────────────────────

export type Presence = { kind: "here" | "done" | "coming" | "missing" | "later"; words: string; note: string | null };

/** Where one accepted cleaner stands, from the record only. */
export function presence(member: Member, row: Pick<Row, "startsAt" | "arrivalEndsAt">, now: number, timezone: string): Presence {
  const at = (time: number) => timeOf(time, now, timezone);
  if (member.completion) return { kind: "done", words: `Submitted ${at(member.completion.submittedAt)}`, note: member.completion.incomplete ? "With work left unfinished" : member.checkedInAt !== null ? `Checked in ${at(member.checkedInAt)}` : null };
  if (member.checkedInAt !== null) return { kind: "here", words: "On site", note: `Checked in ${at(member.checkedInAt)}` };
  const reason = member.late?.reason ? `: “${member.late.reason}”` : "";
  switch (member.arrival) {
    case "late_with_eta":
      return { kind: "coming", words: `Expected ${at(member.late!.etaAt)}`, note: `Running late${reason}` };
    case "no_show_suspected":
      return { kind: "missing", words: "Possible no-show", note: "A person decides" };
    case "operator_alerted":
      return { kind: "missing", words: "No check-in", note: "Call them" };
    case "cleaner_asked":
      return { kind: "missing", words: "No check-in", note: member.steps?.askedAt ? `Asked at ${at(member.steps.askedAt)}` : "Asked where they are" };
    case "not_checked_in":
      return { kind: "missing", words: "No check-in", note: `The window ended at ${at(row.arrivalEndsAt)}` };
    default:
      break;
  }
  // Their own ETA has gone by and nobody has heard since.
  if (member.late && now >= member.late.etaAt) return { kind: "missing", words: "No check-in", note: `Their ETA was ${at(member.late.etaAt)}` };
  if (member.departed) return { kind: "coming", words: "On the way", note: member.departed.etaAt ? `They said about ${at(member.departed.etaAt)}` : `Said so at ${at(member.departed.at)}` };
  if (member.arrival === "due") return { kind: "coming", words: row.arrivalEndsAt > row.startsAt ? `Due by ${at(row.arrivalEndsAt)}` : "Due now", note: "No check-in yet" };
  return { kind: "later", words: `Due ${at(row.startsAt)}`, note: member.departureFlaggedAt ? "Hasn’t said they’re on the way" : member.reconfirmed ? "Said they’re still coming" : "Accepted" };
}

/** Who is there now. Someone who has submitted is counted as finished, never as still on site. */
export function onSite(row: Row): string {
  const done = row.crew.filter((m) => m.completion).length;
  const here = row.crew.filter((m) => m.checkedInAt !== null && !m.completion).length;
  if (done && here === 0 && done === row.crew.length && done >= row.requiredCrew) return row.requiredCrew === 1 ? "Crew submitted" : `${done} of ${row.requiredCrew} submitted`;
  return `${here} of ${row.requiredCrew} on site`;
}

/** How far the crew's list is. It never says the visit is finished. */
export const tasksWords = (row: Pick<Row, "checklist">) => (row.checklist.total ? `${row.checklist.done} of ${row.checklist.total} tasks` : "No checklist");

// ── The visit in a few words ────────────────────────────────────────────────────────────────────────

export type State = { words: string; tone: "live" | "wait" | "bad" | "good" | "plain" };

const overdue = (member: Member, now: number) => member.checkedInAt === null && (member.arrival === "not_checked_in" || member.arrival === "cleaner_asked" || member.arrival === "operator_alerted" || (member.arrival !== "no_show_suspected" && member.arrival !== "late_with_eta" && Boolean(member.late) && now >= member.late!.etaAt));
const undecided = (row: Row) => row.openReports.filter((r) => r.status === "awaiting_decision");

/** The state a dispatcher acts on, worst first. Colour never says it alone: the words do. */
export function stateOf(row: Row, now: number): State {
  const { execution, quality } = row.field.dims;
  if (execution === "canceled") return { words: "Cancelled", tone: "plain" };
  if (execution === "completed") return { words: "Completed", tone: "good" };
  if (row.crew.some((m) => m.arrival === "no_show_suspected")) return { words: "Possible no-show", tone: "bad" };
  if (undecided(row).length) return { words: "Crew needs an answer", tone: "bad" };
  if (execution === "submitted") {
    if (quality.state === "human_decision" || quality.state === "concern") return { words: "Needs a decision", tone: "bad" };
    if (quality.state === "blocked" || quality.state === "failed") return { words: "Submitted, not reviewed", tone: "bad" };
    return { words: quality.state === "complete" ? "Submitted, reviewed" : "Waiting for review", tone: "plain" };
  }
  if (row.crew.some((m) => overdue(m, now))) return { words: "No check-in", tone: "bad" };
  // An open place days ahead is the ordinary state of a booking. It is an alarm only once the server says it needs a person.
  if (row.openPlaces > 0) return { words: `${row.openPlaces} ${row.openPlaces === 1 ? "place" : "places"} open`, tone: row.field.attention.some((a) => a.code === "staffing") ? "bad" : "plain" };
  if (row.crew.some((m) => m.arrival === "late_with_eta")) return { words: "Crew arriving", tone: "wait" };
  if (execution === "in_progress") return { words: "Working", tone: "live" };
  if (row.crew.length && row.crew.every((m) => m.departed)) return { words: "Crew on the way", tone: "live" };
  if (row.crew.some((m) => m.departureFlaggedAt && !m.departed)) return { words: "Not heard from", tone: "wait" };
  return { words: "Crew confirmed", tone: "plain" };
}

// ── What needs attention, what is next, and what can be done ────────────────────────────────────────

export type Exception = { title: string; words: string | null; /** The server's reasons this already says, so none is said twice. */ covers: string[] };

/** The first thing in the way, in one sentence, or null on a visit that is going to plan. */
export function exceptionOf(row: Row, now: number, timezone: string): Exception | null {
  const at = (time: number) => timeOf(time, now, timezone);
  if (row.field.dims.execution === "completed" || row.field.dims.execution === "canceled") return null;
  const report = undecided(row)[0];
  if (report) {
    const from = row.crew.find((m) => m.assignmentId === report.assignmentId)?.name;
    return { title: `${from ? firstName(from) : "The crew"} ${report.kind === "addon_request" ? "asked to add to the visit" : "reported an issue"} at ${at(report.createdAt)}`, words: `“${report.text}”${report.canContinue === true ? " They can carry on with the rest." : report.canContinue === false ? " Work has stopped." : ""}`, covers: ["issue"] };
  }
  const missing = row.crew.filter((m) => m.arrival === "no_show_suspected" || overdue(m, now));
  if (missing.length) {
    const eta = missing.length === 1 ? missing[0]!.late?.etaAt : undefined;
    const names = list(missing.map((m) => firstName(m.name)));
    return { title: `${names} ${missing.length === 1 ? "hasn’t" : "haven’t"} checked in`, words: eta && eta >= row.arrivalEndsAt ? `Their ETA was ${at(eta)}.` : now > row.arrivalEndsAt ? `The arrival window ended at ${at(row.arrivalEndsAt)}.` : eta ? `Their ETA was ${at(eta)}. The arrival window ends at ${at(row.arrivalEndsAt)}.` : null, covers: ["arrival"] };
  }
  const late = row.crew.filter((m) => m.arrival === "late_with_eta");
  if (late.length === 1) {
    const eta = late[0]!.late!.etaAt;
    return { title: `${firstName(late[0]!.name)} is running late`, words: `Their ETA is ${at(eta)}, ${eta <= row.arrivalEndsAt ? "before" : "after"} the arrival window ends at ${at(row.arrivalEndsAt)}.`, covers: ["arrival"] };
  }
  if (late.length) return { title: `${list(late.map((m) => firstName(m.name)))} are running late`, words: `${late.map((m) => `${firstName(m.name)}’s ETA is ${at(m.late!.etaAt)}`).join(", ")}. The arrival window ends at ${at(row.arrivalEndsAt)}.`, covers: ["arrival"] };
  if (row.openPlaces > 0) {
    const offer = [...row.offers].sort((a, b) => a.respondBy - b.respondBy)[0];
    return { title: `${row.acceptedCrew} of ${row.requiredCrew} ${row.requiredCrew === 1 ? "cleaner" : "cleaners"} accepted`, words: offer ? `${offer.name} has the offer and until ${at(offer.respondBy)} to answer.${row.offers.length > 1 ? ` ${row.offers.length - 1} more ${row.offers.length === 2 ? "is" : "are"} out.` : ""}` : "Nobody has the offer.", covers: ["staffing"] };
  }
  return null;
}

/** Steps in which Dispatch tells the office something. Nothing is texted, so an approval or a pause does not hold them. */
export const WATCHES = new Set(["departure_flag", "alert", "no_show"]);
/** Steps that only happen when the cleaner has not been heard from or has not checked in by then. */
const CONDITIONAL: Record<string, string> = { departure_flag: "Only if they haven’t said", missing_check_in: "Only if there’s no check-in", alert: "Only if there’s no check-in", no_show: "Only if there’s no check-in" };

/**
 * Dispatch's next step about one cleaner, with their name in it: as something to do, and as something that will happen.
 * The step and its time are the server's (convex/lib/dispatch/cadence.ts).
 */
const STEPS: Record<string, (name: string) => { todo: string; will: string }> = {
  reconfirm: (n) => ({ todo: `Ask if ${n} is still coming`, will: `Dispatch asks if ${n} is still coming` }),
  reminder: (n) => ({ todo: `Text ${n} the reminder`, will: `Dispatch texts ${n} the reminder` }),
  departure: (n) => ({ todo: `Ask if ${n} is on the way`, will: `Dispatch asks if ${n} is on the way` }),
  departure_flag: (n) => ({ todo: `Tell you if ${n} hasn’t said they left`, will: `You’re told if ${n} hasn’t said they left` }),
  before_photos: (n) => ({ todo: `Text ${n} the before-photos link`, will: `Dispatch texts ${n} the before-photos link` }),
  after_photos: (n) => ({ todo: `Text ${n} the after-photos link`, will: `Dispatch texts ${n} the after-photos link` }),
  missing_check_in: (n) => ({ todo: `Text ${n} if they haven’t checked in`, will: `Dispatch asks where ${n} is` }),
  alert: (n) => ({ todo: `Tell you to call ${n} if there’s still no check-in`, will: `You’re told to call ${n}` }),
  no_show: (n) => ({ todo: `Wait for ${n} before a no-show can be decided`, will: `A no-show can be decided for ${n}` }),
};
const stepOf = (step: { key: string; words: string }, name: string) => STEPS[step.key]?.(name) ?? { todo: `${step.words} (${name})`, will: `${step.words} (${name})` };

export type Next = { owner: string; words: string; when: { at: number; as: "at" | "from" | "by" } | null; /** Why it waits or will not go, when that is so. */ hold: string | null };

/**
 * The next step, who does it and when. The server's own next step leads. While that is only "the crew arrives" or "the
 * crew finishes", what Dispatch does next about someone who is not here yet is the more useful answer, at its own time.
 */
export function nextOf(row: Row, hold: string | null): Next | null {
  const next = row.field.next;
  if (!next) return null;
  if (next.owner === "cleaner" && (row.field.dims.execution === "scheduled" || row.field.dims.execution === "in_progress")) {
    const steps = row.crew.flatMap((m) => (m.next && m.checkedInAt === null ? [{ ...m.next, name: firstName(m.name) }] : [])).sort((a, b) => a.at - b.at);
    if (steps[0]) return { owner: "Dispatch", words: stepOf(steps[0], steps[0].name).todo, when: { at: steps[0].at, as: "at" }, hold: WATCHES.has(steps[0].key) ? null : hold };
    return { owner: OWNER_WORDS.cleaner, words: next.words.replace(/\.$/, ""), when: row.field.dims.execution === "scheduled" ? { at: row.startsAt, as: "from" } : { at: row.endsAt, as: "by" }, hold: null };
  }
  return { owner: OWNER_WORDS[next.owner as Owner] ?? next.owner, words: next.words.replace(/\.$/, ""), when: null, hold: null };
}

export type Primary =
  | { kind: "text"; label: string; member: Member }
  /** Opens this cleaner's own arrival tools. */
  | { kind: "member"; label: string; member: Member }
  | { kind: "section"; label: string; tab: Tab; focus: "issue" | "time" | null }
  | { kind: "approval"; label: string; id: string }
  | { kind: "record"; label: string };

/** The one action worth putting first, and only one this role may do. The server checks every one of them again. */
export function primaryOf(row: Row, manager: boolean, now: number): Primary | null {
  const { execution, quality } = row.field.dims;
  if (execution === "canceled") return null;
  const approval = row.pendingApprovalIds[0];
  if (approval) return { kind: "approval", label: manager ? "Decide on Dispatch’s proposal" : "See Dispatch’s proposal", id: approval };
  const live = execution === "scheduled" || execution === "in_progress";
  const suspected = row.crew.find((m) => m.arrival === "no_show_suspected");
  if (live && manager && suspected) return { kind: "member", label: `Decide about ${firstName(suspected.name)}`, member: suspected };
  const alerted = row.crew.find((m) => m.arrival === "operator_alerted");
  if (live && manager && alerted) return { kind: "member", label: `Reach ${firstName(alerted.name)}`, member: alerted };
  if (undecided(row).length) return { kind: "section", label: manager ? "Answer the issue" : "Read the issue", tab: "progress", focus: "issue" };
  const absent = row.crew.find((m) => overdue(m, now)) ?? row.crew.find((m) => m.arrival === "late_with_eta");
  if (live && manager && absent) return absent.hasPhone ? { kind: "text", label: `Text ${firstName(absent.name)}`, member: absent } : { kind: "member", label: `Reach ${firstName(absent.name)}`, member: absent };
  const quiet = row.crew.find((m) => m.departureFlaggedAt && !m.departed && !m.late && m.checkedInAt === null);
  if (execution === "scheduled" && manager && quiet) return { kind: "member", label: `Reach ${firstName(quiet.name)}`, member: quiet };
  if (execution === "scheduled" && row.openPlaces > 0) return { kind: "record", label: row.offers.length ? "See the offer" : manager ? "Find a cleaner" : "See the staffing" };
  if (quality.state === "human_decision" || quality.state === "concern" || quality.state === "blocked" || quality.state === "failed") return { kind: "section", label: quality.state === "blocked" || quality.state === "failed" ? "See why it wasn’t reviewed" : "See what Quality found", tab: "quality", focus: null };
  if (manager && (row.field.time.checkoutMissing || row.field.time.correctionsPending > 0)) return { kind: "section", label: "Settle the time record", tab: "progress", focus: "time" };
  if (execution === "submitted") return { kind: "section", label: "See what they submitted", tab: "progress", focus: null };
  return null;
}

// ── The line of the visit ───────────────────────────────────────────────────────────────────────────

/** Something that was recorded. A message is one of them: what it was and what is known about whether it arrived. */
export type Recorded = { key: string; at: number; who: string; agent: boolean; words: string; message: Said["state"] | null; why: string | null };

/** What a cleaner did themselves, said once: "Lena checked in", not "Lena (by link) recorded Lena's check-in". */
const BY_LINK = / \(by link\)$/;
function plainly(who: string, words: string): { who: string; words: string } {
  if (!BY_LINK.test(who)) return { who, words };
  const name = who.replace(BY_LINK, "");
  if (words.startsWith(`recorded ${name}'s check-in`)) return { who: name, words: "checked in" };
  return { who: name, words: words.startsWith(`recorded that ${name} `) ? words.slice(`recorded that ${name} `.length) : words };
}

/** Recorded in the same moment as a check-in and by it, so the check-in already says it. */
const WITH_CHECK_IN = new Set(["job.in_progress", "time.work_started"]);

/** One person ticking down the list is one line, however many tasks it was, so it never buries what else happened. */
function folded(events: (Recorded & { type: string })[], timezone: string): Recorded[] {
  const out: (Recorded & { type: string; since: number; times: number })[] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (event.type === "job.checklist_item_set" && last?.type === event.type && last.who === event.who) Object.assign(last, { at: event.at, times: last.times + 1 });
    else out.push({ ...event, since: event.at, times: 1 });
  }
  return out.map(({ key, at, who, agent, words, message, why, since, times }) => ({ key, at, who, agent, words: times > 1 ? `updated the checklist ${times} times since ${clock(since, timezone)}` : words, message, why }));
}

/** What was recorded, oldest first: the visit's events and the messages about it, each once. */
export function recorded(data: Pick<VisitData, "activity" | "said" | "row" | "asOf">, timezone: string): Recorded[] {
  // Each event names the visit in full. Here it is the visit already open.
  const visit = `the visit ${whenLabel(data.row.startsAt, data.asOf, timezone)} for ${data.row.customer}`;
  const arrivals = data.activity.filter((e) => e.type === "assignment.checked_in");
  const events = data.activity.filter((e) => !(WITH_CHECK_IN.has(e.type) && arrivals.some((a) => a.actor.label === e.actor.label && Math.abs(a.at - e.at) < 1_000)));
  const all = [
    ...events.map((e) => ({ key: e.id as string, type: e.type, at: e.at, ...plainly(e.actor.label, e.text.replace(visit, "the visit")), agent: e.actor.kind === "agent", message: null, why: null })),
    ...data.said.filter((m) => m.state !== "planned" && m.state !== "waiting").map((m) => ({ key: m.id as string, type: "message", at: m.at, who: `${m.channel === "sms" ? "Text" : "Email"} to ${m.to === "cleaner" ? m.name : `the customer, ${m.name}`}`, agent: false, words: m.what, message: m.state, why: m.why })),
  ].sort((a, b) => a.at - b.at);
  return folded(all, timezone);
}

/** Something that has not happened. `at` is null where only its order is known. */
export type Expected = { key: string; at: number | null; words: string; when: string };

/**
 * What is expected from here, soonest first, with what each depends on. Only from times the record holds: a cleaner's own
 * ETA, an offer's deadline, Dispatch's own next step, the booked end. Nobody's arrival is estimated.
 */
export function expected(row: Row, options: { now: number; hold: string | null; qualityPaused: boolean }): Expected[] {
  const { now, hold } = options;
  const { execution, quality } = row.field.dims;
  if (execution === "completed" || execution === "canceled") return [];
  const out: Expected[] = [];
  const live = execution !== "submitted";
  if (live) {
    for (const offer of row.offers) if (offer.respondBy > now) out.push({ key: `offer-${offer.assignmentId}`, at: offer.respondBy, words: `${firstName(offer.name)}’s offer runs out`, when: "If they haven’t answered" });
    for (const m of row.crew) {
      const name = firstName(m.name);
      if (m.checkedInAt === null) {
        const own = m.late ? m.late.etaAt : m.departed?.etaAt;
        if (own && own > now) out.push({ key: `eta-${m.assignmentId}`, at: own, words: `${name} arrives`, when: "Their own ETA" });
        else if (!own && now < row.startsAt) out.push({ key: `due-${m.assignmentId}`, at: row.startsAt, words: `${name} is due`, when: row.arrivalEndsAt > row.startsAt ? "The arrival window opens" : "The booked start" });
        else if (now < row.arrivalEndsAt) out.push({ key: `window-${m.assignmentId}`, at: row.arrivalEndsAt, words: `${name} is due by now`, when: "The arrival window ends" });
      }
      if (m.next && m.next.at > now) out.push({ key: `next-${m.assignmentId}`, at: m.next.at, words: stepOf(m.next, name).will, when: !WATCHES.has(m.next.key) && hold ? hold : (CONDITIONAL[m.next.key] ?? "Planned") });
    }
    out.push(row.endsAt > now ? { key: "end", at: row.endsAt, words: "The crew finishes and submits the visit", when: "Booked until" } : { key: "end", at: null, words: "The crew finishes and submits the visit", when: "The booked end has passed" });
    if (row.hardDeadlineAt && row.hardDeadlineAt > now) out.push({ key: "deadline", at: row.hardDeadlineAt, words: "The work has to be finished", when: "A fixed deadline" });
  }
  const reviewed = quality.state === "complete";
  if (!reviewed) out.push({ key: "quality", at: null, words: quality.state === "needs_evidence" ? "The cleaner sends what Quality asked for" : quality.state === "human_decision" || quality.state === "concern" ? "A person decides on Quality’s finding" : quality.state === "blocked" || quality.state === "failed" ? "A person reviews the work, or Quality tries again" : "Quality reviews the work", when: live ? "After they submit" : options.qualityPaused && (quality.state === "pending" || quality.state === "reviewing") ? "Waiting: Quality is paused" : quality.state === "reviewing" ? "Under way" : "Waiting" });
  if (!live) out.push({ key: "close", at: null, words: "A person closes the visit", when: reviewed ? "Ready to close" : "After the review" });
  return out.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
