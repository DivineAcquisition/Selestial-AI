/**
 * The day of service: reminder, check-in, delay, dropping out, the no-check-in steps, and completion.
 *
 * Each fact has its own field and its own time. "Not checked in" is not a no-show: a no-show is declared
 * only after the cleaner was asked, the operator was alerted and the Owner's wait has passed, and by
 * Dispatch itself only if the Owner allows that. A cleaner who says they are late is a communicated
 * delay, not silence. A crew reporting completion hands the visit to Quality: it approves nothing and
 * pays nobody.
 */
import { missingPair, OUTCOME_WORDS, totalsOf } from "../checklist/areas";
import { areaNames, jobAreas, jobChecklist, jobEvidence } from "../checklist/records";
import { atSiteClock } from "../commercial/facilities";
import { qualityOnCompletionReported } from "../quality/hooks";
import { endByCompletion, startWork, viaOf } from "../field/time";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { requestApproval } from "../approvalQueue";
import { authorityFor } from "../authority";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { queueMessage } from "../messaging/outbox";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { clock } from "../time";
import { arrivalClock, arrivalEndsAt, reachedBy, sameEta, startedFrom, type ArrivalClock } from "./arrival";
import { endAssignment } from "./assignmentState";
import { requiredCrew } from "./crew";
import { openCoverageRequest } from "./coverage";
import { jobAssignments } from "./facts";
import { handOff } from "./handoffs";
import { photoCadence, sendPhotoLink } from "./focusLinks";
import { liveLink } from "./links";
import { dispatchPolicy, type DispatchPolicy } from "./policy";
import { answered, askBeforeVisit, askCleaner, delayKey, delayUpdateKey, latestText, missingCheckIn, noCheckInKey, questionFor, reconfirmKey, SEND_REMINDER, withdrawPrompts, type Asked, type PromptKind, type Said } from "./prompts";
import { elapsed, forVisit } from "./residential";
import { dispatchSettings } from "./settings";
import { driveBetween, pointOf } from "./travel";
import { agentSender } from "../messaging/sender";
import { chaseReport } from "../notices/crew";
import { clientArrived, clientLate, clientOnTheWay, remindClient } from "../notices/dayOf";
import { delayTaskKey, supersede } from "../notices/engine";
import { noticesReleased } from "../notices/settings";
import { arrivalWords, endedSms, lateDraft, reminderSms } from "./sms";
import { coverJob, whenWords, type CarriedOut } from "./workflow";

const MINUTE = 60_000;
const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
const SYSTEM: Actor = { kind: "system" };

export { arrivalEndsAt, SEND_REMINDER };
export const DECLARE_NO_SHOW = "dispatch.declare_no_show";
/** A cleaner can check in from this long before the start. Earlier than that is refused as a mistake. */
export const EARLY_CHECK_IN_MINUTES = 120;

export { delayKey, noCheckInKey };

type Loaded = { assignment: Doc<"assignments">; job: Doc<"jobs">; company: Doc<"companies">; cleaner: Doc<"cleaners"> };

