/**
 * Waking an agent when something it waits for really changes, instead of having it look again and again
 * (docs/agents/collaboration.md, "Watching for a change").
 *
 * A watch names one kind of change (WATCHES) to one record or service area, why the agent wants to know, and when it ends.
 * lib/events.ts calls `noticeSubscriptions` for the few event types below; everything else costs nothing. Then:
 *
 *   - the change is read from the record, not taken from the event: "ready" means the cleaner can be offered work now;
 *   - what the agent did itself never wakes it, and a one-time change is told once for each record;
 *   - changes close together are told together, after a minute, in one bounded run at most;
 *   - an event from before the watch, or from while this was switched off, is never passed on;
 *   - a staffing shortage is worked out again from the schedule, with no model, and ends there when it has cleared.
 */
import { v } from "convex/values";

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../../_generated/server";
import { cleanerReadiness } from "../../lib/cleaners/records";
import type { Actor } from "../../lib/events";
import { normalizePostalCode } from "../../lib/settings/business";
import type { Agent } from "../../lib/statuses";
import { DEFAULT_LIMITS, enqueueAgentRun } from "../runtime/runs";
import { personStopReason } from "../runtime/person";
import { recountStaffing } from "./journeys";
import type { Restriction } from "./schema";
import { collaborationOn, collaborationSettings, DAY, HOUR, MAX_DEPTH, MAX_SUBSCRIPTIONS, MAX_WATCH_MS } from "./settings";
import { addMessage, budgetReason, checkedRef, keyOf, nameOf, spend, SYSTEM } from "./store";
import { limitLines, said } from "./words";

type Notice = { id: Id<"events">; companyId: Id<"companies">; type: string; actor: Actor; subject: { table: string; id: string }; data?: Record<string, unknown> };

type Watch = {
  /** Finishes "wake me when …". */
  words: string;
  /** What it can be about. */
  subjects: readonly string[];
  types: readonly string[];
  /** The record changed: told once for each, however many events say it. */
  once?: true;
};

/** The changes an agent may wait for. Each event type here is emitted by the workflow that makes the change. */
export const WATCHES = {
  cleaner_ready: { words: "a cleaner can be offered work", subjects: ["area", "cleaners"], types: ["cleaner.status_changed", "cleaner.requirement_accepted", "cleaner.availability_set", "onboarding.ready_approved"], once: true },
  visit_crew_changed: { words: "a visit's crew changes", subjects: ["jobs"], types: ["assignment.accepted", "assignment.declined", "assignment.cancelled", "assignment.expired"] },
  visit_moved: { words: "a visit moves or is cancelled", subjects: ["jobs"], types: ["job.rescheduled", "job.moved_from_calendar", "job.moved_by_care", "job.cancelled"] },
  visit_done: { words: "the crew reports a visit done", subjects: ["jobs"], types: ["job.completion_reported"], once: true },
  visit_reviewed: { words: "Quality reviews a visit", subjects: ["jobs"], types: ["quality_review.created", "quality_review.updated"] },
  case_moved: { words: "a customer's case moves or closes", subjects: ["retentionCases", "customers"], types: ["retention_case.needs_attention", "retention_case.action_underway", "retention_case.waiting_on_customer", "retention_case.monitoring", "retention_case.closed"] },
  request_resolved: { words: "Care resolves a customer's request", subjects: ["careRequests", "customers"], types: ["care_request.resolved", "care_request.closed_no_action"] },
} as const satisfies Record<string, Watch>;
export type WatchName = keyof typeof WATCHES;
export const WATCH_NAMES = Object.keys(WATCHES) as WatchName[];
export const WATCH_EVENTS: ReadonlySet<string> = new Set(WATCH_NAMES.flatMap((name) => WATCHES[name].types as readonly string[]));

/** Changes this close together are told once. */
const GATHER_MS = 60_000;

export type Subscribed = { ok: true; id: Id<"agentSubscriptions">; expiresAt: number; existing: boolean } | { ok: false; why: string };

