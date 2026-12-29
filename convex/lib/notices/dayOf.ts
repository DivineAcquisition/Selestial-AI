/**
 * What a client hears around the day of a visit: reminders beforehand, that someone is on the way, that they are running
 * late, that they arrived (docs/notifications/01-matrix.md). It runs inside the looks Dispatch already takes at each visit
 * every five minutes, and at the moments a cleaner speaks; there is no second clock.
 *
 * Nothing is planned ahead. Each look works out from the visit as it is now which reminder is due, so a visit that moved,
 * was cancelled or was booked late needs no old reminder found and taken back.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { arrivalEndsAt } from "../dispatch/arrival";
import { requiredCrew } from "../dispatch/crew";
import { handOff } from "../dispatch/handoffs";
import { recordEvent, type Actor } from "../events";
import { liveTaskByKey, setTaskState } from "../taskState";
import { claimedRun, ownerOf } from "../workflows/custom/claims";
import { REMINDERS, RULES, type RuleKey } from "./catalog";
import { askOffice, neverApproved, delayTaskKey, obligationByKey, obligationKey, owe, supersede, type Obligation } from "./engine";
import { shortClock, visitPageLink, visitVars, whenOf } from "./facts";
import { tellOfficeOfNotice } from "./office";
import { noticeSettingsOf, ruleOf, running, stateOf, type Rule } from "./settings";
import { stillTrue } from "./truth";

type Ctx = QueryCtx | MutationCtx;
type Reminder = (typeof REMINDERS)[number];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
const SYSTEM: Actor = { kind: "system" };

/** How long after its time a reminder may still start. Past this it was missed, and the next one speaks for itself. */
const FRESH: Record<Reminder, number> = { reminder_early: 6 * HOUR, reminder_day_before: 6 * HOUR, reminder_morning: HOUR, reminder_arrival: 20 * MINUTE };
/** How long before the visit each stops being any use, when it had to wait. */
const USEFUL_UNTIL: Record<Reminder, number> = { reminder_early: 30 * HOUR, reminder_day_before: 3 * HOUR, reminder_morning: HOUR, reminder_arrival: 0 };
/** A new estimate this close to the last one they were told isn't worth another message. */
const MATERIAL_MS = 10 * MINUTE;

export type ReminderPlan = { key: Reminder; at: number; state: "due" | "later"; owner: string | null };

/** Whether a client is reminded of this visit at all: someone's home. A building's nightly shift or a rental's turnover is not a surprise to anyone. */
async function reminded(ctx: Ctx, job: Doc<"jobs">): Promise<boolean> {
  if (job.status !== "scheduled" || job.migration?.held) return false;
  const property = await ctx.db.get(job.propertyId);
  if (!property || property.status !== "active") return false;
  if (property.kind === "short_term_rental") return false;
  if (property.kind !== "commercial") return true;
  // A one-off at an office is worth a reminder. A standing schedule there isn't.
  const standing = job.planId ?? (await ctx.db.query("planVisits").withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id)).first());
  return !standing;
}

/** Whether the visit is one of a series. */
const recurring = async (ctx: Ctx, job: Doc<"jobs">): Promise<boolean> => Boolean(job.planId) || (await ctx.db.query("planVisits").withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id)).first()) !== null;

/** Whether an earlier reminder of this visit, at this time, is known to have arrived. */
async function heardAlready(ctx: Ctx, job: Doc<"jobs">): Promise<boolean> {
  const rows = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .take(50);
  return rows.some((row) => (REMINDERS as readonly RuleKey[]).includes(row.rule) && row.visitAt === job.startsAt && (row.state === "delivered" || row.state === "met"));
}

/**
 * The reminder that is due at this look, if any: the latest one whose time has come. When a later one's time has come an
 * earlier one that never went is over, so a visit booked this morning is never sent three reminders at once.
 */
