/**
 * The application's own state: its stage, who has the next action, and how it ends. Every change is an
 * event. An application that is still being worked always has a next action and someone responsible.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { knownFirstName } from "../greeting";
import { assertChange } from "../statuses";
import { revokePortalLink } from "../cleaners/portal";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { revokeApplicationLinks } from "./links";
import { ACTIVE_STAGES, STAGE_CHANGES, type ClosureReason, type Stage } from "./schema";
import { DAY, recruiterSettings } from "./settings";
import { refresh } from "./findings";
import { withdrawStanding } from "./match/agreement";
import { lookAgain } from "./match/route";

export const RECRUITER: Actor = { kind: "agent", agent: "recruiter" };
export const SYSTEM: Actor = { kind: "system" };

export type NextAction = NonNullable<Doc<"applications">["nextAction"]>;

export function isActive(application: Pick<Doc<"applications">, "stage">): boolean {
  return ACTIVE_STAGES.includes(application.stage);
}

export function firstName(name: string | undefined): string | null {
  const first = knownFirstName(name);
  return first && /^[\p{L}'-]{2,30}$/u.test(first) ? first : null;
}

/** Moves the application to a stage, with the next action that stage needs. Refuses a change the list does not allow. */
export async function setStage(ctx: MutationCtx, application: Doc<"applications">, to: Stage, actor: Actor, fields: Partial<Doc<"applications">> & { nextAction: NextAction | undefined }): Promise<Doc<"applications">> {
  if (application.stage !== to) assertChange(STAGE_CHANGES, application.stage, to, "application");
  await ctx.db.patch(application._id, { ...fields, stage: to });
  if (application.stage !== to) {
    await recordEvent(ctx, { companyId: application.companyId, type: `application.${to}`, actor, subject: { table: "applications", id: application._id }, data: { from: application.stage } });
  }
  // What Recruiter found and prepared follows the record: anything prepared from the old state ends here.
  await refresh(ctx, application._id);
  return (await ctx.db.get(application._id))!;
}

export async function setNextAction(ctx: MutationCtx, application: Doc<"applications">, nextAction: NextAction): Promise<void> {
  await ctx.db.patch(application._id, { nextAction });
  await refresh(ctx, application._id);
}

const taskKey = (what: string, id: string) => `recruiter.${what}:${id}`;

/**
 * Puts a question about an application in front of a person, once. The task is Recruiter's and is held
 * for a person from the start, with the question and a deadline.
 */
export async function askPerson(
  ctx: MutationCtx,
  application: Pick<Doc<"applications">, "_id" | "companyId">,
  input: { what: string; title: string; question: string; dueAt: number; completionCondition: string; actor?: Actor },
): Promise<Id<"tasks">> {
  const key = taskKey(input.what, application._id);
  const existing = await liveTaskByKey(ctx, application.companyId, key);
  if (existing) return existing._id;
  const actor = input.actor ?? RECRUITER;
  const taskId = await openTask(ctx, {
    companyId: application.companyId,
    agent: "recruiter",
    title: input.title.slice(0, 200),
    nextAction: input.question.slice(0, 500),
    dueAt: input.dueAt,
    completionCondition: input.completionCondition,
    about: { table: "applications", id: application._id },
    key,
    actor,
  });
  const task = (await ctx.db.get(taskId))!;
  await setTaskState(ctx, task, "needs_decision", { openQuestion: input.question.slice(0, 1000), dueAt: input.dueAt, withPersonSince: Date.now() }, actor);
  return taskId;
}

/** Closes the task of this kind for the application, if one is open. */
export async function settleTask(ctx: MutationCtx, application: Pick<Doc<"applications">, "_id" | "companyId">, what: string, outcome: string, actor: Actor = SYSTEM): Promise<void> {
  const task = await liveTaskByKey(ctx, application.companyId, taskKey(what, application._id));
  if (task) await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 1000), closedAt: Date.now() }, actor);
}

const TASK_KINDS = ["contact", "role", "invitation", "reply", "review", "interview", "decision", "delivery", "duplicate", "route"] as const;

async function endWork(ctx: MutationCtx, application: Doc<"applications">, outcome: string, actor: Actor) {
  for (const what of TASK_KINDS) await settleTask(ctx, application, what, outcome, actor);
  await revokeApplicationLinks(ctx, application, outcome, actor);
  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", application.companyId).eq("status", "pending"))
    .take(500);
  for (const approval of pending) {
    if (approval.about?.table === "applications" && approval.about.id === application._id) {
      await ctx.db.patch(approval._id, { status: "expired", note: outcome });
      await recordEvent(ctx, { companyId: application.companyId, type: "approval.expired", actor: SYSTEM, subject: { table: "approvals", id: approval._id }, data: { action: approval.action } });
    }
  }
  for (const interview of await ctx.db
    .query("interviews")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .take(20)) {
    if (interview.status === "completed" || interview.status === "cancelled" || interview.status === "no_show") continue;
    if (interview.slotId) await ctx.db.patch(interview.slotId, { status: "open", interviewId: undefined });
    await ctx.db.patch(interview._id, { status: "cancelled", cancelReason: outcome, slotId: undefined });
    await recordEvent(ctx, { companyId: application.companyId, type: "interview.cancelled", actor, subject: { table: "interviews", id: interview._id }, data: { applicationId: application._id } });
  }
}

async function retainUntil(ctx: MutationCtx | QueryCtx, companyId: Id<"companies">): Promise<number> {
  const company = await ctx.db.get(companyId);
  return Date.now() + (company ? recruiterSettings(company).retentionDays : 365) * DAY;
}

