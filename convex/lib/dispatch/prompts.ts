/**
 * Questions Dispatch asks one accepted cleaner about their own visit: are you still coming (the day before), have you
 * left (shortly before), and where are you (no check-in). One path for all of them, so each is asked once per visit,
 * under the same permission, and only while it is still worth asking.
 *
 * Nothing is recorded as asked until the provider takes the text (`afterPromptSent`, called by the sender). A question
 * that waits (Dispatch paused, quiet hours, an approval, an outage) stays unasked, and the next sweep looks again at
 * the record as it is then. Being asked again after an ETA is a new question under a new key.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { requestApproval } from "../approvalQueue";
import { authorityFor, pausedWords } from "../authority";
import { atSiteClock } from "../commercial/facilities";
import { recordEvent, type Actor } from "../events";
import { messageByKey, queueMessage, type MessagePurpose } from "../messaging/outbox";
import { arrivalClock, arrivalEndsAt, inCycle, nudgeKey, reachedBy } from "./arrival";
import { claimText } from "./focusLinks";
import { liveLink } from "./links";
import { dispatchPolicy } from "./policy";
import { elapsed, forVisit } from "./residential";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { clock as clockWords, dayName } from "../time";
import type { EndCause } from "../statuses";
import { checkInNudgeSms, departureSms, reconfirmSms } from "./sms";

const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
const SYSTEM: Actor = { kind: "system" };
export const SEND_REMINDER = "dispatch.send_reminder";

export type PromptKind = keyof NonNullable<Doc<"assignments">["prompts"]>;
type Loaded = { assignment: Doc<"assignments">; job: Doc<"jobs">; company: Doc<"companies">; cleaner: Doc<"cleaners"> };

type Question = { kind: PromptKind; purpose: MessagePurpose; key: string; cycleAt: number; linkPath: string; body: string };

const MINUTE = 60_000;
/** The texts that put a question to a cleaner, so a later answer can end the ones still waiting. */
const QUESTION_TEXTS: Record<PromptKind, MessagePurpose> = { missing_check_in: "check_in_nudge", reconfirm: "reconfirm", departure: "departure_check" };

/** One question about this visit as it stands now. `cycleAt` names what is asked about: a move or a new ETA asks afresh. */
export async function questionFor(ctx: QueryCtx | MutationCtx, loaded: Loaded, kind: PromptKind): Promise<Question> {
  const { assignment, job, company, cleaner } = loaded;
  const policy = dispatchPolicy(company);
  const words = { company: await atSiteClock(ctx, company, job), job, cleaner: cleaner.name };
  switch (kind) {
    case "missing_check_in": {
      const clock = arrivalClock(job, assignment, policy);
      return { kind, purpose: "check_in_nudge", key: nudgeKey(assignment._id, clock), cycleAt: clock.deadlineAt, linkPath: "/delay", body: checkInNudgeSms({ ...words, own: policy.texts.checkInNudge }) };
    }
    case "reconfirm":
      return { kind, purpose: "reconfirm", key: `reconfirm:${assignment._id}:${job.startsAt}`, cycleAt: job.startsAt, linkPath: "", body: reconfirmSms({ ...words, own: policy.texts.reconfirm }) };
    case "departure":
      return { kind, purpose: "departure_check", key: `departure:${assignment._id}:${job.startsAt}`, cycleAt: job.startsAt, linkPath: "", body: departureSms({ ...words, own: policy.texts.departure }) };
  }
}
export const missingCheckIn = (ctx: QueryCtx | MutationCtx, loaded: Loaded) => questionFor(ctx, loaded, "missing_check_in");

/** The newest text planned under this question, a retry after a refusal included. */
export async function latestText(ctx: MutationCtx, companyId: Id<"companies">, key: string): Promise<Doc<"messages"> | null> {
  let row = await messageByKey(ctx, companyId, key);
  while (row?.status === "not_sent") {
    const next: Doc<"messages"> | null = await messageByKey(ctx, companyId, `${key}:after:${row._id}`);
    if (!next) break;
    row = next;
  }
  return row;
}

