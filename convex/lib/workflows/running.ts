/**
 * Hold, Stop and Resume for the five built-in workflows (docs/workflows/08-running-work.md).
 *
 *  - **Pause** (store.ts) hands new work to the agent's Playbook; work already started finishes on its revision.
 *  - **Hold** also freezes the work already started: each agent's own path stands still for those records, and a
 *    message already prepared waits at the outbox (held.ts). Nothing is lost and nothing goes until it is resumed.
 *  - **Stop** ends the work already started, for good: nothing more goes, and what still needs doing comes to a person.
 *  - **Resume** starts new work on the published revision again, and lets work on hold carry on. Work that was stopped
 *    stays ended.
 *
 * There is no second sender and no second timer here. The agents' own paths ask `workflowHeld`, and everything that
 * carries on after a hold is checked again by them, so a reminder the record no longer wants does not go late.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import type { MemberAccess } from "../builders";
import { addEntry as addCareEntry, isOpen as careOpen, moveRequest } from "../clientCare/requests";
import { OPEN_STATUSES as CARE_OPEN } from "../clientCare/schema";
import { endAssignment } from "../dispatch/assignmentState";
import { coverJob, coverKey, holdForPerson, jobApprovals } from "../dispatch/workflow";
import { userError } from "../errors";
import { byMember, recordEvent, type Actor } from "../events";
import { refresh } from "../recruiter/findings";
import { AWAITING_FORM } from "../recruiter/schema";
import { actionsOf } from "../retention/actions";
import { closeCase, moveCase } from "../retention/cases";
import { isOpen as saleOpen, load, setNext } from "../sales/agentOpportunity";
import { closeApproval, openActions, retire } from "../sales/quiet";
import { liveTaskByKey } from "../taskState";
import { builtInOf, ON_HOLD, salesActionOf, workflowTitle } from "./held";
import type { WorkflowKey } from "./schema";
import { dueIn } from "../messaging/planning";
import { pauseOf, publishedRevision, resumeWorkflow, type WorkflowDef } from "./store";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Records ended in one step. The rest follow in steps of their own (convex/workflowsRunning.ts), frozen meanwhile. */
export const BATCH = 40;
/** The open records one step reads to find the ones under a revision. */
const SCAN = 3000;
/** How far back an unsent message can have been waiting: sending hours over a long weekend, and a margin. */
const WAITING = 7 * DAY;

type Paused = NonNullable<Doc<"companies">["pausedWorkflows"]>[number];

async function setPause(ctx: MutationCtx, companyId: Id<"companies">, row: Paused): Promise<void> {
  const company = (await ctx.db.get(companyId))!;
  await ctx.db.patch(companyId, { pausedWorkflows: [...(company.pausedWorkflows ?? []).filter((one) => one.key !== row.key), row] });
}

/** Puts a published workflow on hold: new work follows the Playbook, and work already started waits where it is. */
export async function holdWorkflow<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number): Promise<{ revision: number }> {
  const revision = publishedRevision(ctx, def, expectedRevision);
  const was = pauseOf(ctx.company, def.key);
  if (was?.stopped) throw userError("This workflow is stopped, so there is nothing under way to hold.");
  if (was?.held) throw userError("This workflow is already on hold.");
  await setPause(ctx, ctx.companyId, { key: def.key, revision, at: Date.now(), by: ctx.member._id, held: true });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.held", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision } });
  return { revision };
}

/** Stops a published workflow: new work follows the Playbook, and everything already started under it ends now. */
export async function stopWorkflow<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number): Promise<{ revision: number }> {
  const revision = publishedRevision(ctx, def, expectedRevision);
  if (pauseOf(ctx.company, def.key)?.stopped) throw userError("This workflow is already stopped.");
  const at = Date.now();
  // Frozen before anything is ended, so nothing slips out between two steps.
  await setPause(ctx, ctx.companyId, { key: def.key, revision, at, by: ctx.member._id, held: true, stopped: { ended: 0 } });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "workflow.stopped", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { workflow: def.key, revision } });
  await withdrawUnsent(ctx, ctx.companyId, def.key);
  await endMore(ctx, { companyId: ctx.companyId, key: def.key, at });
  return { revision };
}

