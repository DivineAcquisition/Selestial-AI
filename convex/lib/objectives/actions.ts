/**
 * What a person can do to an objective, shared by the screens (convex/objectives.ts) and chat
 * (lib/chat/objectiveTools.ts), so both make exactly the same checks and records.
 */
import { validateSteps } from "./graph";
import { nextReportAt, type Compose } from "./compose";
import { RESEARCH_KIND } from "./research";
import type { Infer } from "convex/values";

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import type { Access } from "../../agents/chat/start";
import { notFound, userError } from "../errors";
import { assertObjectiveRoom, objectiveRoom } from "../subscriptions/limits";
import { amountOf, baselineFor, close, currentRevision, logEvent } from "./engine";
import { objectivesOff } from "./guard";
import { mayMove } from "./lifecycle";
import { blocking as blocks, composedPlanFor, requestFromRevision, type ObjectiveRequest, type PlanCard } from "./plan";
import { localInstant } from "../sales/cadence";
import { CARE_KIND, minutesWords } from "./care";
import { MARKETING_KIND } from "./marketing";
import { PROSPECTOR_KIND } from "./prospector";
import { QUALITY_KIND } from "./quality";
import { RECRUITER_KIND } from "./recruiter";
import { seesAmounts } from "./visibility";
import { RETENTION_KIND } from "./retention";
import { SALES_KIND } from "./sales";
import type { changeValidator, requestValidator } from "./validators";

export const objectiveHref = (id: Id<"objectives">) => `/app/objectives/${id}`;
const href = objectiveHref;

export async function ownedObjective(ctx: MutationCtx, who: Access, id: Id<"objectives">): Promise<Doc<"objectives">> {
  const objective = await ctx.db.get(id);
  if (!objective || objective.companyId !== who.companyId) notFound();
  return objective;
}

async function insertRevision(ctx: MutationCtx, objective: Pick<Doc<"objectives">, "_id" | "companyId">, revision: number, card: PlanCard, reason: string, by: Id<"members">, compose?: Compose) {
  // The order of the steps is checked before any version is saved: no circle, no step waiting on one that isn't there
  // or can never finish (lib/objectives/graph.ts).
  const problems = validateSteps(card.steps);
  if (problems.length) throw userError(`This plan can't be saved: ${problems[0]}`);
  await ctx.db.insert("objectiveRevisions", {
    companyId: objective.companyId,
    objectiveId: objective._id,
    revision,
    scope: card.scope,
    target: card.target,
    ...(card.deadline ? { deadlineAt: card.deadline.at } : {}),
    steps: card.steps,
    withYou: card.withYou,
    ...(compose && (compose.excluded?.length || compose.report) ? { compose } : {}),
    reason,
    createdBy: by,
    createdAt: Date.now(),
  });
}


/** Saves the plan as a draft. Nothing runs. The same request key returns the same draft. */
export async function saveDraftObjective(ctx: MutationCtx, who: Access, args: { request: Infer<typeof requestValidator>; requestKey?: string; compose?: Compose }) {
  const key = args.requestKey?.slice(0, 80);
  if (key) {
    const seen = await ctx.db
      .query("objectives")
      .withIndex("by_company_request", (q) => q.eq("companyId", who.companyId).eq("requestKey", key))
      .first();
    if (seen) return { objectiveId: seen._id, href: href(seen._id), revision: seen.revision, duplicate: true };
  }
  const plan = await composedPlanFor(ctx, who, args.request as ObjectiveRequest, args.compose, Date.now());
  if (!plan.ok) throw userError(plan.why);
  const card = plan.card;
  const now = Date.now();
  const objectiveId = await ctx.db.insert("objectives", {
    companyId: who.companyId,
    kind: card.kind,
    type: card.type,
    title: card.title.slice(0, 160),
    request: (args.request.request ?? card.title).slice(0, 1000),
    createdBy: who.member._id,
    ownerId: who.member._id,
    timezone: who.company.timezone,
    state: "draft",
    health: "insufficient_data",
    metric: card.metric,
    revision: 1,
    target: card.target,
    actual: 0,
    ...(card.deadline ? { deadlineAt: card.deadline.at } : {}),
    ...(key ? { requestKey: key } : {}),
    createdAt: now,
    updatedAt: now,
  });
  const objective = (await ctx.db.get(objectiveId))!;
  await insertRevision(ctx, objective, 1, card, "First plan.", who.member._id, args.compose);
  await logEvent(ctx, objective, { type: "drafted", words: "Plan saved as a draft. Nothing runs until it's started.", actor: { kind: "member", memberId: who.member._id }, dedupKey: "drafted" });
  return { objectiveId, href: href(objectiveId), revision: 1, duplicate: false };
}