export type Asked = { text: Doc<"messages"> | null; awaitingReview: boolean; skipped: boolean; blocked: string | null };

/**
 * Asks, or says why not. Safe to call on every sweep: a question already planned, waiting for a decision or decided
 * against is left as it is, and one that could not go is tried once more only when a text to them could go now.
 */
export async function askCleaner(ctx: MutationCtx, loaded: Loaded, question: Question, review: { summary: string; reason: string; ifWaiting: string; decideBy: number }): Promise<Asked> {
  const { assignment, job, company, cleaner } = loaded;
  const text = await latestText(ctx, company._id, question.key);
  if (text && text.status !== "not_sent") return { text, awaitingReview: false, skipped: false, blocked: null };

  const mine = assignment.prompts?.[question.kind];
  const decided = mine && mine.cycleAt === question.cycleAt && mine.approvalId ? await ctx.db.get(mine.approvalId) : null;
  if (decided?.status === "pending") return { text, awaitingReview: true, skipped: false, blocked: null };
  if (decided?.status === "skipped" || decided?.status === "changed" || decided?.status === "expired") return { text, awaitingReview: false, skipped: true, blocked: null };

  const authority = await authorityFor(ctx, company._id, SEND_REMINDER);
  if (authority.kind === "paused") return { text, awaitingReview: false, skipped: false, blocked: pausedWords("Dispatch", authority.by) };
  if (authority.kind === "unavailable") return { text, awaitingReview: false, skipped: false, blocked: authority.why };
  if (authority.kind !== "level" || authority.level === "off") return { text, awaitingReview: false, skipped: false, blocked: "Dispatch is not allowed to text cleaners about their visits." };

  // A person said yes, and it could not go then: it goes once a text can, without asking them again.
  if (authority.level === "propose" && decided?.status !== "approved") {
    if (text) return { text, awaitingReview: false, skipped: false, blocked: text.problem ?? null };
    const approvalId = await requestApproval(ctx, {
      companyId: company._id,
      action: SEND_REMINDER,
      summary: review.summary,
      reason: review.reason,
      authorizes: `Dispatch will text ${cleaner.name}: "${question.body.replace("{link}", "[their job link]")}"`,
      ifWaiting: review.ifWaiting,
      proposal: { kind: "ask_cleaner", assignmentId: assignment._id, question: question.kind, cycleAt: question.cycleAt },
      decideBy: review.decideBy,
      about: { table: "assignments", id: assignment._id },
    });
    await ctx.db.patch(assignment._id, { prompts: { ...assignment.prompts, [question.kind]: { cycleAt: question.cycleAt, approvalId } } });
    return { text: null, awaitingReview: true, skipped: false, blocked: null };
  }

  // With no working link there is nothing to send them to. That is said once, not again on every sweep.
  const link = await liveLink(ctx, assignment, "job");
  if (text && !link) return { text, awaitingReview: false, skipped: false, blocked: text.problem ?? null };
  const claimed = await claimText(ctx, { company, cleaner }, question.key, DISPATCH);
  if ("planned" in claimed) return { text: claimed.planned, awaitingReview: false, skipped: false, blocked: claimed.planned.problem ?? null };
  const planned = await queueMessage(ctx, { companyId: company._id, purpose: question.purpose, cleaner, jobId: job._id, assignmentId: assignment._id, link, linkPath: question.linkPath, body: question.body, dedupeKey: claimed.key, actor: DISPATCH });
  return { text: planned, awaitingReview: false, skipped: false, blocked: planned.status === "not_sent" ? (planned.problem ?? null) : null };
}

/**
 * The provider took a question's text, so the cleaner was asked: recorded now, with the moment it went, and never
 * before. A text from an earlier cycle, or to someone who has since checked in or left the visit, changes nothing.
 */