/** Reads an assignment with its job, company and cleaner, and refuses anything that is not a live accepted assignment. */
export async function liveAssignment(ctx: QueryCtx | MutationCtx, assignmentId: Id<"assignments">): Promise<Loaded> {
  const assignment = await ctx.db.get(assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const own = assignment ? await ctx.db.get(assignment.companyId) : null;
  const cleaner = assignment ? await ctx.db.get(assignment.cleanerId) : null;
  if (!assignment || !job || !own || !cleaner) throw userError("This job is no longer available.", "not_found");
  // The rules this visit runs on: the company's, with the Residential playbook over them at a home.
  const company = await forVisit(ctx, own, job);
  if (assignment.status !== "accepted") throw userError("You are no longer assigned to this job.", "not_allowed");
  if (job.status === "cancelled") throw userError("This job was cancelled.", "not_allowed");
  if (job.status === "completed") throw userError("This job is closed.", "not_allowed");
  return { assignment, job, company, cleaner };
}

// ── Reminder ─────────────────────────────────────────────────────────────────────────────────────

async function reminderBody(ctx: MutationCtx, { job, company, cleaner }: Pick<Loaded, "job" | "company" | "cleaner">): Promise<string> {
  return reminderSms({ company: await atSiteClock(ctx, company, job), job, cleaner: cleaner.name, own: dispatchPolicy(company).texts.reminder });
}

async function queueReminder(ctx: MutationCtx, loaded: Loaded, actor: Actor) {
  const { assignment, job, company, cleaner } = loaded;
  return queueMessage(ctx, {
    companyId: company._id,
    purpose: "reminder",
    cleaner,
    jobId: job._id,
    assignmentId: assignment._id,
    link: await liveLink(ctx, assignment, "job"),
    body: await reminderBody(ctx, loaded),
    dedupeKey: `reminder:${assignment._id}:${job.startsAt}`,
    actor,
  });
}

/** An approved reminder is sent only if it still makes sense at that moment. */
export async function carryOutReminder(ctx: MutationCtx, approval: Doc<"approvals">, assignmentId: Id<"assignments">): Promise<CarriedOut> {
  const now = Date.now();
  let detail: string;
  let ok = false;
  const assignment = await ctx.db.get(assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const own = await ctx.db.get(approval.companyId);
  const company = own && job ? await forVisit(ctx, own, job) : null;
  const cleaner = assignment ? await ctx.db.get(assignment.cleanerId) : null;
  if (!assignment || !job || !company || !cleaner || assignment.companyId !== approval.companyId) detail = "Not carried out. The assignment no longer exists.";
  else if (assignment.status !== "accepted") detail = `Not carried out. ${cleaner.name} is no longer assigned to this visit.`;
  // A teammate who checked in early started the visit, not this cleaner's day: they are still reminded until its start.
  else if ((job.status !== "scheduled" && job.status !== "in_progress") || job.startsAt <= now) detail = "Not carried out. The visit has already started or is no longer scheduled.";
  else if (assignment.checkIn) detail = `Not carried out. ${cleaner.name} has already checked in.`;
  else if (company.pausedAgents.includes("dispatch")) detail = "Not carried out. Dispatch is paused, so it sent nothing.";
  else {
    const message = await queueReminder(ctx, { assignment, job, company, cleaner }, DISPATCH);
    ok = message.status !== "not_sent";
    detail = ok ? `The reminder to ${cleaner.name} was handed to the text service.` : `Not carried out. ${message.problem ?? "The reminder could not be sent."}`;
  }
  await ctx.db.patch(approval._id, { carriedOut: { ok, detail, at: now } });
  await recordEvent(ctx, { companyId: approval.companyId, type: ok ? "approval.carried_out" : "approval.not_carried_out", actor: DISPATCH, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
  return { ok, detail };
}

async function remind(ctx: MutationCtx, loaded: Loaded, policy: DispatchPolicy, now: number) {
  const { assignment, job, company, cleaner } = loaded;
  if (assignment.reminderQueuedAt !== undefined || assignment.checkIn) return;
  const dueAt = job.startsAt - policy.reminderLeadMinutes * MINUTE;
  if (!policy.reminderEnabled || now < dueAt || now >= job.startsAt || elapsed(company, assignment, "reminder", dueAt)) return;
  const authority = await authorityFor(ctx, company._id, SEND_REMINDER);
  // Paused or switched off: nothing goes out, and nothing is marked done, so it goes once Dispatch is back.
  if (authority.kind !== "level" || authority.level === "off") return;
  await ctx.db.patch(assignment._id, { reminderQueuedAt: now });
  if (authority.level === "propose") {
    await requestApproval(ctx, {
      companyId: company._id,
      action: SEND_REMINDER,
      summary: `Send ${cleaner.name} the reminder for the visit on ${whenWords(job.startsAt, company.timezone)}`,
      reason: `The visit starts ${whenWords(job.startsAt, company.timezone)} and your reminder time is ${policy.reminderLeadMinutes} minutes before.`,
      authorizes: `Dispatch will text ${cleaner.name}: "${(await reminderBody(ctx, loaded)).replace("{link}", "[their job link]")}"`,
      ifWaiting: "No reminder goes out. The visit itself is not affected.",
      proposal: { kind: "send_reminder", assignmentId: assignment._id },
      decideBy: job.startsAt,
      about: { table: "assignments", id: assignment._id },
    });
    return;
  }
  const message = await queueReminder(ctx, loaded, DISPATCH);
  if (authority.level === "execute_and_report") {
    await recordEvent(ctx, { companyId: company._id, type: "dispatch.reported", actor: DISPATCH, subject: { table: "messages", id: message._id }, data: { action: SEND_REMINDER, jobId: job._id, cleanerId: cleaner._id, ref: message._id, stage: "queued" } });
  }
}

// ── Check-in ─────────────────────────────────────────────────────────────────────────────────────

export type Position = { lat?: number; lng?: number; accuracyM?: number };

function checkedPosition(position: Position): Position {
  const { lat, lng, accuracyM } = position;
  if (lat === undefined || lng === undefined) return {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return {};
  return { lat, lng, ...(accuracyM !== undefined && Number.isFinite(accuracyM) && accuracyM >= 0 ? { accuracyM: Math.round(accuracyM) } : {}) };
}

/**
 * Records that the cleaner arrived. Checking in twice changes nothing the second time and sends nothing
 * again. The position is what the phone reported, kept as given; without one the arrival is still recorded,
 * as an arrival with no position.
 */
export async function checkIn(ctx: MutationCtx, assignmentId: Id<"assignments">, position: Position, actor: Actor): Promise<{ status: "checked_in" | "already_checked_in"; at: number }> {
  const loaded = await liveAssignment(ctx, assignmentId);
  const { assignment, job, company, cleaner } = loaded;
  if (assignment.checkIn) return { status: "already_checked_in", at: assignment.checkIn.at };
  const now = Date.now();
  if (now < job.startsAt - EARLY_CHECK_IN_MINUTES * MINUTE) throw userError(`It is too early to check in. This job is ${arrivalWords(job, company.timezone)}.`);
  const at = { at: now, ...checkedPosition(position) };
  await answered(ctx, assignment, ALL_QUESTIONS, `${cleaner.name} checked in.`, DISPATCH);
  await ctx.db.patch(assignment._id, { checkIn: at, contact: undefined });
  // Check-in also opens the cleaner's own work session (lib/field/time.ts). A session still running at another
  // visit refuses the check-in, and the transaction leaves nothing behind.
  await startWork(ctx, loaded, { via: viaOf(actor), position, actor });
  await recordEvent(ctx, {
    companyId: company._id,
    type: "assignment.checked_in",
    actor,
    subject: { table: "assignments", id: assignment._id },
    data: { jobId: job._id, cleanerId: cleaner._id, withPosition: at.lat !== undefined, minutesAfterStart: Math.round((now - job.startsAt) / MINUTE) },
  });
  if (job.status === "scheduled") {
    await ctx.db.patch(job._id, { status: "in_progress" });
    await recordEvent(ctx, { companyId: company._id, type: "job.in_progress", actor, subject: { table: "jobs", id: job._id }, data: { from: "scheduled", by: "check_in" } });
  }
  // Nobody is looking for them any more, and a draft telling the client when they will arrive is out of date.
  for (const key of [noCheckInKey(assignment._id), delayUpdateKey(assignment, job)]) await settle(ctx, company._id, key, `${cleaner.name} checked in at ${clock(now, company.timezone)}.`, DISPATCH);

  // The before-photos link, unless the watch already sent it shortly before the start: whichever is first sends it.
  await sendPhotoLink(ctx, { company, job: (await ctx.db.get(job._id))!, assignment: (await ctx.db.get(assignment._id))!, cleaner }, "before", SYSTEM);
  // Nobody is late or on the way any more: a draft or a message still saying so ends here.
  await clientArrived(ctx, { company: await wholeCompany(ctx, company), job: (await ctx.db.get(job._id))!, assignment: (await ctx.db.get(assignment._id))!, cleaner }, now);
  await coverJob(ctx, job._id);
  return { status: "checked_in", at: now };
}

// ── What the cleaner says before arriving ─────────────────────────────────────────────────────────

const ALL_QUESTIONS: PromptKind[] = ["missing_check_in", "reconfirm", "departure"];

/** The day before, or any time until they arrive: the cleaner says they are still coming. Saying it twice is once. */
export async function confirmAttendance(ctx: MutationCtx, assignmentId: Id<"assignments">, actor: Actor, via: Said): Promise<{ status: "confirmed" | "already_confirmed"; at: number }> {
  const { assignment, job, company, cleaner } = await liveAssignment(ctx, assignmentId);
  if (assignment.checkIn) throw userError("You are already checked in for this job.");
  if (assignment.reconfirmed) return { status: "already_confirmed", at: assignment.reconfirmed.at };
  const now = Date.now();
  await answered(ctx, assignment, ["reconfirm"], `${cleaner.name} said they are still coming.`, DISPATCH);
  await ctx.db.patch(assignment._id, { reconfirmed: { at: now, via } });
  await recordEvent(ctx, { companyId: company._id, type: "assignment.attendance_confirmed", actor, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: cleaner._id, via } });
  return { status: "confirmed", at: now };
}

/** A cleaner can say they are on the way from this long before the start. Earlier is a mistake, or about another visit. */
export const EARLY_DEPARTURE_MINUTES = 240;

/**
 * The cleaner says they are on their way, with a time if they gave one. It is recorded as that and nothing more: not a
 * check-in, not lateness, and nothing about the rest of the crew. A time past the arrival window, or one that replaces
 * an earlier ETA, is an ETA too and is handled as every ETA is.
 */
export async function recordDeparture(ctx: MutationCtx, assignmentId: Id<"assignments">, input: { etaMinutes?: number; words?: string }, actor: Actor, via: Said): Promise<{ status: "on_the_way" | "already_on_the_way"; at: number; etaAt: number | null; pastWindow: boolean }> {
  const loaded = await liveAssignment(ctx, assignmentId);
  const { assignment, job, company, cleaner } = loaded;
  if (assignment.checkIn) throw userError("You are already checked in for this job.");
  const now = Date.now();
  if (now < job.startsAt - EARLY_DEPARTURE_MINUTES * MINUTE) throw userError(`It is too early to be on your way. This job is ${arrivalWords(job, company.timezone)}.`);
  if (input.etaMinutes !== undefined && (!Number.isInteger(input.etaMinutes) || input.etaMinutes < 1 || input.etaMinutes > 8 * 60)) throw userError("Give your ETA in minutes, from 1 to 480.");
  const etaAt = input.etaMinutes === undefined ? undefined : now + input.etaMinutes * MINUTE;
  const pastWindow = etaAt !== undefined && etaAt > arrivalEndsAt(job);
  const before = assignment.departed;
  const repeated = before !== undefined && (etaAt === undefined || (before.etaAt !== undefined && sameEta(before.etaAt, etaAt)));
  if (repeated) return { status: "already_on_the_way", at: before.at, etaAt: before.etaAt ?? null, pastWindow };
  await answered(ctx, assignment, ["reconfirm", "departure"], `${cleaner.name} is on the way.`, DISPATCH);
  // The first departure stands; a later word only adds or changes the time.
  await ctx.db.patch(assignment._id, { departed: { at: before?.at ?? now, via: before?.via ?? via, ...(etaAt !== undefined ? { etaAt } : {}) } });
  if (!before) await recordEvent(ctx, { companyId: company._id, type: "assignment.departed", actor, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: cleaner._id, via, ...(etaAt !== undefined ? { etaAt } : {}) } });
  // In time for the window: the client can hear they are coming. Late is a different message, decided with the ETA below.
  if (!before && !pastWindow) await clientOnTheWay(ctx, { ...loaded, company: await wholeCompany(ctx, company), assignment: (await ctx.db.get(assignment._id))! }, etaAt);
  if (etaAt !== undefined && (pastWindow || assignment.late)) await recordEta(ctx, { ...loaded, assignment: (await ctx.db.get(assignment._id))! }, { etaAt, reason: input.words ?? "On the way" }, actor);
  return { status: before ? "already_on_the_way" : "on_the_way", at: before?.at ?? now, etaAt: etaAt ?? null, pastWindow };
}

// ── Delay and downstream work ────────────────────────────────────────────────────────────────────

export type Affected = { jobId: Id<"jobs">; assignmentId: Id<"assignments">; startsAt: number; shortByMinutes: number };

/** The cleaner's later accepted jobs that start before they can be free, counting the company's time between jobs. */
export async function affectedLaterJobs(ctx: QueryCtx | MutationCtx, loaded: Pick<Loaded, "assignment" | "job" | "company">, freeAt: number): Promise<Affected[]> {
  const { assignment, job, company } = loaded;
  const buffer = dispatchSettings(company).travelBufferMinutes * MINUTE;
  const drives = dispatchPolicy(company).driveTime;
  const here = drives ? pointOf(await ctx.db.get(job.propertyId)) : null;
  // The cleaner's visits after this one, soonest first, read by their start: the 200 oldest accepted were read, all
  // finished visits for an established cleaner, so the visits a delay reaches were never seen (platform review P3-052).
  // Rows from before the start was kept are read too.
  const later = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", company._id).eq("cleanerId", assignment.cleanerId).eq("status", "accepted").gt("jobStartsAt", job.startsAt))
    .take(200);
  const unknown = await ctx.db
    .query("assignments")
    .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", company._id).eq("cleanerId", assignment.cleanerId).eq("status", "accepted").eq("jobStartsAt", undefined))
    .take(200);
  const out: Affected[] = [];
  for (const row of [...later, ...unknown]) {
    if (row._id === assignment._id) continue;
    const other = await ctx.db.get(row.jobId);
    if (!other || other.status !== "scheduled" || other.startsAt <= job.startsAt) continue;
    const latest = arrivalEndsAt(other);
    // The time kept between jobs, with the drive there where the company keeps it. Another visit at this property needs neither then.
    const needed = !drives ? buffer : other.propertyId === job.propertyId ? 0 : buffer + ((await driveBetween(ctx, company._id, here, pointOf(await ctx.db.get(other.propertyId)))) ?? 0) * MINUTE;
    if (freeAt + needed > latest) out.push({ jobId: other._id, assignmentId: row._id, startsAt: other.startsAt, shortByMinutes: Math.ceil((freeAt + needed - latest) / MINUTE) });
  }
  return out.sort((a, b) => a.startsAt - b.startsAt);
}

async function raiseDownstream(ctx: MutationCtx, loaded: Loaded, affected: Affected[], cause: string) {
  if (affected.length === 0) return;
  const { assignment, company, cleaner } = loaded;
  const list = affected.map((row) => `the ${clock(row.startsAt, company.timezone)} visit (about ${row.shortByMinutes} minutes short)`).join(", ");
  const question = `${cause} ${cleaner.name} will not reach ${list} on time. For each: find cover, move it, or tell the customer and keep it. Dispatch has changed nothing.`.slice(0, 1000);
  const existing = await liveTaskByKey(ctx, company._id, delayKey(assignment._id));
  if (existing) {
    await setTaskState(ctx, existing, "needs_decision", { openQuestion: question, dueAt: affected[0].startsAt }, DISPATCH, { sameStatus: true });
    return;
  }
  const taskId = await openTask(ctx, {
    companyId: company._id,
    agent: "dispatch",
    title: `Later visits affected: ${cleaner.name} is running behind`,
    nextAction: "Decide what to do about the later visits",
    dueAt: affected[0].startsAt,
    completionCondition: "Every affected later visit is covered, moved, or confirmed with its customer",
    about: { table: "assignments", id: assignment._id },
    key: delayKey(assignment._id),
    actor: DISPATCH,
  });
  await ctx.db.patch(taskId, { trigger: cause, escalation: "If nobody decides before the first affected visit starts, it is treated as at risk and shown on Live Jobs." });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question, dueAt: affected[0].startsAt }, DISPATCH);
}

/**
 * The cleaner says they will be late. The delay and the ETA are recorded as they said them; the later
 * jobs they can no longer reach are worked out; a customer update is drafted for a person to send.
 */
export async function reportDelay(ctx: MutationCtx, assignmentId: Id<"assignments">, input: { etaMinutes: number; reason?: string }, actor: Actor) {
  const loaded = await liveAssignment(ctx, assignmentId);
  if (loaded.assignment.checkIn) throw userError("You are already checked in for this job.");
  if (!Number.isInteger(input.etaMinutes) || input.etaMinutes < 1 || input.etaMinutes > 8 * 60) throw userError("Give your ETA in minutes, from 1 to 480.");
  const reason = input.reason?.trim().slice(0, 500) || undefined;
  return recordEta(ctx, loaded, { etaAt: Date.now() + input.etaMinutes * MINUTE, reason }, actor);
}

/** The company as it is stored. Dispatch's own steps read it with the visit's playbook laid over it, which is never saved. */
const wholeCompany = async (ctx: MutationCtx, company: Doc<"companies">) => (await ctx.db.get(company._id)) ?? company;

/** Closes a task the latest ETA answered. */
async function settle(ctx: MutationCtx, companyId: Id<"companies">, key: string, outcome: string, actor: Actor) {
  const task = await liveTaskByKey(ctx, companyId, key);
  if (task) await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 500), closedAt: Date.now(), withPersonSince: null }, actor);
}