async function dueReminder(ctx: Ctx, job: Doc<"jobs">, rules: Record<Reminder, Rule>, now: number): Promise<{ key: Reminder; at: number } | null> {
  // When the client last learned the time: a reminder due before that would only repeat it.
  const knownAt = Math.max(job.createdAt, job.movedAt ?? 0);
  const series = await recurring(ctx, job);
  for (const key of REMINDERS) {
    const rule = rules[key];
    if (!rule.enabled || (key === "reminder_early" && series)) continue;
    const at = job.startsAt - (rule.minutes ?? 0) * MINUTE;
    if (now < at) continue;
    if (knownAt > at || now - at > FRESH[key]) return null;
    if (key === "reminder_morning" && (await heardAlready(ctx, job))) return null;
    return { key, at };
  }
  return null;
}

/** Looks at one visit for the reminder that is due. Safe to run as often as anyone likes. */
export async function remindClient(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, now: number): Promise<Obligation | null> {
  if (now >= job.startsAt) return null;
  const settings = await noticeSettingsOf(ctx, company._id);
  if (stateOf(settings) === "off" || settings?.paused || company.suspendedAt || !(await reminded(ctx, job))) return null;
  const rules = Object.fromEntries(REMINDERS.map((key) => [key, ruleOf(settings, key)])) as Record<Reminder, Rule>;
  const due = await dueReminder(ctx, job, rules, now);
  if (!due) return null;
  const customer = await ctx.db.get(job.customerId);
  if (!customer || customer.status !== "active") return null;
  const moment = `${job._id}:${job.startsAt}`;
  if (await obligationByKey(ctx, company._id, obligationKey({ rule: due.key, moment, customer }))) return null;
  // One of the company's own workflows reminds this client about this visit: it keeps that work, and this says so.
  const claim = RULES[due.key].claim;
  const run = claim ? await claimedRun(ctx, company, job._id, claim) : null;
  const base = { company, rule: due.key, moment, customer, jobId: job._id, visitAt: job.startsAt, expiresAt: job.startsAt - USEFUL_UNTIL[due.key], vars: await visitVars(ctx, company, customer, job), actor: DISPATCH };
  if (run) {
    const owner = await ownerOf(ctx, run);
    return owe(ctx, { ...base, met: { owner: { kind: "workflow", name: owner.workflow, id: run.workflowId }, why: `Your workflow \u201c${owner.workflow}\u201d reminds this client.` } });
  }
  // An earlier reminder still waiting for morning is overtaken by this one.
  await supersede(ctx, company._id, { jobId: job._id }, "A later reminder took its place.", { rules: REMINDERS });
  return owe(ctx, { ...base, careLinkId: await visitPageLink(ctx, company, job, DISPATCH) });
}

/** The next reminder this visit is due, for the screen. Works from the same rules as the sending. */
export async function nextReminder(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, now: number): Promise<ReminderPlan | null> {
  const settings = await noticeSettingsOf(ctx, company._id);
  if (stateOf(settings) !== "on" || settings?.paused || now >= job.startsAt || !(await reminded(ctx, job))) return null;
  const knownAt = Math.max(job.createdAt, job.movedAt ?? 0);
  const series = await recurring(ctx, job);
  const run = await claimedRun(ctx, company, job._id, "visit.client_updates");
  const owner = run ? (await ownerOf(ctx, run)).workflow : null;
  for (const key of [...REMINDERS].reverse()) {
    const rule = ruleOf(settings, key);
    if (!rule.enabled || (key === "reminder_early" && series)) continue;
    const at = job.startsAt - (rule.minutes ?? 0) * MINUTE;
    if (at > now && knownAt <= at) return { key, at, state: "later", owner };
  }
  return null;
}

// ── On the way ───────────────────────────────────────────────────────────────────────────────────

type Loaded = { assignment: Doc<"assignments">; job: Doc<"jobs">; company: Doc<"companies">; cleaner: Doc<"cleaners"> };

/** "Your cleaner is", or on a crew "One of your 3 cleaners is": one person leaving says nothing about the others. No name: a client is never sent a cleaner's name here. */
const whoWords = (job: Doc<"jobs">): string => (requiredCrew(job) > 1 ? `One of your ${requiredCrew(job)} cleaners is` : "Your cleaner is");

