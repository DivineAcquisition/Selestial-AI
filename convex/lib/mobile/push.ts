/**
 * Mobile notices and push (docs/mobile/00-architecture.md). Nothing here runs unless this backend has the mobile app on
 * (MOBILE_APP=on, ./switch.ts). Called by recordEvent for the few events listed in MOBILE_EVENT_TYPES, so every product path that already records what happened reaches the app without remembering
 * to. Nothing here can stop the event from being recorded, and nothing here sends a text or an email: the existing
 * notice router (lib/notify) keeps doing that, so a phone with the app never doubles an SMS or email.
 *
 * Each event becomes at most one in-app notice per person (dedupe by event), with lock-screen-safe words. A push is
 * queued only when that person has a live installation with a token; delivery re-checks the membership or the My Work
 * binding at send time (convex/mobilePush.ts), so revoked access gets nothing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import type { Actor, Subject } from "../events";
import { approvalAudience } from "../notify/fromEvents";
import { reachOf } from "../branches/scope";
import { isManager, roleOf } from "../roles";
import { MOST_PHONES, type MobileNoticeKind } from "./schema";
import { mobileAppOn } from "./switch";

export const MOBILE_EVENT_TYPES = new Set([
  "assignment.offered",
  "assignment.cancelled",
  "job.report_added",
  "assignment.delay_reported",
  "assignment.no_check_in_alerted",
  "assignment.no_show_suspected",
  "dispatch.cover_alerted",
  "approval.requested",
  "quality_request.sent",
  "assignment.completion_submitted",
]);

type Audience = Doc<"mobileNotices">["audience"];
type Target = Doc<"mobileNotices">["target"];
type Planned = { audience: Audience; kind: MobileNoticeKind; target: Target };

/** Lock-screen words: never a customer, an address, access details, a cleaner's name or an amount. */
export const NOTICE_WORDS: Record<MobileNoticeKind, { title: string; body: string }> = {
  offer: { title: "New visit offer", body: "Open Selestial to see it and answer." },
  assignment_changed: { title: "A visit changed", body: "Your schedule was updated. Open Selestial to see it." },
  urgent_issue: { title: "Urgent issue on a visit", body: "A cleaner reported something urgent. Open Selestial." },
  running_late: { title: "Cleaner running late", body: "A cleaner sent a new arrival time." },
  coverage_gap: { title: "Coverage needs you", body: "A visit is short of a cleaner." },
  approval: { title: "Approval needed", body: "An agent is waiting for your decision." },
  evidence_request: { title: "Evidence requested", body: "The office asked for something on one of your visits." },
  visit_submitted: { title: "Visit submitted", body: "A crew submitted a visit. Quality review is separate." },
};

/** Push priority by kind: offers and urgent problems interrupt; the rest are normal. */
export const URGENT_KINDS: ReadonlySet<MobileNoticeKind> = new Set(["offer", "urgent_issue", "coverage_gap"]);

type About = { table: "jobs"; doc: Doc<"jobs"> | null } | { table: "approvals"; doc: Doc<"approvals"> };

/**
 * The Owners and Managers who hear about a record: `only` these where the record names its deciders. Someone limited to
 * some branches or sites hears only about records that are theirs, as with every other notice (lib/notify/route.ts).
 */
async function office(ctx: MutationCtx, companyId: Id<"companies">, about: About, only?: readonly Id<"members">[]): Promise<Audience[]> {
  if (!about.doc || about.doc.companyId !== companyId) return [];
  const rows = await ctx.db
    .query("members")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .take(500);
  const out: Audience[] = [];
  for (const member of rows) {
    if (member.status !== "active" || !member.userId || !isManager(roleOf(member.role)) || (only && !only.includes(member._id))) continue;
    const reach = reachOf(ctx.db, member);
    if (reach && !(await reach.sees(about.table, about.doc))) continue;
    out.push({ kind: "member", memberId: member._id });
  }
  return out;
}

const visitManagers = async (ctx: MutationCtx, companyId: Id<"companies">, jobId: Id<"jobs">) => office(ctx, companyId, { table: "jobs", doc: await ctx.db.get(jobId) });

