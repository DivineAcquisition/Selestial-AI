/**
 * Where a building's shift is, in the steps that led there: who dropped out, who was asked and what they said, what an agent
 * picked and is waiting on, and what the crew has done tonight. The Buildings pages draw it as a line (docs/commercial/04-pages.md).
 *
 * Every step is a record: an offer and its answer, a call-out, an approval, a task, a check-in. Nothing is guessed, and nothing
 * here decides or changes anything. It carries no pay.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { agentMayAct } from "../billing/access";
import { jobEvidence } from "../checklist/records";
import { dispatchPolicy } from "../dispatch/policy";
import { opensAt } from "../dispatch/settings";
import { coverTasks } from "../dispatch/workflow";
import { shiftCover } from "./facilities";

type Ctx = QueryCtx | MutationCtx;

/**
 * needs_yes: an agent has a suggestion and waits for a person. waiting: every open place has an offer out. looking: Dispatch has
 * it in hand. later: Dispatch starts when the shift is close enough. yours: a person has to act, or no agent is on it.
 */
export type ShiftState = "done" | "under_way" | "covered" | "needs_yes" | "waiting" | "looking" | "later" | "yours";
export type Brief = { state: ShiftState; /** While someone is being asked: when the first of them has to have answered. */ until: number | null; /** What an agent suggested and is waiting on, soonest decision first. */ picks: { approvalId: Id<"approvals">; cleanerId: Id<"cleaners"> | null; name: string | null; at: number; decideBy: number; /** Minutes this person would have to answer. */ minutes: number | null }[] };

type Shift = Pick<Doc<"jobs">, "_id" | "companyId" | "status" | "startsAt" | "endsAt" | "requiredCrew">;

/** Every suggestion of Dispatch's that waits for a person, by the shift it is about. Read once for a whole page. */
export async function waitingOnYes(ctx: Ctx, companyId: Id<"companies">): Promise<Map<string, Doc<"approvals">[]>> {
  const rows = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", "pending"))
    .take(300);
  const out = new Map<string, Doc<"approvals">[]>();
  for (const row of rows) {
    const jobId = row.proposal?.kind === "offer_assignment" ? row.proposal.jobId : row.agent === "dispatch" && row.about?.table === "jobs" ? row.about.id : null;
    if (jobId) out.set(jobId, [...(out.get(jobId) ?? []), row]);
  }
  return out;
}

const started = (job: Shift, assignments: Doc<"assignments">[]) => job.status === "in_progress" || assignments.some((row) => row.status === "accepted" && row.checkIn !== undefined);

export async function shiftBrief(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, assignments: Doc<"assignments">[], waiting: Map<string, Doc<"approvals">[]>, nameOf: (id: Id<"cleaners">) => Promise<string>, now: number, known?: Doc<"tasks">[]): Promise<Brief> {
  const on = assignments.filter((row) => row.status === "accepted");
  if (job.status === "completed" || (on.length > 0 && on.every((row) => row.completion))) return { state: "done", until: null, picks: [] };
  if (started(job, assignments)) return { state: "under_way", until: null, picks: [] };
  const cover = shiftCover(job, assignments);
  if (cover.open === 0) return { state: "covered", until: null, picks: [] };
  const out = assignments.filter((row) => row.status === "offered").map((row) => row.respondBy);
  const until = out.length ? Math.min(...out) : null;
  // Once every open place has an offer out, a suggestion left from before can't be used (afterDecision in dispatch/workflow.ts),
  // so nobody is asked to decide on it.
  if (cover.offersOut >= cover.open) return { state: "waiting", until, picks: [] };
  const held = new Set<string>(assignments.filter((row) => row.status === "offered" || row.status === "accepted").map((row) => row.cleanerId));
  const open = (waiting.get(job._id) ?? []).filter((row) => row.proposal?.kind !== "offer_assignment" || !held.has(row.proposal.cleanerId));
  const picks = await Promise.all(
    open.map(async (row) => {
      const cleanerId = row.proposal?.kind === "offer_assignment" ? row.proposal.cleanerId : null;
      return { approvalId: row._id, cleanerId, name: cleanerId ? await nameOf(cleanerId) : null, at: row.createdAt, decideBy: row.decideBy, minutes: row.proposal?.kind === "offer_assignment" ? row.proposal.respondWithinMinutes : null };
    }),
  );
  if (picks.length) return { state: "needs_yes", until, picks };
  const task = (known ?? (await coverTasks(ctx, job))).find((row) => row.status !== "done" && row.status !== "cancelled");
  if (!task || task.status === "needs_decision" || task.withPersonSince !== undefined || company.pausedAgents.includes("dispatch")) return { state: "yours", until, picks: [] };
  return { state: now < opensAt(company, job) ? "later" : "looking", until, picks: [] };
}

export type Person = { cleanerId: Id<"cleaners">; name: string };
export type Story = Brief & {
  /** Who had a place and lost it, newest first, and why. What they said is a Manager's to read. */
  out: (Person & { cause: Doc<"coverageRequests">["cause"]; said: string | null; at: number })[];
  /** Everyone asked for the places this shift has now, in the order they were asked. */
  asked: (Person & { state: "waiting" | "yes" | "no" | "no_answer"; at: number; until: number; answeredAt: number | null; by: { kind: "agent" | "person"; name: string } })[];
  /** Why it is a person's now, in Dispatch's own words. */
  question: string | null;
  /** When Dispatch starts looking, while that is still ahead. */
  opensAt: number | null;
  /** Dispatch asked Recruiter for someone new for this shift, and that work is still open. */
  recruiter: boolean;
  /** What happens by itself from here, only when it is switched on: the crew's reminder, and Quality's look afterwards. */
  next: { remindsAt: number | null; quality: boolean };
  tonight: { arrived: (Person & { at: number })[]; tasks: { label: string; done: boolean; at: number | null }[]; photos: number; finishedAt: number | null };
};