/** A cleaner said they left for this visit, in time for its window. Once for the visit, however many of the crew say so. */
export async function clientOnTheWay(ctx: MutationCtx, loaded: Loaded, etaAt: number | undefined): Promise<Obligation | null> {
  const { assignment, job, company } = loaded;
  if (!(await running(ctx, company._id, "on_the_way")) || job.status !== "scheduled") return null;
  // Setting out after the window with no time given: "arriving between 9 and 11" would be untrue, and there is nothing else to say.
  if (etaAt === undefined && Date.now() >= arrivalEndsAt(job)) return null;
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return null;
  const vars = await visitVars(ctx, company, customer, job);
  const { timezone, zone, window } = await whenOf(ctx, company, job);
  const eta = etaAt === undefined ? null : `${shortClock(etaAt, timezone)}${zone}`;
  return owe(ctx, {
    company,
    rule: "on_the_way",
    moment: `${job._id}:${job.startsAt}`,
    customer,
    jobId: job._id,
    assignmentId: assignment._id,
    visitAt: job.startsAt,
    ...(etaAt !== undefined ? { etaAt } : {}),
    expiresAt: Math.max(arrivalEndsAt(job), etaAt ?? 0),
    vars: vars && { ...vars, who: whoWords(job), arrival: eta ? `around ${eta}` : window, eta: eta ?? window },
    actor: DISPATCH,
  });
}

// ── Running late ─────────────────────────────────────────────────────────────────────────────────

/**
 * A cleaner now expects to arrive after the window the client was promised. The to-do with the draft is Dispatch's, as it
 * was (lib/dispatch/live.ts recordEta); this decides whether the client can be told without waiting for it:
 *
 *   Ask me first     the draft waits for a person, with a time to act by, and is passed on before the window ends
 *   Act and notify   it goes, and the action is reported
 *   Act automatically it goes, and is on the visit's record
 *   Off, paused, or not on the plan: nothing goes, and the to-do stands
 *
 * The latest estimate replaces the one before. Told once already, they hear again only when it moved by ten minutes or more.
 */
export async function clientLate(ctx: MutationCtx, loaded: Loaded, etaAt: number): Promise<Obligation | null> {
  const { assignment, job, company } = loaded;
  const on = await running(ctx, company._id, "running_late");
  if (!on) return null;
  const now = Date.now();
  await supersede(ctx, company._id, { jobId: job._id }, "They gave another arrival time before this went.", { rules: ["running_late", "on_the_way"], assignmentId: assignment._id });
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return null;
  const told = (
    await ctx.db
      .query("noticeObligations")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
      .order("desc")
      .take(50)
  ).find((row) => row.rule === "running_late" && row.assignmentId === assignment._id && (row.state === "sent" || row.state === "delivered"));
  if (told?.etaAt !== undefined && Math.abs(told.etaAt - etaAt) < MATERIAL_MS) {
    await closeDelay(ctx, loaded, "The client already knows about this arrival time.");
    return null;
  }
  const authority = await authorityFor(ctx, company._id, "dispatch.notify_running_late");
  if (authority.kind !== "level" || authority.level === "off") return null;
  const vars = await visitVars(ctx, company, customer, job);
  const { timezone, zone } = await whenOf(ctx, company, job);
  const windowEndsAt = arrivalEndsAt(job);
  const waits = authority.level === "propose";
  // Before the window ends whenever there is time to: five minutes, or half of what is left if that is less.
  const interval = (on.rule.minutes ?? 5) * MINUTE;
  const left = windowEndsAt - now;
  const dueAt = now + Math.max(MINUTE, left > 0 ? Math.min(interval, Math.floor(left / 2)) : Math.min(interval, 2 * MINUTE));
  const row = await owe(ctx, {
    company,
    rule: "running_late",
    moment: `${job._id}:${assignment._id}:${Math.round(etaAt / MINUTE)}`,
    customer,
    jobId: job._id,
    assignmentId: assignment._id,
    visitAt: job.startsAt,
    etaAt,
    expiresAt: etaAt,
    vars: vars && { ...vars, eta: `${shortClock(etaAt, timezone)}${zone}` },
    actor: DISPATCH,
    ...(waits ? { review: { dueAt } } : {}),
  });
  if (!row) return null;
  if (row.state === "awaiting_approval") {
    await ctx.scheduler.runAt(dueAt, internal.notices.reviewDue, { obligationId: row._id });
    // The to-do about it shows these words, not a second draft of its own: whoever opens either reads one message.
    const task = await liveTaskByKey(ctx, company._id, delayTaskKey(assignment._id, job.startsAt));
    if (task) {
      const draft = row.draft!.words.sms || row.draft!.words.email;
      await setTaskState(ctx, task, "needs_decision", { openQuestion: `${loaded.cleaner.name} expects to arrive about ${shortClock(etaAt, timezone)}${zone}. This is written and waits on the visit: \u201c${draft}\u201d Approve it there, or call them and mark them as told.`.slice(0, 1000) }, DISPATCH, { sameStatus: true });
      await ctx.db.patch(row._id, { taskId: task._id });
    }
    return (await ctx.db.get(row._id))!;
  }
  if (row.state === "pending") {
    await closeDelay(ctx, loaded, "A message with the new arrival time is on its way to the client.");
    if (authority.level === "execute_and_report") await recordEvent(ctx, { companyId: company._id, type: "dispatch.reported", actor: DISPATCH, subject: { table: "assignments", id: assignment._id }, data: { action: "dispatch.notify_running_late", jobId: job._id, cleanerId: assignment.cleanerId, ref: row._id, stage: "queued" } });
  }
  return row;
}