export async function afterPromptSent(ctx: MutationCtx, message: Doc<"messages">): Promise<void> {
  if (message.purpose !== "check_in_nudge" || !message.assignmentId || !reachedBy(message)) return;
  const assignment = await ctx.db.get(message.assignmentId);
  if (!assignment || assignment.status !== "accepted" || assignment.checkIn || assignment.contact?.contactedAt !== undefined) return;
  const [job, own] = await Promise.all([ctx.db.get(assignment.jobId), ctx.db.get(assignment.companyId)]);
  if (!job || !own) return;
  const company = await forVisit(ctx, own, job);
  const clock = arrivalClock(job, assignment, dispatchPolicy(company));
  // Dispatch's own step only. A person texting them by hand is recorded as theirs, and skips none of the steps.
  if (!inCycle(message.dedupeKey, assignment._id, clock)) return;
  await ctx.db.patch(assignment._id, { contact: { ...assignment.contact, stage: "contacted", contactedAt: message.sentAt ?? Date.now() } });
  await recordEvent(ctx, { companyId: company._id, type: "assignment.no_check_in_contacted", actor: DISPATCH, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: assignment.cleanerId, textQueued: true } });
}

/**
 * The carrier reported that a text it had taken did not arrive. The cleaner was not asked after all: the company's
 * failed text is never held against them, and a person is told how to reach them (delivery.ts).
 */
export async function afterPromptFailed(ctx: MutationCtx, message: Doc<"messages">): Promise<void> {
  if (message.purpose !== "check_in_nudge" || !message.assignmentId) return;
  const assignment = await ctx.db.get(message.assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const own = assignment ? await ctx.db.get(assignment.companyId) : null;
  const company = own && job ? await forVisit(ctx, own, job) : null;
  if (!assignment?.contact || !job || !company || assignment.status !== "accepted" || assignment.checkIn) return;
  if (!inCycle(message.dedupeKey, assignment._id, arrivalClock(job, assignment, dispatchPolicy(company)))) return;
  await ctx.db.patch(assignment._id, { contact: assignment.contact.alertedAt === undefined ? undefined : { stage: "operator_alerted", alertedAt: assignment.contact.alertedAt } });
}

/**
 * Ends everything still waiting to ask this cleaner: a proposal nobody decided, and a text that has not gone. Used when
 * they check in, give a new ETA or leave the visit, so nothing written before then goes out after it.
 */
export async function withdrawPrompts(ctx: MutationCtx, assignment: Doc<"assignments">, why: string, kinds?: PromptKind[]): Promise<void> {
  const prompts = { ...assignment.prompts };
  const ending = kinds ?? (["missing_check_in", "reconfirm", "departure"] as const);
  for (const kind of ending) {
    const approvalId = prompts[kind]?.approvalId;
    const approval = approvalId ? await ctx.db.get(approvalId) : null;
    if (approval?.status === "pending") {
      await ctx.db.patch(approval._id, { status: "expired", note: why });
      await recordEvent(ctx, { companyId: assignment.companyId, type: "approval.expired", actor: SYSTEM, subject: { table: "approvals", id: approval._id }, data: { action: approval.action, cause: "overtaken" } });
    }
    delete prompts[kind];
  }
  if (assignment.prompts) await ctx.db.patch(assignment._id, { prompts: Object.keys(prompts).length ? prompts : undefined });
  const waiting = await ctx.db
    .query("messages")
    .withIndex("by_company_assignment", (q) => q.eq("companyId", assignment.companyId).eq("assignmentId", assignment._id))
    .order("desc")
    .take(50);
  for (const message of waiting) {
    if ((message.status !== "queued" && message.status !== "held") || !ending.some((kind) => QUESTION_TEXTS[kind] === message.purpose)) continue;
    await ctx.db.patch(message._id, { status: "not_sent", problem: why, refusal: "overtaken", holdReason: undefined });
    await recordEvent(ctx, { companyId: message.companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose, policy: "overtaken" } });
  }
}

// ── Before the visit ──────────────────────────────────────────────────────────────────────────────

export const reconfirmKey = (assignmentId: Id<"assignments">) => `dispatch.reconfirm:${assignmentId}`;
/** How long a cleaner has to say they are still coming before a person is asked to look. */
const RECONFIRM_WAIT = 4 * 60 * MINUTE;

/**
 * The questions before a visit, when the company asks them. The day before: are you still coming, once, with a person
 * told if nobody answers. Shortly before: are you on your way, unless they already said something that answers it. And
 * with still no word, the office is told. No answer never takes a cleaner off a visit and is never a no-show.
 */