/**
 * Records when a cleaner now expects to arrive, whoever said it: their own link, their text, or a person who reached
 * them. The latest ETA replaces the one before, with everything built on it: the steps for a missing check-in start
 * over from the new time, anything still waiting to be sent or decided about the old one ends, and the customer's
 * update and the later visits at risk are worked out again. The original window is never changed. The same news twice
 * changes nothing.
 */
export async function recordEta(ctx: MutationCtx, loaded: Loaded, input: { etaAt: number; reason?: string }, actor: Actor, by: "cleaner" | "office" = "cleaner") {
  const { assignment, job, company, cleaner } = loaded;
  const { etaAt, reason } = input;
  const now = Date.now();
  const windowEndsAt = arrivalEndsAt(job);
  const pastWindow = etaAt > windowEndsAt;
  const freeAt = etaAt + (job.endsAt - job.startsAt);
  const affected = await affectedLaterJobs(ctx, loaded, freeAt);
  if (assignment.late && sameEta(assignment.late.etaAt, etaAt) && assignment.late.reason === reason && !assignment.contact) return { etaAt: assignment.late.etaAt, affected: affected.length, pastWindow };

  await withdrawPrompts(ctx, assignment, "They gave a new ETA, so this was about an old time.");
  await settle(ctx, company._id, reconfirmKey(assignment._id), `${cleaner.name} said when they expect to arrive.`, DISPATCH);
  await ctx.db.patch(assignment._id, { late: { reportedAt: now, etaAt, reason }, contact: undefined });
  const data = { jobId: job._id, etaAt, ...(assignment.late ? { replacedEtaAt: assignment.late.etaAt } : {}) };
  await recordEvent(ctx, { companyId: company._id, type: by === "office" ? "assignment.delay_recorded" : "assignment.delay_reported", actor, subject: { table: "assignments", id: assignment._id }, data: { ...data, cleanerId: cleaner._id, minutesPastWindow: Math.max(0, Math.round((etaAt - windowEndsAt) / MINUTE)) } });
  const eta = clock(etaAt, company.timezone);
  await settle(ctx, company._id, noCheckInKey(assignment._id), by === "office" ? `Reached by a person: ${reason ?? `arriving about ${eta}`}` : `${cleaner.name} answered: arriving about ${eta}.`, by === "office" ? actor : DISPATCH);

  const updateKey = delayUpdateKey(assignment, job);
  if (pastWindow) {
    const customer = await ctx.db.get(job.customerId);
    // The office reads its own clock; the draft is for the client, on theirs.
    const site = await atSiteClock(ctx, company, job);
    const theirs = `${clock(etaAt, site.timezone)}${site.zone ? ` ${site.zone}` : ""}`;
    const question = `${cleaner.name} expects to arrive about ${eta} for the visit due ${arrivalWords(job, company.timezone)}. Draft: "${lateDraft({ client: customer?.name, company: await agentSender(ctx, company), cleaner: cleaner.name, eta: theirs, crew: requiredCrew(job) })}" Send it, or call them.`;
    const existing = await liveTaskByKey(ctx, company._id, updateKey);
    // The draft a person sends always names the latest ETA, never the first one.
    if (existing) await setTaskState(ctx, existing, "needs_decision", { openQuestion: question.slice(0, 1000), dueAt: Math.max(windowEndsAt, now) }, DISPATCH, { sameStatus: true });
    else
      await handOff(ctx, {
        companyId: company._id,
        to: "customer_care",
        key: updateKey,
        title: `Tell ${customer?.name ?? "the customer"} their cleaner is running late`,
        question,
        trigger: "A cleaner reported a delay past the arrival window.",
        completionCondition: "The customer has been told, or a person decided not to",
        escalation: "Dispatch does not message customers here. If nobody acts, the customer has not been told.",
        dueAt: windowEndsAt,
        about: { table: "jobs", id: job._id },
        actor: DISPATCH,
      });
    // Where the company turned it on, its own choice for this decides whether the client is told now or a person is asked first.
    await clientLate(ctx, { ...loaded, company: await wholeCompany(ctx, company), assignment: (await ctx.db.get(assignment._id))! }, etaAt);
  } else {
    await supersede(ctx, company._id, { jobId: job._id }, "They now expect to arrive inside the window.", { rules: ["running_late"], assignmentId: assignment._id });
    await settle(ctx, company._id, updateKey, `${cleaner.name} now expects to arrive about ${eta}, inside the arrival window, so there is no delay to tell the customer about.`, DISPATCH);
  }
  if (affected.length) await raiseDownstream(ctx, loaded, affected, `${cleaner.name} reported a delay.`);
  else await settle(ctx, company._id, delayKey(assignment._id), `${cleaner.name} now expects to arrive about ${eta}, in time for their later visits.`, DISPATCH);
  return { etaAt, affected: affected.length, pastWindow };
}