async function closeDelay(ctx: MutationCtx, loaded: Pick<Loaded, "assignment" | "job" | "company">, outcome: string): Promise<void> {
  const task = await liveTaskByKey(ctx, loaded.company._id, delayTaskKey(loaded.assignment._id, loaded.job.startsAt));
  if (task) await setTaskState(ctx, task, "done", { outcome, closedAt: Date.now(), withPersonSince: null }, DISPATCH);
}

/**
 * The time a draft had to be decided by has come. Still waiting, and still true: someone else is told, once. It is looked at
 * again when the arrival time it names has passed: by then it can't be sent, and it stops looking as if it still might be.
 */
export async function reviewOverdue(ctx: MutationCtx, row: Obligation): Promise<"raised" | "settled"> {
  if (row.state !== "awaiting_approval") return "settled";
  if (row.expiresAt !== undefined && Date.now() >= row.expiresAt) {
    await neverApproved(ctx, row);
    return "settled";
  }
  if (row.escalatedAt !== undefined) return "settled";
  const untrue = await stillTrue(ctx, row, Date.now());
  if (untrue) {
    await supersede(ctx, row.companyId, { jobId: row.jobId }, untrue, { rules: [row.rule], ...(row.assignmentId ? { assignmentId: row.assignmentId } : {}) });
    return "settled";
  }
  await ctx.db.patch(row._id, { escalatedAt: Date.now() });
  if (row.expiresAt !== undefined) await ctx.scheduler.runAt(row.expiresAt, internal.notices.reviewDue, { obligationId: row._id });
  await askOffice(ctx, row, "A message about a late cleaner is still waiting for someone to approve it.");
  await tellOfficeOfNotice(ctx, row, "customer_update_due", "office_update_overdue", "review");
  await recordEvent(ctx, { companyId: row.companyId, type: "notice.review_overdue", actor: SYSTEM, subject: { table: "jobs", id: row.jobId! }, data: { rule: row.rule, obligationId: row._id } });
  return "raised";
}

// ── Arrived, replaced ────────────────────────────────────────────────────────────────────────────