export async function askBeforeVisit(ctx: MutationCtx, loaded: Loaded, now: number): Promise<void> {
  const { assignment, job, company, cleaner } = loaded;
  const policy = dispatchPolicy(company);
  // A teammate who checked in early started the visit. This cleaner is still asked, up to its own start.
  if (assignment.checkIn || (job.status !== "scheduled" && job.status !== "in_progress") || now >= arrivalEndsAt(job)) return;
  const lead = (minutes: number) => job.startsAt - minutes * MINUTE;
  const heard = assignment.departed !== undefined || assignment.late !== undefined;

  if (policy.reconfirmLeadMinutes > 0 && !assignment.reconfirmed && !heard && now < job.startsAt) {
    const due = lead(policy.reconfirmLeadMinutes);
    if (now >= due && !elapsed(company, assignment, "reconfirm", due)) {
      const question = await questionFor(ctx, loaded, "reconfirm");
      // Once it is close enough for the next question, asking whether they are coming tomorrow would make no sense.
      const next = policy.reminderEnabled ? lead(policy.reminderLeadMinutes) : policy.departureLeadMinutes ? lead(policy.departureLeadMinutes) : job.startsAt;
      const asked = now < next ? await askCleaner(ctx, loaded, question, { summary: `Ask ${cleaner.name} to reconfirm the visit at ${clockWords(job.startsAt, company.timezone)}`, reason: "Your playbook asks each cleaner to reconfirm before the visit.", ifWaiting: `${cleaner.name} is not asked. They keep the visit either way.`, decideBy: next }) : { text: await latestText(ctx, company._id, question.key) };
      const sentAt = asked.text && reachedBy(asked.text) ? asked.text.sentAt : undefined;
      if (sentAt !== undefined && now >= Math.min(sentAt + RECONFIRM_WAIT, Math.max(next, sentAt + 60 * MINUTE)) && !(await openedBefore(ctx, company._id, reconfirmKey(assignment._id)))) {
        const customer = await ctx.db.get(job.customerId);
        const words = `${cleaner.name} was asked on ${dayName(sentAt, company.timezone)} at ${clockWords(sentAt, company.timezone)} to reconfirm ${customer?.name ?? "a customer"}'s visit and has not answered. They are still on it: call them, or leave it. Dispatch takes nobody off a visit for not answering.`;
        const taskId = await openTask(ctx, { companyId: company._id, agent: "dispatch", title: `Not reconfirmed: ${cleaner.name}`, nextAction: "Check with the cleaner", dueAt: job.startsAt, completionCondition: "The cleaner said they are coming, or a person decided what to do", about: { table: "assignments", id: assignment._id }, key: reconfirmKey(assignment._id), actor: DISPATCH });
        await ctx.db.patch(taskId, { trigger: "No answer to the question whether they are still coming.", escalation: "The reminder and the questions on the day still go out. Silence alone changes nothing on the visit." });
        await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: words, dueAt: job.startsAt }, DISPATCH);
      }
    }
  }

  // Someone never asked, because they had only just taken the visit or the step was only just switched on, isn't silent.
  const skipped = policy.departureLeadMinutes > 0 && elapsed(company, assignment, "departure", lead(policy.departureLeadMinutes));
  if (heard || skipped || now >= job.startsAt) return;
  if (policy.departureLeadMinutes > 0 && now >= lead(policy.departureLeadMinutes)) {
    await askCleaner(ctx, loaded, await questionFor(ctx, loaded, "departure"), { summary: `Ask ${cleaner.name} if they are on their way to the ${clockWords(job.startsAt, company.timezone)} visit`, reason: "Your playbook asks each cleaner shortly before the start.", ifWaiting: `${cleaner.name} is not asked.`, decideBy: job.startsAt });
  }
  if (policy.departureFlagMinutes > 0 && assignment.departureFlaggedAt === undefined && now >= lead(policy.departureFlagMinutes) && !elapsed(company, assignment, "departure", lead(policy.departureFlagMinutes))) {
    await ctx.db.patch(assignment._id, { departureFlaggedAt: now });
    await recordEvent(ctx, { companyId: company._id, type: "assignment.departure_unconfirmed", actor: DISPATCH, subject: { table: "assignments", id: assignment._id }, data: { jobId: job._id, cleanerId: cleaner._id } });
  }
}