async function assignmentOf(ctx: MutationCtx, companyId: Id<"companies">, subject: Subject): Promise<Doc<"assignments"> | null> {
  if (subject.table !== "assignments") return null;
  const row = await ctx.db.get(subject.id as Id<"assignments">);
  return row && row.companyId === companyId ? row : null;
}

/** Who hears about this event, and where the notice opens. Empty when nobody should. */
export async function plan(ctx: MutationCtx, event: { companyId: Id<"companies">; type: string; actor: Actor; subject: Subject; data?: Record<string, unknown> }): Promise<Planned[]> {
  const { companyId } = event;
  switch (event.type) {
    case "assignment.offered": {
      const a = await assignmentOf(ctx, companyId, event.subject);
      return a ? [{ audience: { kind: "cleaner", cleanerId: a.cleanerId }, kind: "offer", target: { kind: "offer", assignmentId: a._id } }] : [];
    }
    case "assignment.cancelled": {
      // Released or reassigned: the cleaner hears the visit changed, never who has it now.
      const a = await assignmentOf(ctx, companyId, event.subject);
      if (!a || event.actor.kind === "cleaner_account" || event.actor.kind === "cleaner") return [];
      return [{ audience: { kind: "cleaner", cleanerId: a.cleanerId }, kind: "assignment_changed", target: { kind: "schedule" } }];
    }
    case "job.report_added": {
      if (event.data?.urgency !== "urgent" || event.subject.table !== "jobs") return [];
      const jobId = event.subject.id as Id<"jobs">;
      return (await visitManagers(ctx, companyId, jobId)).map((audience) => ({ audience, kind: "urgent_issue" as const, target: { kind: "job" as const, jobId } }));
    }
    case "assignment.delay_reported":
    case "assignment.no_check_in_alerted":
    case "assignment.no_show_suspected": {
      const a = await assignmentOf(ctx, companyId, event.subject);
      if (!a) return [];
      const kind: MobileNoticeKind = event.type === "assignment.delay_reported" ? "running_late" : "coverage_gap";
      return (await visitManagers(ctx, companyId, a.jobId)).map((audience) => ({ audience, kind, target: { kind: "job" as const, jobId: a.jobId } }));
    }
    case "dispatch.cover_alerted": {
      const jobId = typeof event.data?.jobId === "string" ? ctx.db.normalizeId("jobs", event.data.jobId) : null;
      if (!jobId) return [];
      return (await visitManagers(ctx, companyId, jobId)).map((audience) => ({ audience, kind: "coverage_gap" as const, target: { kind: "job" as const, jobId } }));
    }
    case "assignment.completion_submitted": {
      const a = await assignmentOf(ctx, companyId, event.subject);
      if (!a) return [];
      return (await visitManagers(ctx, companyId, a.jobId)).map((audience) => ({ audience, kind: "visit_submitted" as const, target: { kind: "job" as const, jobId: a.jobId } }));
    }
    case "approval.requested": {
      if (event.subject.table !== "approvals") return [];
      const approval = await ctx.db.get(event.subject.id as Id<"approvals">);
      const company = await ctx.db.get(companyId);
      if (!approval || !company || approval.companyId !== companyId) return [];
      const routed = await approvalAudience(ctx, company, approval);
      const people = await office(ctx, companyId, { table: "approvals", doc: approval }, routed);
      return people.map((audience) => ({ audience, kind: "approval" as const, target: { kind: "approval" as const, approvalId: approval._id } }));
    }
    case "quality_request.sent": {
      if (event.subject.table !== "qualityRequests") return [];
      const request = await ctx.db.get(event.subject.id as Id<"qualityRequests">);
      if (!request || request.companyId !== companyId || request.recipient.kind !== "cleaner") return [];
      const cleanerId = request.recipient.cleanerId;
      const assignment = await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", request.jobId))
        .take(50);
      const own = assignment.find((row) => row.cleanerId === cleanerId && row.status === "accepted");
      return [{ audience: { kind: "cleaner", cleanerId }, kind: "evidence_request", target: own ? { kind: "visit", assignmentId: own._id } : { kind: "schedule" } }];
    }
  }
  return [];
}