/** Ends an application for a stated reason. Only a person's decision, or an allowed fixed-requirement decline, reaches here. */
export async function closeApplication(ctx: MutationCtx, application: Doc<"applications">, reason: ClosureReason, actor: Actor, options: { note?: string; by?: Id<"members"> } = {}): Promise<void> {
  if (!isActive(application)) throw userError("This application has already ended.");
  await endWork(ctx, application, `The application was closed: ${reason.replace(/_/g, " ")}.`, actor);
  await setStage(ctx, application, "closed", actor, {
    nextAction: undefined,
    questionSince: undefined,
    hold: undefined,
    closure: { reason, note: options.note, by: options.by, at: Date.now() },
    retainUntil: reason === "hired" ? undefined : await retainUntil(ctx, application.companyId),
  });
  // Hired is the one ending that leaves onboarding as it is: it has already finished (lib/recruiter/handoff.ts).
  if (reason !== "hired") await endOnboarding(ctx, application, actor, "closed");
  await lookAgain(ctx, application._id);
}

/** The applicant took themselves out. Nothing more is sent. */
export async function withdrawApplication(ctx: MutationCtx, application: Doc<"applications">, actor: Actor, how: string): Promise<void> {
  if (!isActive(application)) return;
  await endWork(ctx, application, `The applicant withdrew (${how}).`, actor);
  await endOnboarding(ctx, application, actor, "withdrew");
  await setStage(ctx, application, "withdrawn", actor, { nextAction: undefined, questionSince: undefined, hold: undefined, retainUntil: await retainUntil(ctx, application.companyId) });
  await lookAgain(ctx, application._id);
}

/** What ended someone's onboarding before it finished, in the words a person reads. */
const ONBOARDING_ENDED = {
  withdrew: { why: "The new hire withdrew.", title: (name: string) => `${name} withdrew after accepting` },
  closed: { why: "The application was closed.", title: (name: string) => `${name}'s application was closed after they accepted` },
};

/**
 * A new hire who withdrew after accepting, or whose application a person closed then: their onboarding stops (its hand-off is cancelled and its portal link
 * closed, so onboarding reminders stop), and a person decides about the worker record, since ending an engagement is
 * a personnel decision (platform review P2-039: onboarding reminders kept going to someone who took another job).
 */
async function endOnboarding(ctx: MutationCtx, application: Doc<"applications">, actor: Actor, how: keyof typeof ONBOARDING_ENDED): Promise<void> {
  const handoff = await ctx.db
    .query("onboardingHandoffs")
    .withIndex("by_company_application", (q) => q.eq("companyId", application.companyId).eq("applicationId", application._id))
    .first();
  if (!handoff || handoff.status !== "open") return;
  await ctx.db.patch(handoff._id, { status: "cancelled" });
  const link = handoff.portalLinkId ? await ctx.db.get(handoff.portalLinkId) : null;
  if (link) await revokePortalLink(ctx, link, ONBOARDING_ENDED[how].why, actor);
  await withdrawStanding(ctx, handoff, ONBOARDING_ENDED[how].why);
  const cleaner = await ctx.db.get(handoff.cleanerId);
  await openTask(ctx, {
    companyId: application.companyId,
    agent: "recruiter",
    title: ONBOARDING_ENDED[how].title(cleaner?.name ?? "A new hire"),
    nextAction: "Their onboarding has stopped. Open them in Cleaners and choose Request a change to end their worker record, or keep it if they may come back.",
    dueAt: Date.now() + 2 * DAY,
    completionCondition: "A person decided what happens to the worker record.",
    about: { table: "cleaners", id: handoff.cleanerId },
    key: `recruiter.hire_withdrew:${handoff._id}`,
    actor,
  });
}

/** Everyone on file with this address whose details are still kept. */
export async function applicantsByEmail(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, email: string): Promise<Doc<"applicants">[]> {
  const rows = await ctx.db
    .query("applicants")
    .withIndex("by_company_email", (q) => q.eq("companyId", companyId).eq("email", email))
    .take(20);
  return rows.filter((row) => !row.redactedAt);
}

/**
 * Which of several records of what may be one person a message or a new application is about. Someone who applies again is
 * kept as a second person until a person merges them (convex/applyPublic.ts), so one address can be on file more than once:
 * the record with an open application is theirs today, the one for this role first, then the newest. With none open, the
 * first on file, as before.
 */
export async function currentApplicant(ctx: QueryCtx | MutationCtx, people: Doc<"applicants">[], needId?: Id<"hiringNeeds">): Promise<Doc<"applicants"> | null> {
  if (people.length < 2) return people[0] ?? null;
  let best: { person: Doc<"applicants">; sameRole: boolean; at: number } | null = null;
  for (const person of people) {
    for (const application of await activeApplicationsOf(ctx, person.companyId, person._id)) {
      const sameRole = needId !== undefined && application.needId === needId;
      if (!best || (sameRole && !best.sameRole) || (sameRole === best.sameRole && application.createdAt > best.at)) best = { person, sameRole, at: application.createdAt };
    }
  }
  return best?.person ?? people[0];
}

export async function activeApplicationsOf(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, applicantId: Id<"applicants">): Promise<Doc<"applications">[]> {
  const rows = await ctx.db
    .query("applications")
    .withIndex("by_company_applicant", (q) => q.eq("companyId", companyId).eq("applicantId", applicantId))
    .take(50);
  return rows.filter(isActive);
}