/** One shift in full. `manager`: may read what a cleaner said when they called out. */
export async function shiftStory(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, assignments: Doc<"assignments">[], nameOf: (id: Id<"cleaners">) => Promise<string>, now: number, manager: boolean): Promise<Story> {
  const [waiting, tasks, requests, items, photos, urgent] = await Promise.all([
    waitingOnYes(ctx, company._id),
    coverTasks(ctx, job),
    ctx.db
      .query("coverageRequests")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
      .take(20),
    ctx.db
      .query("checklistItems")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
      .take(200),
    jobEvidence(ctx, job),
    ctx.db
      .query("tasks")
      .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", `recruiter.urgent_hire:${job._id}`))
      .take(5),
  ]);
  const brief = await shiftBrief(ctx, company, job, assignments, waiting, nameOf, now, tasks);
  const task = tasks.find((row) => row.status !== "done" && row.status !== "cancelled");
  const out = await Promise.all(
    requests
      .filter((row) => row.status !== "cancelled")
      .sort((a, b) => b.openedAt - a.openedAt)
      .map(async (row) => {
        const lost = assignments.find((item) => item._id === row.fromAssignmentId) ?? (await ctx.db.get(row.fromAssignmentId));
        return lost ? { cleanerId: lost.cleanerId, name: await nameOf(lost.cleanerId), cause: row.cause, said: manager ? (row.detail ?? null) : null, at: row.openedAt } : null;
      }),
  );
  // An offer that was withdrawn, or made for another time, is no longer part of how this shift is being filled.
  const live = assignments.filter((row) => (row.status === "offered" || row.status === "accepted" || row.status === "declined" || row.status === "expired") && (row.jobStartsAt ?? job.startsAt) === job.startsAt).sort((a, b) => a.offeredAt - b.offeredAt);
  const asked = await Promise.all(
    live.map(async (row) => ({
      cleanerId: row.cleanerId,
      name: await nameOf(row.cleanerId),
      state: row.status === "offered" ? ("waiting" as const) : row.status === "accepted" ? ("yes" as const) : row.status === "declined" ? ("no" as const) : ("no_answer" as const),
      at: row.offeredAt,
      until: row.respondBy,
      answeredAt: row.respondedAt ?? null,
      by: await sentBy(ctx, company, tasks, row),
    })),
  );
  const on = assignments.filter((row) => row.status === "accepted");
  const finished = on.filter((row) => row.completion).map((row) => row.completion!.submittedAt);
  return {
    ...brief,
    out: out.filter((row) => row !== null),
    asked,
    question: brief.state === "yours" ? (task?.openQuestion ?? null) : null,
    opensAt: brief.state === "later" ? opensAt(company, job) : null,
    recruiter: urgent.some((row) => row.status !== "done" && row.status !== "cancelled"),
    next: await ahead(ctx, company, job, assignments, now),
    tonight: {
      arrived: await Promise.all(on.filter((row) => row.checkIn).sort((a, b) => a.checkIn!.at - b.checkIn!.at).map(async (row) => ({ cleanerId: row.cleanerId, name: await nameOf(row.cleanerId), at: row.checkIn!.at }))),
      tasks: items.map((row) => ({ label: row.label, done: row.state === "done", at: row.at ?? null })),
      photos: photos.length,
      finishedAt: on.length > 0 && finished.length === on.length ? Math.max(...finished) : null,
    },
  };
}

async function ahead(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, assignments: Doc<"assignments">[], now: number): Promise<Story["next"]> {
  const policy = dispatchPolicy(company);
  const at = job.startsAt - policy.reminderLeadMinutes * 60_000;
  const [reminders, quality] = await Promise.all([authorityFor(ctx, company._id, "dispatch.send_reminder", now), agentMayAct(ctx, company, "quality")]);
  const sends = policy.reminderEnabled && reminders.kind === "level" && (reminders.level === "execute" || reminders.level === "execute_and_report");
  const left = assignments.some((row) => row.status === "accepted" && row.reminderQueuedAt === undefined && !row.checkIn);
  return { remindsAt: sends && left && at > now ? at : null, quality: quality.ok && !company.pausedAgents.includes("quality") };
}

/** Whose yes put an offer out: the person who approved it, the person who made it, or Dispatch by its own setting. */
async function sentBy(ctx: Ctx, company: Doc<"companies">, tasks: Doc<"tasks">[], row: Doc<"assignments">): Promise<{ kind: "agent" | "person"; name: string }> {
  for (const task of tasks) {
    const approvals = await ctx.db
      .query("approvals")
      .withIndex("by_company_task", (q) => q.eq("companyId", company._id).eq("taskId", task._id))
      .take(50);
    const yes = approvals.find((item) => item.status === "approved" && item.proposal?.kind === "offer_assignment" && item.proposal.cleanerId === row.cleanerId && item.decidedBy && (item.decidedAt ?? 0) <= row.offeredAt + 60_000 && (item.decidedAt ?? 0) >= row.offeredAt - 60_000);
    const member = yes?.decidedBy ? await ctx.db.get(yes.decidedBy) : null;
    if (member) return { kind: "person", name: member.name };
  }
  const event = await ctx.db
    .query("events")
    .withIndex("by_company_subject_at", (q) => q.eq("companyId", company._id).eq("subjectId", row._id))
    .first();
  const member = event?.actor.kind === "member" ? await ctx.db.get(event.actor.memberId) : null;
  return member ? { kind: "person", name: member.name } : { kind: "agent", name: "Dispatch" };
}