/** Somebody is at the door: what still waited to be said about them being late or on the way is over. */
export async function clientArrived(ctx: MutationCtx, loaded: Loaded, now: number): Promise<void> {
  const { assignment, job, company } = loaded;
  await supersede(ctx, company._id, { jobId: job._id }, "They had arrived before this went.", { rules: ["on_the_way", ...REMINDERS] });
  await supersede(ctx, company._id, { jobId: job._id }, "They had arrived before this went.", { rules: ["running_late"], assignmentId: assignment._id });
  await closeDelay(ctx, loaded, "The cleaner arrived, so there is no delay left to tell the client about.");
  if (!(await running(ctx, company._id, "arrived"))) return;
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return;
  const vars = await visitVars(ctx, company, customer, job);
  const { timezone, zone } = await whenOf(ctx, company, job);
  // The first of a crew to check in is the arrival. The rest add nothing the client needs to be texted about.
  await owe(ctx, { company, rule: "arrived", moment: `${job._id}:${job.startsAt}`, customer, jobId: job._id, assignmentId: assignment._id, visitAt: job.startsAt, expiresAt: now + HOUR, vars: vars && { ...vars, time: `${shortClock(now, timezone)}${zone}` }, actor: SYSTEM });
}

/**
 * A cleaner is off the visit, whoever ended it. Nothing that names when they arrive goes any more. A to-do about their delay
 * already says to tell the client who comes next (lib/dispatch/prompts.ts endPrompts). If the client was given their arrival
 * time and nobody is asked anything, somebody is asked now: the last thing the client heard is no longer true.
 */
export async function clientVacated(ctx: MutationCtx, assignment: Doc<"assignments">): Promise<void> {
  const job = await ctx.db.get(assignment.jobId);
  if (!job || job.status !== "scheduled") return;
  const rows = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .take(100);
  // On a crew, "one of your cleaners is on the way" may still be true of another.
  const about: readonly RuleKey[] = requiredCrew(job) > 1 ? ["running_late"] : ["running_late", "on_the_way"];
  let heard = false;
  for (const row of rows) {
    if (row.assignmentId !== assignment._id || row.visitAt !== job.startsAt || !about.includes(row.rule)) continue;
    if (row.state === "sent" || row.state === "delivered" || row.state === "unknown" || row.state === "met") heard = true;
    else if (row.state === "pending") heard ||= (await ctx.db.query("messages").withIndex("by_obligation", (q) => q.eq("obligationId", row._id)).take(20)).some((message) => message.status === "sending");
  }
  await supersede(ctx, job.companyId, { jobId: job._id }, "That cleaner is no longer on the visit, so their arrival time is no longer right.", { rules: ["on_the_way", "running_late"], assignmentId: assignment._id, keepAsk: true });
  const key = delayTaskKey(assignment._id, job.startsAt);
  if (!heard || (await liveTaskByKey(ctx, job.companyId, key))) return;
  const [customer, cleaner] = [await ctx.db.get(job.customerId), await ctx.db.get(assignment.cleanerId)];
  const name = customer?.name ?? "the customer";
  await handOff(ctx, {
    companyId: job.companyId,
    to: "customer_care",
    key,
    title: `Tell ${name} their cleaner has changed`,
    question: `${name} was given ${cleaner?.name ?? "the cleaner"}'s arrival time, and ${cleaner?.name ?? "that cleaner"} is no longer on this visit. Tell them what happens next once you know who is coming.`,
    trigger: "The cleaner whose arrival time the client was given is no longer on the visit.",
    completionCondition: "The client has been told what happens next, or a person decided not to",
    escalation: "If nobody acts, the client goes on expecting the wrong arrival time.",
    dueAt: Math.max(arrivalEndsAt(job), Date.now()),
    about: { table: "jobs", id: job._id },
    actor: DISPATCH,
  });
}

/** Every job from two to four days ahead, for companies that remind early. Dispatch's own look covers the two days before a visit. */
export const EARLY_FROM_MS = 49 * HOUR;
export const EARLY_TO_MS = 97 * HOUR;
export type EarlyCompany = Id<"companies">;