/**
 * Starts the exact revision the person reviewed. A stale revision is refused, the plan is re-checked against the
 * records now, the starting point is read, and the first check runs at once. Starting twice is harmless.
 */
export async function startObjective(ctx: MutationCtx, who: Access, args: { objectiveId: Id<"objectives">; revision: number }) {
  const objective = await ownedObjective(ctx, who, args.objectiveId);
  if (objective.state === "active" && objective.activated?.revision === args.revision) return { ok: true as const, already: true };
  if (objective.revision !== args.revision) throw userError("The plan changed since you reviewed it. Review the new version before starting.");
  if (!mayMove(objective.state, "active") || objective.state === "paused") throw userError(objective.state === "paused" ? "Resume it instead." : "This objective can't be started again.");
  const revision = await currentRevision(ctx, objective);
  if (!revision) notFound();
  // Re-check everything the card said, against the records now.
  const plan = await composedPlanFor(ctx, who, requestFromRevision(revision), revision.compose, Date.now(), objective._id);
  if (!plan.ok) throw userError(plan.why);
  const blocking = plan.card.needs.filter(blocks);
  if (blocking.length) throw userError(blocking[0].words);
  const now = Date.now();
  if (revision.deadlineAt !== undefined && revision.deadlineAt <= now) throw userError("The deadline has passed. Change the date before starting.");
  // The plan's concurrent objectives (lib/subscriptions/limits.ts objectiveRoom), checked last, inside this transaction.
  await assertObjectiveRoom(ctx, who.company);
  const base = await baselineFor(ctx, who.company, revision.scope, now);
  await ctx.db.patch(objective._id, {
    state: "active",
    activated: { revision: revision.revision, by: who.member._id, at: now },
    baseline: base.baseline,
    actual: 0,
    health: "insufficient_data",
    nextCheckAt: now,
    ...(revision.compose?.report ? { report: { ...revision.compose.report, nextAt: nextReportAt(revision.compose.report, objective.timezone, now) } } : {}),
    ...(revision.scope.kind === "dispatch.coverage" || revision.scope.kind === "quality.review_coverage" ? { cursorAt: now } : {}),
    updatedAt: now,
  });
  await logEvent(ctx, objective, {
    type: "started",
    words: `Started by ${who.member.name || "a manager"}. ${base.words}`,
    actor: { kind: "member", memberId: who.member._id },
    dedupKey: `started:${revision.revision}`,
  });
  await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "started" });
  return { ok: true as const, already: false };
}

/**
 * Pauses the objective, until a date if one is given ("pause outreach until Monday"): it resumes by itself at the
 * start of that day on the company's clock (the sweep, convex/objectives.ts). Pausing stops objective-owned work only;
 * each agent's own routines carry on as they always do.
 */