/** Ends the next records of a stopped workflow, and schedules itself while there are more. */
export async function endMore(ctx: MutationCtx, args: { companyId: Id<"companies">; key: WorkflowKey; at: number }): Promise<void> {
  const company = await ctx.db.get(args.companyId);
  const pause = company ? pauseOf(company, args.key) : null;
  if (!company || !pause?.stopped || pause.at !== args.at) return;
  const ended = await ENDERS[args.key](ctx, company, { kind: "member", memberId: pause.by }, `“${workflowTitle(args.key)}” was stopped.`);
  const total = pause.stopped.ended + ended;
  const more = ended >= BATCH;
  await setPause(ctx, company._id, { ...pause, held: more ? true : undefined, stopped: { ended: total } });
  if (more) await ctx.scheduler.runAfter(0, internal.workflowsRunning.stopMore, args);
}

/** Resumes a paused, held or stopped workflow. Work that was on hold carries on; its waits did not run meanwhile. */
export async function resumeRunning<S>(ctx: MutationCtx & MemberAccess, def: WorkflowDef<S>, expectedRevision: number, workflowsOn: boolean): Promise<{ revision: number }> {
  const was = pauseOf(ctx.company, def.key);
  if (was?.held && was.stopped) throw userError("The work this workflow had started is still being ended. Try again in a moment.");
  const done = await resumeWorkflow(ctx, def, expectedRevision, workflowsOn);
  if (was?.held) await release(ctx, (await ctx.db.get(ctx.companyId))!, def.key, was.at);
  return done;
}

// ── Finding the records ─────────────────────────────────────────────────────────────────────────────

/** The first rows a query gives that belong to the workflow, read a bounded way. */
async function first<T>(rows: AsyncIterable<T>, mine: (row: T) => boolean, limit: number): Promise<T[]> {
  const out: T[] = [];
  let read = 0;
  for await (const row of rows) {
    if (mine(row)) out.push(row);
    read += 1;
    if (out.length >= limit || read >= SCAN) break;
  }
  return out;
}

const covers = async (ctx: MutationCtx, companyId: Id<"companies">, limit: number) => {
  const out: Doc<"coverageRequests">[] = [];
  for (const status of ["open", "unresolved"] as const) out.push(...(await first(ctx.db.query("coverageRequests").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status)), (row) => row.rule !== undefined && !row.workflowRunId, limit - out.length)));
  return out;
};

const invited = async (ctx: MutationCtx, companyId: Id<"companies">, limit: number) => {
  const out: Doc<"applications">[] = [];
  for (const stage of AWAITING_FORM) out.push(...(await first(ctx.db.query("applications").withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage)), (row) => row.reminderRule !== undefined && row.reminderRule.endedAt === undefined, limit - out.length)));
  return out;
};

// ── Stop: what ends, and who has it next ────────────────────────────────────────────────────────────

/**
 * Takes back every message this workflow had prepared that has not gone, and settles the draft each one carried out.
 * A message the provider already has can't be taken back.
 */