export const audienceIdOf = (audience: Audience): string => (audience.kind === "member" ? audience.memberId : audience.cleanerId);

/** Live installations with a push token for one person in one company. */
export async function liveInstallations(ctx: MutationCtx, companyId: Id<"companies">, audienceId: string): Promise<Doc<"mobileInstallations">[]> {
  const rows = await ctx.db
    .query("mobileInstallations")
    .withIndex("by_audience", (q) => q.eq("companyId", companyId).eq("audienceId", audienceId))
    .take(MOST_PHONES);
  return rows.filter((row) => row.invalidAt === undefined && row.expoToken && row.permission === "granted");
}

/** Push delivery is off unless this backend turns on the app and, apart from it, push (MOBILE_PUSH=on). Notices are still written for the app. */
export function pushEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return mobileAppOn(env) && (env.MOBILE_PUSH ?? "").trim() === "on";
}

/** Plans and writes the notices for one event. Nothing while the app is off. A notice that can't be planned is skipped. */
export async function mobileNoticesForEvent(ctx: MutationCtx, event: { id: Id<"events">; companyId: Id<"companies">; type: string; actor: Actor; subject: Subject; data?: Record<string, unknown> }): Promise<number> {
  if (!mobileAppOn()) return 0;
  let planned: Planned[];
  try {
    planned = await plan(ctx, event);
  } catch {
    return 0;
  }
  let written = 0;
  const now = Date.now();
  for (const item of planned) {
    const audienceId = audienceIdOf(item.audience);
    const dedupeKey = `${event.type}:${event.subject.id}:${audienceId}`;
    const existing = await ctx.db
      .query("mobileNotices")
      .withIndex("by_company_dedupe", (q) => q.eq("companyId", event.companyId).eq("dedupeKey", dedupeKey))
      .order("desc")
      .first();
    // The same offer re-sent, or an alert repeated within six hours of the last notice, is one notice.
    if (existing && now - existing.createdAt < 6 * 60 * 60 * 1000) continue;
    const devices = await liveInstallations(ctx, event.companyId, audienceId);
    const words = NOTICE_WORDS[item.kind];
    const state = devices.length === 0 ? "none" : pushEnabled() ? "queued" : "off";
    const noticeId = await ctx.db.insert("mobileNotices", { companyId: event.companyId, audience: item.audience, audienceId, kind: item.kind, title: words.title, body: words.body, target: item.target, dedupeKey, createdAt: now, push: { state, attempts: 0 } });
    if (state === "queued") await ctx.scheduler.runAfter(0, internal.mobilePush.deliver, { noticeId });
    written += 1;
  }
  return written;
}

// ── Expo push (pure) ─────────────────────────────────────────────────────────────────────────────

export type ExpoMessage = { to: string; title: string; body: string; sound: "default" | null; priority: "high" | "normal"; data: { noticeId: string; companyId: string; target: Target }; channelId: string };

/** The message Expo sends for one notice to one device. The target lets the app open the right record; it holds ids only. */
export function expoMessage(notice: Pick<Doc<"mobileNotices">, "_id" | "companyId" | "kind" | "title" | "body" | "target">, token: string): ExpoMessage {
  const urgent = URGENT_KINDS.has(notice.kind);
  return { to: token, title: notice.title, body: notice.body, sound: urgent ? "default" : null, priority: urgent ? "high" : "normal", channelId: urgent ? "urgent" : "default", data: { noticeId: notice._id, companyId: notice.companyId, target: notice.target } };
}

/** Delays between delivery attempts after a failure: bounded, then the notice stays "failed" and in-app only. */
export const RETRY_DELAYS_MS = [30_000, 5 * 60_000, 30 * 60_000] as const;

export function nextRetry(attempts: number): number | null {
  return attempts < RETRY_DELAYS_MS.length ? RETRY_DELAYS_MS[attempts] : null;
}