export async function pauseObjective(ctx: MutationCtx, who: Access, args: { objectiveId: Id<"objectives">; note?: string; until?: string }) {
  const objective = await ownedObjective(ctx, who, args.objectiveId);
  if (objective.state === "paused" && !args.until) return { ok: true };
  if (objective.state !== "paused" && !mayMove(objective.state, "paused")) throw userError("Only an active objective can be paused.");
  const now = Date.now();
  let resumeAt: number | undefined;
  if (args.until) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.until)) throw userError("Give the date to resume as YYYY-MM-DD.");
    resumeAt = localInstant(args.until, 0, objective.timezone);
    if (!(resumeAt > now)) throw userError("The date to resume must be in the future.");
    if (resumeAt - now > 90 * 24 * 60 * 60 * 1000) throw userError("Pause for at most 90 days; stop it instead if it's no longer needed.");
    if (objective.deadlineAt !== undefined && resumeAt >= objective.deadlineAt) throw userError("That's on or after the objective's end date. Stop it instead, or change the date first.");
  }
  // A paused objective with a resume date waits on the sweep by its next check, which is the resume moment.
  await ctx.db.patch(objective._id, { state: "paused", nextCheckAt: resumeAt, resumeAt, updatedAt: now });
  const until = resumeAt ? ` until ${new Intl.DateTimeFormat("en-US", { timeZone: objective.timezone, weekday: "long", month: "short", day: "numeric" }).format(new Date(resumeAt))}` : "";
  await logEvent(ctx, objective, { type: "paused", words: `Paused${until}${args.note ? `: ${args.note.slice(0, 200)}` : ""}. Agent work for it stops at its next step; anything already sent stays sent.`, actor: { kind: "member", memberId: who.member._id } });
  return { ok: true, resumeAt: resumeAt ?? null };
}

/** The sweep's resume of an objective paused until a date. Objectives switched off stay paused, and say why. */
export async function resumeWhenDue(ctx: MutationCtx, objective: Doc<"objectives">, now: number): Promise<void> {
  if (objective.state !== "paused" || objective.resumeAt === undefined || objective.resumeAt > now) return;
  const off = await objectivesOff(ctx, objective.companyId);
  const company = off ? null : await ctx.db.get(objective.companyId);
  const room = company ? await objectiveRoom(ctx, company) : null;
  const held = off ?? (room && !room.ok ? room.words : null);
  if (held) {
    await ctx.db.patch(objective._id, { nextCheckAt: undefined, resumeAt: undefined, updatedAt: now });
    await logEvent(ctx, objective, { type: "resume_held", words: `Didn't resume on its date: ${held}`, dedupKey: `resume_held:${objective.resumeAt}` });
    return;
  }
  await ctx.db.patch(objective._id, { state: "active", nextCheckAt: now, resumeAt: undefined, updatedAt: now });
  await logEvent(ctx, objective, { type: "resumed", words: "Resumed on the date set when it was paused.", dedupKey: `resumed:${objective.resumeAt}` });
  await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "resumed" });
}

export async function resumeObjective(ctx: MutationCtx, who: Access, args: { objectiveId: Id<"objectives"> }) {
  const objective = await ownedObjective(ctx, who, args.objectiveId);
  if (objective.state === "active") return { ok: true };
  if (objective.state !== "paused") throw userError("Only a paused objective can be resumed.");
  const off = await objectivesOff(ctx, who.companyId);
  if (off) throw userError(off);
  await assertObjectiveRoom(ctx, who.company);
  const now = Date.now();
  await ctx.db.patch(objective._id, { state: "active", nextCheckAt: now, resumeAt: undefined, updatedAt: now });
  await logEvent(ctx, objective, { type: "resumed", words: "Resumed.", actor: { kind: "member", memberId: who.member._id } });
  await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "resumed" });
  return { ok: true };
}

/** Stops the objective. It cancels no booking, subscription, hiring process or employment. */
export async function cancelObjective(ctx: MutationCtx, who: Access, args: { objectiveId: Id<"objectives">; note?: string }) {
  const objective = await ownedObjective(ctx, who, args.objectiveId);
  if (objective.state === "closed") return { ok: true };
  await close(ctx, objective, "cancelled", `Stopped by ${who.member.name || "a manager"}${args.note ? `: ${args.note.slice(0, 200)}` : ""}. Nothing it touched is cancelled: bookings, recurring plans, applicants, cleaners and anything already sent stay as they are.`, { kind: "member", memberId: who.member._id });
  return { ok: true };
}