/** Whether this task was ever opened. A person who closed it decided, so it is not opened again. */
async function openedBefore(ctx: MutationCtx, companyId: Id<"companies">, key: string): Promise<boolean> {
  return (
    (await ctx.db
      .query("tasks")
      .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
      .first()) !== null
  );
}

export type Said = NonNullable<Doc<"assignments">["reconfirmed"]>["via"];

/** The tasks opened about one cleaner's own arrival at one visit. Each ends with their place on it. */
export const noCheckInKey = (assignmentId: Id<"assignments">) => `dispatch.no_check_in:${assignmentId}`;
export const delayKey = (assignmentId: Id<"assignments">) => `dispatch.delay:${assignmentId}`;
/** The client's update about this cleaner being late, waiting for a person to send. */
export const delayUpdateKey = (assignment: Pick<Doc<"assignments">, "_id">, job: Pick<Doc<"jobs">, "startsAt">) => `customer_care.delay:${assignment._id}:${job.startsAt}`;

/**
 * They are no longer on the visit, whoever ended it: nothing about it is asked, decided or followed up any more. The
 * client's update about them being late can't go as it was drafted. While the visit is still on, the client is still
 * waiting to hear, so that stays with a person and says what is true now; once it moved or was cancelled, it closes.
 */
export async function endPrompts(ctx: MutationCtx, assignment: Doc<"assignments">, cause: EndCause | undefined): Promise<void> {
  await withdrawPrompts(ctx, assignment, "They are no longer on this visit.");
  const name = (await ctx.db.get(assignment.cleanerId))?.name ?? "The cleaner";
  const outcome = cause === "dropped" ? `${name} said they cannot attend. Cover is being arranged.` : cause === "no_show" ? "Recorded as a no-show. Cover is being arranged." : "They are no longer on this visit.";
  const now = Date.now();
  for (const key of [reconfirmKey(assignment._id), noCheckInKey(assignment._id), delayKey(assignment._id)]) {
    const task = await liveTaskByKey(ctx, assignment.companyId, key);
    if (task) await setTaskState(ctx, task, "done", { outcome, closedAt: now, withPersonSince: null }, DISPATCH);
  }
  const job = await ctx.db.get(assignment.jobId);
  const update = job && assignment.late ? await liveTaskByKey(ctx, assignment.companyId, delayUpdateKey(assignment, job)) : null;
  if (!job || !update) return;
  if (cause === "job_moved" || cause === "job_cancelled" || job.status === "cancelled" || job.status === "completed") {
    await setTaskState(ctx, update, "done", { outcome: cause === "job_moved" ? "The visit was moved to another time." : "The visit is closed.", closedAt: now, withPersonSince: null }, DISPATCH);
    return;
  }
  const customer = (await ctx.db.get(job.customerId))?.name ?? "the customer";
  await ctx.db.patch(update._id, { title: `Tell ${customer} their cleaner has changed`.slice(0, 200) });
  await setTaskState(ctx, (await ctx.db.get(update._id))!, "needs_decision", { openQuestion: `${name} was expected late and is no longer on this visit, so don't send ${customer} a time for them. Tell them what happens next once you know who is coming.`.slice(0, 1000), dueAt: Math.max(update.dueAt, now) }, DISPATCH, { sameStatus: true });
}

/** Ends the questions a cleaner just answered, and the task that was waiting on it. */
export async function answered(ctx: MutationCtx, assignment: Doc<"assignments">, kinds: PromptKind[], outcome: string, actor: Actor): Promise<void> {
  await withdrawPrompts(ctx, assignment, "They answered before this went.", kinds);
  const task = await liveTaskByKey(ctx, assignment.companyId, reconfirmKey(assignment._id));
  if (task) await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 500), closedAt: Date.now(), withPersonSince: null }, actor);
}