/** The ETA said back to the cleaner who gave it, on the clock of the visit's own address, as the rest of their page is. */
export async function etaWords(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, assignmentId: Id<"assignments">, etaAt: number): Promise<string> {
  const assignment = await ctx.db.get(assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const site: { timezone: string; zone?: string } = job ? await atSiteClock(ctx, company, job) : company;
  return `${whenWords(etaAt, site.timezone)}${site.zone ? ` ${site.zone}` : ""}`;
}

// ── Leaving a job ────────────────────────────────────────────────────────────────────────────────

async function vacate(ctx: MutationCtx, loaded: Loaded, cause: "drop" | "no_show", reason: string, actor: Actor) {
  const { assignment, job, company, cleaner } = loaded;
  const dropped = cause === "drop";
  // Ending the assignment closes its links in the same step, so the outgoing cleaner's access is gone at once.
  await endAssignment(ctx, assignment, "cancelled", actor, {
    endReason: dropped ? `The cleaner said they cannot attend: ${reason}` : `No-show: ${reason}`,
    endCause: dropped ? "dropped" : "no_show",
    data: { cause: dropped ? "dropped" : "no_show" },
  });
  const deadline = job.hardDeadlineAt ? ` The service must be finished by ${whenWords(job.hardDeadlineAt, company.timezone)}.` : "";
  await openCoverageRequest(ctx, { job, from: assignment, cause, detail: `${reason}${deadline}`.slice(0, 1000), actor });
  if (!dropped && cleaner.phone) {
    await queueMessage(ctx, { companyId: company._id, purpose: "assignment_ended", cleaner, jobId: job._id, assignmentId: assignment._id, body: endedSms({ company: await atSiteClock(ctx, company, job), job }), dedupeKey: `ended:${assignment._id}`, actor: SYSTEM });
  }
  await coverJob(ctx, job._id);
  await reportWhenEveryoneHas(ctx, company, job, actor);
}

/** The cleaner says they cannot come. The place is open again and cover starts in the same step. */
export async function cannotAttend(ctx: MutationCtx, assignmentId: Id<"assignments">, reason: string, actor: Actor) {
  const loaded = await liveAssignment(ctx, assignmentId);
  if (loaded.assignment.checkIn) throw userError("You are already checked in. Use the job page to report what is unfinished.");
  const why = reason.trim();
  if (why.length < 3) throw userError("Say briefly what happened.");
  await vacate(ctx, loaded, "drop", why.slice(0, 500), actor);
  return { status: "released" as const };
}

/**
 * The conditions for a no-show, read from the record. `missing` says which are not met yet. All of them count from the
 * one arrival clock (arrival.ts), so an ETA moves every one. A text that is waiting, held, refused, failed or unknown is
 * not an unanswered text: only one the provider took counts as having asked.
 */
export function noShowConditions(assignment: Doc<"assignments">, job: Doc<"jobs">, policy: DispatchPolicy, now: number, contactText: Pick<Doc<"messages">, "status" | "problem"> | null) {
  const missing: string[] = [];
  const steps = arrivalClock(job, assignment, policy);
  const asked = assignment.contact?.contactedAt !== undefined;
  const reached = reachedBy(contactText);
  if (assignment.checkIn) missing.push("the cleaner checked in");
  if (steps.etaAt !== null && now < steps.etaAt + policy.contactAfterMinutes * MINUTE) missing.push("the cleaner gave an ETA that has not passed");
  if (!asked) missing.push("the cleaner has not been asked yet");
  else if (!reached) missing.push("the text asking them did not reach them");
  if (assignment.contact?.alertedAt === undefined || (asked && assignment.contact.alertedAt < assignment.contact.contactedAt!)) missing.push("the operator has not been alerted yet");
  if (now < steps.noShowAt) missing.push(steps.moved ? "the cleaner has not had the full wait since they were asked" : `${policy.noShowAfterMinutes} minutes have not passed since ${steps.deadlineAt === steps.windowEndsAt ? "the arrival window closed" : steps.deadlineAt === steps.etaAt ? "their ETA" : "they took the visit"}`);
  return { met: missing.length === 0, missing, reached };
}

export async function declareNoShow(ctx: MutationCtx, assignmentId: Id<"assignments">, actor: Actor, note?: string) {
  const loaded = await liveAssignment(ctx, assignmentId);
  if (loaded.assignment.checkIn) throw userError("This cleaner checked in, so this is not a no-show.");
  await vacate(ctx, loaded, "no_show", note?.trim().slice(0, 500) || "No check-in and no answer after the contact steps.", actor);
}

/** What is known about the question to the cleaner, for the person who is told. */
function askedWords(asked: Asked): string {
  const text = asked.text;
  if (text?.status === "delivered") return "The text asking them was delivered.";
  if (text?.status === "sent") return "The text asking them was sent; delivery is not confirmed.";
  if (text?.status === "unconfirmed") return "Nobody knows whether the text asking them went.";
  if (text?.status === "queued" || text?.status === "sending") return "The text asking them has not gone yet.";
  if (text?.status === "held") return `The text asking them is waiting: ${text.problem ?? "it goes when it can."}`;
  if (text?.status === "failed" || text?.status === "not_sent") return `The text asking them did not go: ${text.problem ?? text.status}.`;
  if (asked.awaitingReview) return "The text asking them waits for your approval, so nobody has asked them yet.";
  if (asked.skipped) return "Nobody has asked them: the text was not approved.";
  return `Nobody has asked them yet. ${asked.blocked ?? "The text could not be sent."}`;
}

/**
 * The steps for a missing check-in: ask the cleaner, tell a person, and only then consider a no-show. Each counts from
 * the one arrival clock. A cleaner who could not be asked (Dispatch paused, texts down, no approval) stays unasked,
 * however late it gets: a person is told the visit is at risk, and no no-show follows from the company's own silence.
 */
async function watchArrival(ctx: MutationCtx, loaded: Loaded, policy: DispatchPolicy, now: number) {
  const { job, company, cleaner } = loaded;
  let assignment = loaded.assignment;
  if (assignment.checkIn) return;
  const planned = arrivalClock(job, { late: assignment.late, respondedAt: assignment.respondedAt }, policy);
  if (now < planned.contactAt) return;

  const question = await missingCheckIn(ctx, loaded);
  let asked: Asked = { text: await latestText(ctx, company._id, question.key), awaitingReview: false, skipped: false, blocked: null };
  if (assignment.contact?.contactedAt === undefined) {
    asked = await askCleaner(ctx, loaded, question, {
      summary: `Ask ${cleaner.name} about the missing check-in for the visit on ${whenWords(job.startsAt, company.timezone)}`,
      reason: `${cleaner.name} has not checked in. ${planned.etaAt !== null && planned.etaAt >= planned.deadlineAt ? `Their ETA was ${clock(planned.etaAt, company.timezone)}` : planned.deadlineAt > planned.windowEndsAt ? `They took the visit at ${clock(planned.deadlineAt, company.timezone)}` : `The arrival window closed at ${clock(planned.windowEndsAt, company.timezone)}`}, and your wait before asking is ${policy.contactAfterMinutes} minutes.`,
      ifWaiting: `Nobody asks ${cleaner.name}. You are told at ${clock(planned.alertAt, company.timezone)} if there is still no check-in, and Dispatch cannot treat this as a no-show.`,
      decideBy: Math.max(planned.noShowAt, now + policy.noShowAfterMinutes * MINUTE),
    });
    assignment = (await ctx.db.get(assignment._id))!;
  }

  const contact = assignment.contact;
  const steps = arrivalClock(job, assignment, policy);
  const isAsked = contact?.contactedAt !== undefined;
  // Told once about each: that nobody could ask the cleaner, and that the cleaner was asked and has not answered.
  const alerted = contact?.alertedAt !== undefined && (!isAsked || contact.alertedAt >= contact.contactedAt!);
  if (!alerted) {
    if (now < (isAsked ? steps.alertAt : planned.alertAt)) return;
    await alertOperator(ctx, { ...loaded, assignment }, steps, asked, now);
    return;
  }

  if (contact?.stage !== "operator_alerted" || !isAsked) return;
  const conditions = noShowConditions(assignment, job, policy, now, asked.text);
  if (!conditions.met) return;
  const authority = await authorityFor(ctx, company._id, DECLARE_NO_SHOW);
  // Dispatch declares it only when allowed, and only when the cleaner was actually reached. Otherwise a person confirms.
  if (authority.kind === "level" && (authority.level === "execute" || authority.level === "execute_and_report")) {
    await declareNoShow(ctx, assignment._id, DISPATCH);
    return;
  }
  await ctx.db.patch(assignment._id, { contact: { ...contact, stage: "no_show_suspected", suspectedAt: now } });
  await recordEvent(ctx, { companyId: company._id, type: "assignment.no_show_suspected", actor: DISPATCH, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: cleaner._id, reached: conditions.reached } });
  const task = await liveTaskByKey(ctx, company._id, noCheckInKey(assignment._id));
  if (task) {
    const since = Math.round((now - steps.deadlineAt) / MINUTE);
    const words = `${cleaner.name} still has not checked in, ${since} minutes after ${startedFrom(steps, (at) => clock(at, company.timezone))}. ${askedWords(asked)} Confirm the no-show to start cover, or record that they are coming.`;
    await setTaskState(ctx, task, "needs_decision", { openQuestion: words.slice(0, 1000), dueAt: now }, DISPATCH, { sameStatus: true });
  }
}