async function withdrawUnsent(ctx: MutationCtx, companyId: Id<"companies">, key: WorkflowKey): Promise<void> {
  const why = `“${workflowTitle(key)}” was stopped before this went out.`;
  const waiting = await first(ctx.db.query("messages").withIndex("by_company_queued", (q) => q.eq("companyId", companyId).gt("queuedAt", Date.now() - WAITING)).order("desc"), (row) => row.status === "queued" || row.status === "held", 500);
  const held = await ctx.db.query("messages").withIndex("by_company_hold", (q) => q.eq("companyId", companyId).eq("holdReason", ON_HOLD)).take(500);
  for (const message of new Map([...waiting, ...held].map((row) => [row._id, row])).values()) {
    if ((message.status !== "queued" && message.status !== "held") || (await builtInOf(ctx, message)) !== key) continue;
    const now = Date.now();
    await ctx.db.patch(message._id, { status: "not_sent", problem: why, refusal: "workflow_stopped", holdReason: undefined });
    if (message.assignmentId) {
      // Nobody was asked, so the offer never counts as one (coverAttempts).
      const assignment = await ctx.db.get(message.assignmentId);
      if (assignment?.status === "offered") await endAssignment(ctx, assignment, "cancelled", { kind: "system" }, { endReason: why, endCause: "sending_blocked" });
    } else if (message.careStepId) {
      await ctx.db.patch(message.careStepId, { status: "cancelled", result: why, updatedAt: now });
    } else if (message.retentionActionId) {
      await ctx.db.patch(message.retentionActionId, { status: "cancelled", result: why, updatedAt: now, doneAt: now });
    } else if (message.opportunityId) {
      const action = await salesActionOf(ctx, message);
      if (action) await ctx.db.patch(action._id, { status: "stale", result: why, updatedAt: now });
    }
  }
}

type Ender = (ctx: MutationCtx, company: Doc<"companies">, actor: Actor, why: string) => Promise<number>;

const ENDERS: Record<WorkflowKey, Ender> = {
  /** The visit still needs a cleaner: it comes to a person. A cleaner already asked can still say yes. */
  "dispatch.callout_cover": async (ctx, company, actor, why) => {
    const rows = await covers(ctx, company._id, BATCH);
    for (const row of rows) {
      await ctx.db.patch(row._id, { rule: undefined });
      const job = await ctx.db.get(row.jobId);
      if (!job || job.status !== "scheduled") continue;
      for (const approval of (await jobApprovals(ctx, job)).filter((one) => one.status === "pending")) await closeApproval(ctx, approval._id, why);
      const task = await liveTaskByKey(ctx, company._id, coverKey(job._id));
      if (task?.withPersonSince === undefined) await holdForPerson(ctx, job, `${why} This visit still needs a cleaner: offer it to one yourself, or hand it back to Dispatch.`, actor);
    }
    return rows.length;
  },
  /** The planned reminders end, and the quote comes to a person to decide. */
  "sales.quote_follow_up": async (ctx, company, actor, why) => {
    const rows = await first(ctx.db.query("salesFollowUps").withIndex("by_company_status_due", (q) => q.eq("companyId", company._id).eq("status", "scheduled")), (row) => row.purpose === "quote" && row.rule !== undefined, BATCH);
    for (const row of rows) {
      await ctx.db.patch(row._id, { status: "cancelled", stopReason: why, doneAt: Date.now() });
      await recordEvent(ctx, { companyId: company._id, type: "follow_up.cancelled", actor, subject: { table: "salesFollowUps", id: row._id }, data: { purpose: row.purpose, attempt: row.attempt } });
      const opportunity = await load(ctx, row.opportunityId).catch(() => null);
      if (!opportunity) continue;
      for (const action of await openActions(ctx, opportunity)) if (action.followUpId === row._id) await retire(ctx, action, why);
      if (saleOpen(opportunity.agent.stage) && !opportunity.agent.takeover) await setNext(ctx, opportunity, { what: `${why} No more reminders go for this quote. Follow up yourself, or close it.`, by: "owner", dueAt: Date.now() + DAY }, actor);
    }
    return rows.length;
  },
  /** No more reminders. Recruiter's own sweep then brings the silence to a person, as it does when they run out. */
  "recruiter.application_reminders": async (ctx, company) => {
    const rows = await invited(ctx, company._id, BATCH);
    for (const row of rows) {
      await ctx.db.patch(row._id, { reminderRule: { ...row.reminderRule!, hours: row.reminderRule!.hours.slice(0, row.followUpsSent), endedAt: Date.now() } });
      await refresh(ctx, row._id);
    }
    return rows.length;
  },
  /** The client was promised an update, so each complaint comes to a person to tell them. */
  "care.complaint_handling": async (ctx, company, actor, why) => {
    const rows: Doc<"careRequests">[] = [];
    for (const status of CARE_OPEN) rows.push(...(await first(ctx.db.query("careRequests").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status)), (row) => row.complaintRule !== undefined, BATCH - rows.length)));
    for (const row of rows) {
      await ctx.db.patch(row._id, { complaintRule: undefined });
      const request = (await ctx.db.get(row._id))!;
      if (!careOpen(request) || request.owner.kind !== "care") continue;
      await addCareEntry(ctx, request, { kind: "decision", text: `${why} Care writes nothing more about this complaint under it.`, actor });
      await moveRequest(ctx, request, { status: "waiting_owner", waiting: { on: "owner", reason: why, since: Date.now() }, blocker: `${why} The client was told to expect an update: decide what to tell them.`, nextAction: "Tell the client where their complaint stands." }, actor);
    }
    return rows.length;
  },
  /** An offer that never went closes its case. One that went stays open for the answer, with no follow-up. */
  "retention.return_offers": async (ctx, company, actor, why) => {
    const rows = await first(ctx.db.query("retentionCases").withIndex("by_company_kind", (q) => q.eq("companyId", company._id).eq("kind", "reactivation")).order("desc"), (row) => row.status !== "closed" && row.returnOfferRule !== undefined && row.returnOfferRule.endedAt === undefined, BATCH);
    for (const row of rows) {
      const { revision, afterDays, perWeek, test } = row.returnOfferRule!;
      await ctx.db.patch(row._id, { returnOfferRule: { revision, afterDays, perWeek, ...(test ? { test } : {}), endedAt: Date.now() } });
      let went = false;
      for (const action of await actionsOf(ctx, row)) {
        if (action.kind !== "return_offer") continue;
        if (action.status === "proposed" || action.status === "awaiting_approval" || action.status === "blocked") {
          await ctx.db.patch(action._id, { status: "cancelled", result: why, updatedAt: Date.now(), doneAt: Date.now() });
          await closeApproval(ctx, action.approvalId, why);
        } else if (action.messageId && action.status !== "cancelled") went = true;
      }
      const fresh = (await ctx.db.get(row._id))!;
      if (row.heldBy) continue;
      if (went) await moveCase(ctx, fresh, { status: "waiting_on_customer", doing: "The offer went. No follow-up is sent: the workflow was stopped.", clearNeeds: true }, actor);
      else await closeCase(ctx, fresh, "no_action_needed", actor, `${why} No offer had gone out.`);
    }
    return rows.length;
  },
};