/**
 * Changes the target, date or scope. Without `confirm` it only returns what would change. Confirmed, it saves a new
 * revision; work started for the old one is refused at its next step. A lower target is allowed only as an explicit
 * change by a person, logged with the reason; it is never made by Selestial.
 */
export async function reviseObjective(ctx: MutationCtx, who: Access, args: { objectiveId: Id<"objectives">; revision: number; change: Infer<typeof changeValidator>; reason: string; confirm?: boolean }) {
  const objective = await ownedObjective(ctx, who, args.objectiveId);
  if (objective.state === "closed") throw userError("This objective has ended. Start a new one instead.");
  if (objective.revision !== args.revision) throw userError("The plan changed since you looked. Review the latest version.");
  const reason = args.reason.trim();
  if (!reason) throw userError("Say why it's changing.");
  // A money objective's target and terms are the Owner's to change (D18). Pausing and stopping stay open to Managers.
  if (!seesAmounts(objective, who.role)) throw userError("Only the Owner changes a revenue objective. You can still pause or stop it.");
  const current = (await currentRevision(ctx, objective))!;
  const was = requestFromRevision(current);
  const changed: ObjectiveRequest =
    was.kind === RECRUITER_KIND
      ? { ...was, target: args.change.target ?? was.target, deadline: args.change.deadline ?? was.deadline, zips: args.change.zips ?? was.zips, minWeekdays: args.change.minWeekdays ?? was.minWeekdays }
      : was.kind === SALES_KIND
        ? { ...was, amountCents: args.change.target ?? was.amountCents, deadline: args.change.deadline ?? was.deadline, allowDiscounts: args.change.allowDiscounts ?? was.allowDiscounts, ...(args.change.zips ? { zips: args.change.zips } : {}), ...(args.change.adCeilingCents !== undefined ? { adCeilingCents: Math.max(0, Math.round(args.change.adCeilingCents)) } : {}) }
        : was.kind === RETENTION_KIND
          ? { ...was, amountCents: args.change.target ?? was.amountCents, deadline: args.change.deadline ?? was.deadline, discountCeiling: args.change.discountCeiling ?? was.discountCeiling }
          : was.kind === CARE_KIND
            ? { ...was, target: args.change.target ?? was.target, ...(args.change.deadline ? { deadline: args.change.deadline } : {}), minutes: args.change.minutes ?? was.minutes }
            : was.kind === MARKETING_KIND || was.kind === PROSPECTOR_KIND
              ? { ...was, target: args.change.target ?? was.target, deadline: args.change.deadline ?? was.deadline }
            : was.kind === RESEARCH_KIND
              ? { ...was, deadline: args.change.deadline ?? was.deadline }
            : was.kind === QUALITY_KIND
              ? { ...was, target: args.change.target ?? was.target, ...(args.change.deadline ? { deadline: args.change.deadline } : {}), hours: args.change.hours ?? was.hours }
              : { ...was, target: args.change.target ?? was.target, ...(args.change.deadline ? { deadline: args.change.deadline } : {}), leadHours: args.change.leadHours ?? was.leadHours };
  // A change keeps what the person composed: what they ruled out stays out, and the update cadence stays.
  const plan = await composedPlanFor(ctx, who, changed, current.compose, Date.now(), objective._id);
  if (!plan.ok) throw userError(plan.why);
  const card = plan.card;
  const changes: string[] = [];
  if (card.target !== current.target) changes.push(`Target ${amountOf(objective, current.target)} → ${amountOf(objective, card.target)}${card.target < current.target ? " (lower)" : ""}`);
  if ((card.deadline?.at ?? null) !== (current.deadlineAt ?? null)) changes.push(`Deadline → ${card.deadline?.words ?? "none"}`);
  if (card.scope.kind === RECRUITER_KIND && current.scope.kind === RECRUITER_KIND) {
    if (card.scope.zips.join(",") !== current.scope.zips.join(",")) changes.push(`Area → ${card.scope.zips.length} ZIP codes`);
    if (card.scope.minWeekdays !== current.scope.minWeekdays) changes.push(`Availability → at least ${card.scope.minWeekdays} weekdays`);
  }
  if (card.scope.kind === SALES_KIND && current.scope.kind === SALES_KIND && (card.scope.zips ?? []).join(",") !== (current.scope.zips ?? []).join(",")) changes.push(`Area → ${(card.scope.zips ?? []).join(", ") || "everywhere"}`);
  if (card.scope.kind === "dispatch.coverage" && current.scope.kind === "dispatch.coverage" && card.scope.leadHours !== current.scope.leadHours) changes.push(`Checked ${current.scope.leadHours} → ${card.scope.leadHours} hours ahead`);
  if (card.scope.kind === CARE_KIND && current.scope.kind === CARE_KIND && card.scope.minutes !== current.scope.minutes) changes.push(`Response time ${minutesWords(current.scope.minutes)} → ${minutesWords(card.scope.minutes)}`);
  if (card.scope.kind === QUALITY_KIND && current.scope.kind === QUALITY_KIND && card.scope.hours !== current.scope.hours) changes.push(`Reviewed within ${current.scope.hours} → ${card.scope.hours} hours`);
  if (card.scope.kind === SALES_KIND && current.scope.kind === SALES_KIND && card.scope.adCeilingCents !== current.scope.adCeilingCents) changes.push(`Ad planning ceiling → ${card.scope.adCeilingCents === undefined ? "none" : dollarsOf(card.scope.adCeilingCents)} (spending still needs its own authorization)`);
  if (card.scope.kind === SALES_KIND && current.scope.kind === SALES_KIND && card.scope.allowDiscounts !== current.scope.allowDiscounts) changes.push(card.scope.allowDiscounts ? "Discounts inside your rules allowed" : "No discounts from now on");
  if (card.scope.kind === RETENTION_KIND && current.scope.kind === RETENTION_KIND && card.scope.discountCeiling !== current.scope.discountCeiling) changes.push(`Discount ceiling ${current.scope.discountCeiling}% → ${card.scope.discountCeiling}%`);
  if (!changes.length) return { confirmed: false, changes, effects: ["Nothing would change."] };
  const effects =
    objective.state === "active"
      ? ["Work under way for the old plan stops at its next step.", "The next round follows the new plan.", "Your starting point and history are kept."]
      : ["The draft is updated. Nothing runs until it's started."];
  if (!args.confirm) return { confirmed: false, changes, effects };
  const next = objective.revision + 1;
  await insertRevision(ctx, objective, next, card, reason.slice(0, 300), who.member._id, current.compose);
  const now = Date.now();
  await ctx.db.patch(objective._id, {
    revision: next,
    target: card.target,
    deadlineAt: card.deadline?.at,
    title: card.title.slice(0, 160),
    // A suggestion was for the plan that just changed.
    recommendation: undefined,
    ...(objective.state !== "draft" ? { activated: { revision: next, by: who.member._id, at: objective.activated?.at ?? now } } : {}),
    updatedAt: now,
    nextCheckAt: objective.state === "active" ? now : objective.nextCheckAt,
  });
  await logEvent(ctx, { ...objective, revision: next }, { type: "revised", words: `${changes.join("; ")}. Why: ${reason.slice(0, 200)}`, actor: { kind: "member", memberId: who.member._id } });
  if (objective.state === "active") await ctx.scheduler.runAfter(0, internal.objectives.evaluateNow, { objectiveId: objective._id, reason: "revised" });
  return { confirmed: true, changes, effects, revision: next };
}

/** Whole dollars, for a change summary. */
function dollarsOf(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}