/** Tells a person to call: with what is known about the text, how long the customer has waited, and what happens next. */
async function alertOperator(ctx: MutationCtx, loaded: Loaded, steps: ArrivalClock, asked: Asked, now: number) {
  const { assignment, job, company, cleaner } = loaded;
  const isAsked = assignment.contact?.contactedAt !== undefined;
  const customer = await ctx.db.get(job.customerId);
  const eta = steps.etaAt !== null && steps.etaAt > steps.windowEndsAt ? ` Their last ETA was ${clock(steps.etaAt, company.timezone)}.` : "";
  const question = `${cleaner.name} has not checked in for ${customer?.name ?? "a customer"}'s visit due ${arrivalWords(job, company.timezone)}.${eta} ${askedWords(asked)} Call ${cleaner.name}. The customer has been waiting since ${clock(steps.windowEndsAt, company.timezone)}. ${isAsked ? "This is not yet a no-show." : "This is not a no-show: they have not been asked."}`;
  // Nothing automatic is coming for a cleaner nobody asked, so a person has it now.
  const dueAt = isAsked ? steps.noShowAt : now;
  const existing = await liveTaskByKey(ctx, company._id, noCheckInKey(assignment._id));
  const taskId =
    existing?._id ??
    (await openTask(ctx, {
      companyId: company._id,
      agent: "dispatch",
      title: `No check-in: ${cleaner.name}, ${arrivalWords(job, company.timezone)}`,
      nextAction: "Reach the cleaner",
      dueAt,
      completionCondition: "The cleaner checked in or gave an ETA, or a no-show was declared and cover started",
      about: { table: "assignments", id: assignment._id },
      key: noCheckInKey(assignment._id),
      actor: DISPATCH,
    }));
  await ctx.db.patch(taskId, {
    trigger: isAsked ? "No check-in after the arrival window closed, and no answer to the text." : "No check-in after the arrival window closed, and nobody could ask the cleaner.",
    escalation: isAsked ? `From ${clock(steps.noShowAt, company.timezone)} a no-show can be declared and cover started.` : "Dispatch declares no no-show until the cleaner has been asked and has had time to answer. The visit is at risk until a person reaches them.",
  });
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question.slice(0, 1000), dueAt }, DISPATCH, { sameStatus: true });
  await ctx.db.patch(assignment._id, { contact: { ...assignment.contact, stage: "operator_alerted", alertedAt: now } });
  await recordEvent(ctx, { companyId: company._id, type: "assignment.no_check_in_alerted", actor: DISPATCH, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: cleaner._id, customerWaitingSince: steps.windowEndsAt, asked: isAsked } });
}