// ── Resume from a hold ──────────────────────────────────────────────────────────────────────────────

/**
 * Lets the records on hold carry on. The time on hold does not count toward an applicant's waits: otherwise two
 * reminders that came due meanwhile would go one after the other. A message that waited is asked everything again as
 * it goes. A quote reminder, a complaint update and a return offer are looked at by their agents' own sweeps.
 */
async function release(ctx: MutationCtx, company: Doc<"companies">, key: WorkflowKey, since: number): Promise<void> {
  const now = Date.now();
  if (key === "recruiter.application_reminders") {
    for (const row of await invited(ctx, company._id, 1000)) {
      const waited = Math.ceil((now - Math.max(since, row.invitedAt ?? since)) / HOUR);
      await ctx.db.patch(row._id, { reminderRule: { ...row.reminderRule!, hours: row.reminderRule!.hours.map((hours, index) => (index < row.followUpsSent ? hours : hours + waited)) } });
    }
  }
  const held = await ctx.db.query("messages").withIndex("by_company_hold", (q) => q.eq("companyId", company._id).eq("holdReason", ON_HOLD)).take(1000);
  let released = 0;
  for (const message of held) {
    if (message.status !== "held" || (await builtInOf(ctx, message)) !== key) continue;
    await ctx.db.patch(message._id, { status: "queued", holdReason: undefined, refusal: undefined, problem: undefined, ...dueIn(released * 200) });
    await ctx.scheduler.runAfter(released * 200, internal.messaging.deliver, { messageId: message._id });
    released += 1;
  }
  if (key === "dispatch.callout_cover") for (const jobId of new Set((await covers(ctx, company._id, 50)).map((row) => row.jobId))) await coverJob(ctx, jobId);
}