export async function subscribe(
  ctx: MutationCtx,
  input: {
    companyId: Id<"companies">;
    agent: Agent;
    watch: string;
    subject: string;
    purpose: string;
    condition?: Doc<"agentSubscriptions">["condition"];
    recurring?: boolean;
    forDays?: number;
    conversationId?: Id<"agentConversations">;
    requestId?: Id<"agentRequests">;
    requestedBy?: Doc<"agentSubscriptions">["requestedBy"];
    restrictions?: readonly Restriction[];
    run?: Doc<"agentRuns">;
    now?: number;
  },
): Promise<Subscribed> {
  const now = input.now ?? Date.now();
  if (!(WATCH_NAMES as readonly string[]).includes(input.watch)) return { ok: false, why: `There is no change called "${input.watch}" to watch for. Use one of: ${WATCH_NAMES.join(", ")}.` };
  const watch: Watch = WATCHES[input.watch as WatchName];
  const [table = "", id = ""] = input.subject.split(":");
  if (!watch.subjects.includes(table)) return { ok: false, why: `Say which record: ${watch.subjects.map((name) => `${name}:<${name === "area" ? "postal code" : "id"}>`).join(" or ")}.` };
  const subject = table === "area" ? (normalizePostalCode(id) ? `area:${normalizePostalCode(id)}` : null) : await checkedRef(ctx, input.companyId, { table, id }).then((ref) => (ref ? keyOf(ref) : null));
  if (!subject) return { ok: false, why: "There is no such record in this company." };
  // A run a watch started may ask to be told once more, never to be told for good: that is how loops begin.
  if (input.recurring && input.run?.trigger.name === "agent.watch") return { ok: false, why: "This work was itself started by a watch, so it can only wait for one more change, not keep watching." };
  const active = await ctx.db
    .query("agentSubscriptions")
    .withIndex("by_company_status", (q) => q.eq("companyId", input.companyId).eq("status", "active"))
    .take(MAX_SUBSCRIPTIONS + 1);
  const same = active.find((row) => row.agent === input.agent && row.event === input.watch && row.subject === subject && row.conversationId === input.conversationId && row.requestedBy?.memberId === input.requestedBy?.memberId);
  if (same) return { ok: true, id: same._id, expiresAt: same.expiresAt, existing: true };
  if (active.length >= MAX_SUBSCRIPTIONS) return { ok: false, why: `This company already watches ${MAX_SUBSCRIPTIONS} things. Cancel one first.` };
  const expiresAt = now + Math.min((input.forDays ?? 14) * DAY, MAX_WATCH_MS);
  const created = await ctx.db.insert("agentSubscriptions", {
    companyId: input.companyId,
    agent: input.agent,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    subject,
    event: input.watch,
    ...(input.condition ? { condition: input.condition } : {}),
    purpose: input.purpose.slice(0, 600),
    recurring: input.recurring === true,
    ...(input.requestedBy ? { requestedBy: input.requestedBy } : {}),
    restrictions: [...(input.restrictions ?? [])],
    ...(input.run ? { createdByRun: input.run._id } : {}),
    status: "active",
    lastEventAt: now,
    seen: [],
    timesFired: 0,
    expiresAt,
    createdAt: now,
  });
  return { ok: true, id: created, expiresAt, existing: false };
}

export async function cancelSubscription(ctx: MutationCtx, row: Doc<"agentSubscriptions">, why: string): Promise<void> {
  if (row.status === "active") await ctx.db.patch(row._id, { status: "cancelled", endedWhy: why.slice(0, 200), pending: undefined });
}

/** The records an event is about, as watches name them, and what to call each one in a line. */
async function subjectsOf(ctx: MutationCtx, event: Notice, watch: WatchName): Promise<{ keys: string[]; record: string; words: string } | null> {
  const data = event.data ?? {};
  if (watch === "cleaner_ready") {
    let cleaner: Doc<"cleaners"> | null = null;
    if (event.subject.table === "cleaners") cleaner = await ctx.db.get(event.subject.id as Id<"cleaners">);
    else if (event.subject.table === "applications" || event.subject.table === "onboardingHandoffs") {
      const handoffId = typeof data.handoffId === "string" ? ctx.db.normalizeId("onboardingHandoffs", data.handoffId) : event.subject.table === "onboardingHandoffs" ? ctx.db.normalizeId("onboardingHandoffs", event.subject.id) : null;
      const handoff = handoffId ? await ctx.db.get(handoffId) : null;
      cleaner = handoff ? await ctx.db.get(handoff.cleanerId) : null;
    }
    if (!cleaner || cleaner.companyId !== event.companyId || !(await usable(ctx, cleaner))) return null;
    return { keys: [`cleaners:${cleaner._id}`, ...cleaner.serviceAreas.map((code) => `area:${normalizePostalCode(code)}`)], record: cleaner._id, words: `${cleaner.name} can be offered work now` };
  }
  const jobId = event.subject.table === "jobs" ? event.subject.id : typeof data.jobId === "string" ? data.jobId : event.subject.table === "qualityReviews" ? ((await ctx.db.get(event.subject.id as Id<"qualityReviews">))?.jobId ?? null) : null;
  if (watch.startsWith("visit_")) return jobId ? { keys: [`jobs:${jobId}`], record: jobId, words: `${WATCHES[watch].words} (${event.type.split(".")[1]!.replace(/_/g, " ")})` } : null;
  const customerId = event.subject.table === "retentionCases" ? (await ctx.db.get(event.subject.id as Id<"retentionCases">))?.customerId : event.subject.table === "careRequests" ? (await ctx.db.get(event.subject.id as Id<"careRequests">))?.customerId : undefined;
  return { keys: [`${event.subject.table}:${event.subject.id}`, ...(customerId ? [`customers:${customerId}`] : [])], record: event.subject.id, words: `${WATCHES[watch].words} (${event.type.split(".")[1]!.replace(/_/g, " ")})` };
}