/** An approved question goes only if it is still the one to ask. Everything is read again now. */
export async function carryOutQuestion(ctx: MutationCtx, approval: Doc<"approvals">, proposal: { assignmentId: Id<"assignments">; question: PromptKind; cycleAt: number }): Promise<CarriedOut> {
  const now = Date.now();
  const assignment = await ctx.db.get(proposal.assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const own = await ctx.db.get(approval.companyId);
  const company = own && job ? await forVisit(ctx, own, job) : null;
  const cleaner = assignment ? await ctx.db.get(assignment.cleanerId) : null;
  let ok = false;
  let detail: string;
  if (!assignment || !job || !company || !cleaner || assignment.companyId !== approval.companyId) detail = "Not carried out. The assignment no longer exists.";
  else if (assignment.status !== "accepted") detail = `Not carried out. ${cleaner.name} is no longer assigned to this visit.`;
  else if (job.status !== "scheduled" && job.status !== "in_progress") detail = "Not carried out. The visit is closed.";
  else if (assignment.checkIn) detail = `Not carried out. ${cleaner.name} has already checked in.`;
  else if (proposal.question !== "missing_check_in" && (now >= job.startsAt || assignment.departed || assignment.late || (proposal.question === "reconfirm" && assignment.reconfirmed))) detail = `Not carried out. ${now >= job.startsAt ? "The visit has started." : `${cleaner.name} already told you.`}`;
  else {
    const loaded = { assignment, job, company, cleaner };
    const question = await questionFor(ctx, loaded, proposal.question);
    if (question.cycleAt !== proposal.cycleAt) detail = `Not carried out. ${proposal.question === "missing_check_in" ? `${cleaner.name} gave a new ETA` : "The visit moved"} after this was proposed.`;
    else {
      const asked = await askCleaner(ctx, loaded, question, { summary: approval.summary, reason: approval.reason, ifWaiting: approval.ifWaiting ?? "", decideBy: approval.decideBy });
      ok = asked.text !== null && asked.text.status !== "not_sent" && asked.text.status !== "failed";
      detail = ok ? `The text to ${cleaner.name} was handed to the text service.` : `Not carried out yet. ${asked.blocked ?? asked.text?.problem ?? "The text could not be sent."} It goes once it can, if it is still needed.`;
    }
  }
  await ctx.db.patch(approval._id, { carriedOut: { ok, detail, at: now } });
  await recordEvent(ctx, { companyId: approval.companyId, type: ok ? "approval.carried_out" : "approval.not_carried_out", actor: DISPATCH, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
  return { ok, detail };
}

async function watchOverrun(ctx: MutationCtx, loaded: Loaded, now: number) {
  const { assignment, job, cleaner } = loaded;
  if (!assignment.checkIn || assignment.completion || now <= job.endsAt) return;
  const affected = await affectedLaterJobs(ctx, loaded, now);
  await raiseDownstream(ctx, loaded, affected, `${cleaner.name} is still on the earlier visit past its end time.`);
}

/** Looks at one job's accepted crew: reminder due, arrival overdue, running over. Safe to run again. */
export async function watchJob(ctx: MutationCtx, jobId: Id<"jobs">): Promise<void> {
  const job = await ctx.db.get(jobId);
  if (!job || job.migration?.held || (job.status !== "scheduled" && job.status !== "in_progress")) return;
  const own = await ctx.db.get(job.companyId);
  if (!own) return;
  const company = await forVisit(ctx, own, job);
  const policy = dispatchPolicy(company);
  const now = Date.now();
  // The client's reminder, whether or not anyone has taken the visit yet.
  if (noticesReleased()) await remindClient(ctx, own, job, now);
  for (const row of await jobAssignments(ctx, job)) {
    if (row.status !== "accepted") continue;
    const assignment = (await ctx.db.get(row._id))!;
    if (assignment.status !== "accepted") continue;
    const cleaner = await ctx.db.get(assignment.cleanerId);
    if (!cleaner) continue;
    const loaded = { assignment, job, company, cleaner };
    await remind(ctx, loaded, policy, now);
    await askBeforeVisit(ctx, { ...loaded, assignment: (await ctx.db.get(assignment._id))! }, now);
    await watchArrival(ctx, { ...loaded, assignment: (await ctx.db.get(assignment._id))! }, policy, now);
    const after = await ctx.db.get(assignment._id);
    if (after && after.status === "accepted") await watchOverrun(ctx, { ...loaded, assignment: after }, now);
    const current = await ctx.db.get(assignment._id);
    if (current && current.status === "accepted") await photoCadence(ctx, { ...loaded, assignment: current }, now, DISPATCH);
    if (current && current.status === "accepted" && noticesReleased()) await chaseReport(ctx, own, (await ctx.db.get(jobId))!, current, cleaner, now);
  }
}

// ── Completion ───────────────────────────────────────────────────────────────────────────────────

export { jobChecklist, jobEvidence };

/** One thing that stands between this cleaner and submitting the job as done. */
export type Gap = { code: "check_in" | "tasks" | "before" | "after" | "item_photo" | "area_photos" | "area_outcome"; text: string; itemId?: Id<"checklistItems">; areaKey?: string };

/**
 * Whether this cleaner confirms the visit's areas: the crew lead does. With no lead on the visit (they dropped out),
 * whoever is on it can, so the visit is never stuck on someone who isn't there.
 */
export function confirmsAreas(assignment: Pick<Doc<"assignments">, "role">, crew: readonly Pick<Doc<"assignments">, "status" | "role">[]): boolean {
  return (assignment.role ?? "lead") === "lead" || !crew.some((row) => row.status === "accepted" && (row.role ?? "lead") === "lead");
}

/** What still stands between this cleaner and submitting the job as done. Empty means nothing. */
export async function completionGapList(ctx: QueryCtx | MutationCtx, loaded: Pick<Loaded, "assignment" | "job" | "company">): Promise<Gap[]> {
  const { assignment, job, company } = loaded;
  const policy = dispatchPolicy(company);
  const gaps: Gap[] = [];
  if (!assignment.checkIn) gaps.push({ code: "check_in", text: "Check in first." });
  const items = await jobChecklist(ctx, job);
  const pending = totalsOf(items).left;
  if (pending > 0) gaps.push({ code: "tasks", text: `${pending} checklist ${pending === 1 ? "item is" : "items are"} not done or skipped.` });
  const evidence = await jobEvidence(ctx, job);
  // The Owner's choice: the visit's photos, from anyone on it, or this cleaner's own.
  const counted = policy.photosPerCleaner ? evidence.filter((row) => row.assignmentId === assignment._id) : evidence;
  const before = counted.filter((row) => row.kind === "before").length;
  const after = counted.filter((row) => row.kind === "after").length;
  if (before < policy.beforePhotosRequired) gaps.push({ code: "before", text: `${policy.beforePhotosRequired - before} more before ${policy.beforePhotosRequired - before === 1 ? "photo" : "photos"} needed.` });
  if (after < policy.afterPhotosRequired) gaps.push({ code: "after", text: `${policy.afterPhotosRequired - after} more after ${policy.afterPhotosRequired - after === 1 ? "photo" : "photos"} needed.` });
  const pictured = new Set(evidence.map((row) => row.checklistItemId));
  for (const item of items) {
    if (item.requiresPhoto && item.state === "done" && !pictured.has(item._id)) gaps.push({ code: "item_photo", text: `"${item.label}" needs a photo.`, itemId: item._id });
  }
  const areas = await jobAreas(ctx, job);
  if (areas.length === 0) return gaps;
  const crew = (await jobAssignments(ctx, job)).filter((row) => row.status === "accepted");
  const mine = confirmsAreas(assignment, crew);
  // A lead who already reported can't confirm any more. Their teammate isn't asked to call the visit incomplete for it:
  // the area stays unconfirmed for the office to see.
  const leadReported = crew.some((row) => row._id !== assignment._id && (row.role ?? "lead") === "lead" && row.completion);
  const nameOf = areaNames(items, areas);
  for (const area of areas) {
    const name = nameOf(area);
    const count = (kind: "before" | "after") => evidence.filter((row) => row.kind === kind && row.areaKey === area.key).length;
    const missing = missingPair(count("before"), count("after"));
    if (area.confirm) {
      if (!area.outcome) {
        if (mine) gaps.push({ code: "area_outcome", text: `"${name}" isn't confirmed. Mark it complete, partial or not done.`, areaKey: area.key });
        else if (!leadReported) gaps.push({ code: "area_outcome", text: `The crew lead hasn't confirmed "${name}" yet.`, areaKey: area.key });
      } else if (area.outcome.status === "complete" && missing) gaps.push({ code: "area_photos", text: `"${name}" is marked complete and needs ${missing}.`, areaKey: area.key });
    } else if (area.photos && missing) gaps.push({ code: "area_photos", text: `"${name}" needs ${missing}.`, areaKey: area.key });
  }
  return gaps;
}

export async function completionGaps(ctx: QueryCtx | MutationCtx, loaded: Pick<Loaded, "assignment" | "job" | "company">): Promise<string[]> {
  return (await completionGapList(ctx, loaded)).map((gap) => gap.text);
}

export const reviewKey = (jobId: Id<"jobs">) => `quality.review:${jobId}`;

/**
 * The cleaner reports the job done, or done with something left. This is a report. The visit goes to
 * Quality for review; the job is not closed, nothing is approved, and no payment or payout follows from it.
 */
export async function submitCompletion(ctx: MutationCtx, assignmentId: Id<"assignments">, input: { incomplete: boolean; note?: string }, actor: Actor) {
  const loaded = await liveAssignment(ctx, assignmentId);
  const { assignment, job, company, cleaner } = loaded;
  if (assignment.completion) return { status: "already_submitted" as const, submittedAt: assignment.completion.submittedAt };
  const note = input.note?.trim().slice(0, 1000) || undefined;
  if (!assignment.checkIn) throw userError("Check in before you submit the job.");
  if (input.incomplete) {
    if (!note || note.length < 3) throw userError("Say what could not be finished.");
  } else {
    const gaps = await completionGaps(ctx, loaded);
    if (gaps.length > 0) throw userError(`Not ready to submit. ${gaps.join(" ")} If something cannot be finished, submit it as incomplete and say why.`);
  }
  const now = Date.now();
  await ctx.db.patch(assignment._id, { completion: { submittedAt: now, incomplete: input.incomplete, note } });
  await endByCompletion(ctx, loaded, actor);
  await recordEvent(ctx, { companyId: company._id, type: "assignment.completion_submitted", actor, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: cleaner._id, incomplete: input.incomplete } });
  if (input.incomplete && note) {
    await ctx.db.insert("jobReports", { companyId: company._id, jobId: job._id, assignmentId: assignment._id, cleanerId: cleaner._id, kind: "incomplete", text: note, status: "awaiting_decision", createdAt: now });
  }

  return { status: "submitted_for_review" as const, submittedAt: now, waitingOnCrew: await reportWhenEveryoneHas(ctx, company, job, actor, true) };
}

/**
 * The visit goes to review once everyone who is on it has reported. Asked when a cleaner submits, and when one leaves: a
 * visit whose last cleaner still to report was taken off used to wait for them for good, and could not be reviewed or
 * closed. Answers how many are still to report.
 */
export async function reportWhenEveryoneHas(ctx: MutationCtx, company: Doc<"companies">, at: Pick<Doc<"jobs">, "_id">, actor: Actor, submitted = false): Promise<number> {
  const job = await ctx.db.get(at._id);
  if (!job || job.status !== "in_progress") return 0;
  const crew = (await jobAssignments(ctx, job)).filter((row) => row.status === "accepted");
  const waitingOn = crew.filter((row) => !row.completion).length;
  // Someone leaving a visit already in review changes nothing. A later report (a replacement's) goes to review with what it adds.
  if (waitingOn > 0 || crew.length === 0 || (job.completionReportedAt !== undefined && !submitted)) return waitingOn;
  const now = Date.now();
  await ctx.db.patch(job._id, { completionReportedAt: now });
  await recordEvent(ctx, { companyId: company._id, type: "job.completion_reported", actor, subject: { table: "jobs", id: job._id }, data: { crew: crew.length } });
  const items = await jobChecklist(ctx, job);
  const evidence = await jobEvidence(ctx, job);
  const skipped = items.filter((item) => item.state === "skipped").length;
  const areas = (await jobAreas(ctx, job)).filter((area) => area.confirm);
  // Complete counts only with the photos that prove it still there.
  const proof = (key: string) => missingPair(evidence.filter((row) => row.kind === "before" && row.areaKey === key).length, evidence.filter((row) => row.kind === "after" && row.areaKey === key).length);
  const open = areas.filter((area) => area.outcome?.status !== "complete" || proof(area.key) !== null);
  const nameOf = areaNames(items, areas);
  const exceptions = crew.filter((row) => row.completion?.incomplete).length;
  const customer = await ctx.db.get(job.customerId);
  await handOff(ctx, {
    companyId: company._id,
    to: "quality",
    key: reviewKey(job._id),
    title: `Review the completed visit for ${customer?.name ?? "a customer"} on ${whenWords(job.startsAt, company.timezone)}`,
    question:
      `The crew reported this visit complete. Checklist: ${items.filter((item) => item.state === "done").length} done, ${skipped} skipped, of ${items.length}. ` +
      `Photos: ${evidence.filter((row) => row.kind === "before").length} before, ${evidence.filter((row) => row.kind === "after").length} after. ` +
      `${areas.length ? `Areas confirmed complete: ${areas.length - open.length} of ${areas.length}${open.length ? ` (${open.slice(0, 5).map((area) => `${nameOf(area)}: ${!area.outcome ? "not confirmed" : area.outcome.status === "complete" ? `marked complete without ${proof(area.key)}` : OUTCOME_WORDS[area.outcome.status].toLowerCase()}`).join("; ")}${open.length > 5 ? "; and more" : ""})` : ""}. ` : ""}` +
      `${exceptions > 0 ? `${exceptions} crew ${exceptions === 1 ? "member" : "members"} reported work left unfinished. ` : ""}Review it, then close the visit or send it back. Nothing has been approved or paid.`,
    trigger: "Every cleaner on the visit submitted completion.",
    completionCondition: "A person reviewed the evidence and closed the visit or arranged corrective work",
    escalation: "The visit stays open and unpaid until someone reviews it.",
    dueAt: now + 24 * 60 * MINUTE,
    about: { table: "jobs", id: job._id },
    actor: DISPATCH,
  });
  // Quality reviews the visit against the standard that applied. A manager still closes it.
  await qualityOnCompletionReported(ctx, (await ctx.db.get(job._id))!);
  return 0;
}
