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
import { arrivalClock, inCycle, nudgeKey, reachedBy } from "./arrival";
import { claimText } from "./focusLinks";
import { liveLink } from "./links";
import { dispatchPolicy } from "./policy";
import { checkInNudgeSms } from "./sms";

const DISPATCH: Actor = { kind: "agent", agent: "dispatch" };
const SYSTEM: Actor = { kind: "system" };
export const SEND_REMINDER = "dispatch.send_reminder";

export type PromptKind = keyof NonNullable<Doc<"assignments">["prompts"]>;
type Loaded = { assignment: Doc<"assignments">; job: Doc<"jobs">; company: Doc<"companies">; cleaner: Doc<"cleaners"> };

type Question = { kind: PromptKind; purpose: MessagePurpose; key: string; cycleAt: number; linkPath: string; body: string };

/** The missing-check-in question for the cycle this assignment is in now. */
export async function missingCheckIn(ctx: QueryCtx | MutationCtx, loaded: Loaded): Promise<Question> {
  const { assignment, job, company } = loaded;
  const clock = arrivalClock(job, assignment, dispatchPolicy(company));
  return { kind: "missing_check_in", purpose: "check_in_nudge", key: nudgeKey(assignment._id, clock), cycleAt: clock.deadlineAt, linkPath: "/delay", body: checkInNudgeSms({ company: await atSiteClock(ctx, company, job), job }) };
}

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

  const claimed = await claimText(ctx, { company, cleaner }, question.key, DISPATCH);
  if ("planned" in claimed) return { text: claimed.planned, awaitingReview: false, skipped: false, blocked: claimed.planned.problem ?? null };
  const planned = await queueMessage(ctx, { companyId: company._id, purpose: question.purpose, cleaner, jobId: job._id, assignmentId: assignment._id, link: await liveLink(ctx, assignment, "job"), linkPath: question.linkPath, body: question.body, dedupeKey: claimed.key, actor: DISPATCH });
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
  const [job, company] = await Promise.all([ctx.db.get(assignment.jobId), ctx.db.get(assignment.companyId)]);
  if (!job || !company) return;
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
  const company = assignment ? await ctx.db.get(assignment.companyId) : null;
  if (!assignment?.contact || !job || !company || assignment.status !== "accepted" || assignment.checkIn) return;
  if (!inCycle(message.dedupeKey, assignment._id, arrivalClock(job, assignment, dispatchPolicy(company)))) return;
  await ctx.db.patch(assignment._id, { contact: assignment.contact.alertedAt === undefined ? undefined : { stage: "operator_alerted", alertedAt: assignment.contact.alertedAt } });
}

const CLOSED: Record<PromptKind, string> = { missing_check_in: "The cleaner answered before this was decided." };

/**
 * Ends everything still waiting to ask this cleaner: a proposal nobody decided, and a text that has not gone. Used when
 * they check in, give a new ETA or leave the visit, so nothing written before then goes out after it.
 */
export async function withdrawPrompts(ctx: MutationCtx, assignment: Doc<"assignments">, why: string, kinds?: PromptKind[]): Promise<void> {
  const prompts = { ...assignment.prompts };
  for (const kind of kinds ?? (Object.keys(prompts) as PromptKind[])) {
    const approvalId = prompts[kind]?.approvalId;
    const approval = approvalId ? await ctx.db.get(approvalId) : null;
    if (approval?.status === "pending") {
      await ctx.db.patch(approval._id, { status: "expired", note: why || CLOSED[kind] });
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
    if ((message.status !== "queued" && message.status !== "held") || message.purpose !== "check_in_nudge") continue;
    await ctx.db.patch(message._id, { status: "not_sent", problem: why, refusal: "overtaken", holdReason: undefined });
    await recordEvent(ctx, { companyId: message.companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose, policy: "overtaken" } });
  }
}