/** Ready for work in every sense Dispatch means: active, every requirement met, hours given, an area served. A hire alone is not. */
export async function usable(ctx: MutationCtx, cleaner: Doc<"cleaners">): Promise<boolean> {
  if (cleaner.status !== "ready" || !cleaner.serviceAreas.length) return false;
  const company = await ctx.db.get(cleaner.companyId);
  if (!company) return false;
  const hours = await ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", cleaner.companyId).eq("cleanerId", cleaner._id))
    .first();
  return hours !== null && (await cleanerReadiness(ctx, company, cleaner, Date.now())).readiness.eligible;
}

/** Called for every event of the types above (lib/events.ts), in the transaction that made the change. */
export async function noticeSubscriptions(ctx: MutationCtx, event: Notice): Promise<void> {
  if (!WATCH_EVENTS.has(event.type)) return;
  const settings = await collaborationSettings(ctx, event.companyId);
  if (!settings || !(await collaborationOn(ctx, event.companyId))) return;
  const now = Date.now();
  for (const name of WATCH_NAMES) {
    if (!(WATCHES[name].types as readonly string[]).includes(event.type)) continue;
    const rows = await ctx.db
      .query("agentSubscriptions")
      .withIndex("by_company_event_subject", (q) => q.eq("companyId", event.companyId).eq("event", name))
      .take(MAX_SUBSCRIPTIONS * 4);
    const live = rows.filter((row) => row.status === "active");
    if (!live.length) continue;
    const about = await subjectsOf(ctx, event, name);
    if (!about) continue;
    for (const row of live) {
      if (!about.keys.includes(row.subject)) continue;
      if (row.expiresAt <= now) {
        await ctx.db.patch(row._id, { status: "expired", endedWhy: "Its time was up.", pending: undefined });
        continue;
      }
      // The agent's own act never wakes it, and neither does the same event twice.
      if (event.actor.kind === "agent" && event.actor.agent === row.agent) continue;
      if (row.lastEventId === event.id) continue;
      if (row.condition && (event.data ?? {})[row.condition.field] !== row.condition.equals) continue;
      if ((WATCHES[name] as Watch).once && row.seen.includes(about.record)) continue;
      const pending = row.pending ?? { count: 0, words: [], dueAt: now + GATHER_MS };
      await ctx.db.patch(row._id, { lastEventId: event.id, lastEventAt: now, seen: [...row.seen, about.record].slice(-100), pending: { ...pending, count: pending.count + 1, words: [...pending.words, about.words].slice(-10) } });
      if (!row.pending) await ctx.scheduler.runAt(pending.dueAt, internal.agents.collab.subscriptions.flush, { subscriptionId: row._id });
    }
  }
}

export const flush = internalMutation({
  args: { subscriptionId: v.id("agentSubscriptions") },
  handler: async (ctx, args): Promise<"told" | "recounted" | "left"> => {
    const now = Date.now();
    const row = await ctx.db.get(args.subscriptionId);
    if (!row || row.status !== "active" || !row.pending || now < row.pending.dueAt - 1000) return "left";
    // Switched off meanwhile: what happened then is not told later as if it were news.
    if (!(await collaborationOn(ctx, row.companyId))) return (await ctx.db.patch(row._id, { pending: undefined }), "left");
    const conversation = row.conversationId ? await ctx.db.get(row.conversationId) : null;
    if (row.conversationId && (!conversation || conversation.status === "cancelled")) return (await cancelSubscription(ctx, row, "The shared work it was for ended."), "left");
    if (conversation?.pausedAt !== undefined) {
      await ctx.db.patch(row._id, { pending: { ...row.pending, dueAt: now + 15 * GATHER_MS } });
      await ctx.scheduler.runAfter(15 * GATHER_MS, internal.agents.collab.subscriptions.flush, args);
      return "left";
    }
    const gone = await personStopReason(ctx, row, [row.agent]);
    if (gone) return (await cancelSubscription(ctx, row, gone), "left");
    const words = [...new Set(row.pending.words)];
    const fired = row.timesFired + 1;
    await ctx.db.patch(row._id, { pending: undefined, timesFired: fired, ...(row.recurring ? {} : { status: "done" as const, endedWhy: "It happened, and was passed on." }) });

    // A staffing shortage is arithmetic on the schedule: worked out again here, and closed here when it has cleared.
    if (conversation && row.event === "cleaner_ready" && conversation.key?.startsWith("situations:")) return (await recountStaffing(ctx, conversation, words), "recounted");

    if (conversation) await addMessage(ctx, conversation._id, { kind: "update", from: SYSTEM, to: { kind: "agent", agent: row.agent }, text: `${words.join("; ")}.`, key: `watch:${row._id}:${fired}` });
    if (conversation && budgetReason(conversation, "run")) return "told";
    const creator = row.createdByRun ? await ctx.db.get(row.createdByRun) : null;
    const depth = creator?.collab?.depth ?? 0;
    if (depth >= MAX_DEPTH) return "told";
    const started = await enqueueAgentRun(ctx, {
      companyId: row.companyId,
      agent: row.agent,
      trigger: { kind: "event", name: "agent.watch", ...(creator ? { ref: { table: "agentRuns", id: creator._id } } : {}) },
      entityKey: `watch:${row._id}`,
      dedupKey: `watch:${row._id}:${fired}`,
      goal: [`Something you asked to hear about happened: ${words.join("; ")} (${row.subject}).`, `Why you asked: ${said("you", row.purpose)}`, "Read the record again before relying on it. Do what is useful now, or nothing if it no longer matters, then finish with a short line.", ...(row.restrictions.length ? [`Still in force:\n${limitLines(row.restrictions).join("\n")}`] : [])].join("\n\n"),
      ...(creator?.untrusted?.length ? { untrusted: creator.untrusted } : {}),
      ...(creator?.allowedActions ? { allowedActions: creator.allowedActions } : {}),
      ...(row.requestedBy ? { requestedBy: row.requestedBy } : {}),
      limits: { ...DEFAULT_LIMITS },
      ...(row.restrictions.length ? { restrictions: row.restrictions } : {}),
      subjectKey: row.subject.startsWith("area:") ? undefined : row.subject,
      ...(conversation ? { collab: { conversationId: conversation._id, role: "ask" as const, depth: depth + 1, ...(creator?.collab?.readOnly ? { readOnly: true } : {}) } } : {}),
    });
    if (started?.outcome === "started" && conversation) await spend(ctx, conversation._id, { runs: 1 });
    return "told";
  },
});

/** Run with the sweep: watches past their time end, and pending ones whose timer was lost are passed on. */
export const expire = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    const rows = await ctx.db
      .query("agentSubscriptions")
      .withIndex("by_status_expires", (q) => q.eq("status", "active").lt("expiresAt", now))
      .take(100);
    for (const row of rows) await ctx.db.patch(row._id, { status: "expired", endedWhy: "Its time was up.", pending: undefined });
    const waiting = await ctx.db
      .query("agentSubscriptions")
      .withIndex("by_status_expires", (q) => q.eq("status", "active"))
      .take(500);
    for (const row of waiting) if (row.pending && row.pending.dueAt < now - HOUR / 12) await ctx.scheduler.runAfter(0, internal.agents.collab.subscriptions.flush, { subscriptionId: row._id });
    return rows.length;
  },
});

/** Ends every watch on a record that is gone, or by a person who no longer has access. */
export async function endWatchesOn(ctx: MutationCtx, companyId: Id<"companies">, subject: string, why: string): Promise<void> {
  const rows = await ctx.db
    .query("agentSubscriptions")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "active"))
    .take(MAX_SUBSCRIPTIONS + 1);
  for (const row of rows) if (row.subject === subject) await cancelSubscription(ctx, row, why);
}

export const watchWords = (row: Pick<Doc<"agentSubscriptions">, "event" | "agent">) => `${nameOf(row.agent)} hears when ${(WATCHES as Record<string, Watch>)[row.event]?.words ?? row.event.replace(/_/g, " ")}`;
