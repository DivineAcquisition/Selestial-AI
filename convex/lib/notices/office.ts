/**
 * Telling the office. These are notices to the company's own people, so they go through the member router
 * (convex/lib/notify/route.ts) and nothing else: each person's own email and text settings, their confirmed phone, night
 * hours, branches and sites all still decide. A company-wide choice here can turn a notice off for everyone. It can never
 * turn on somebody else's texts.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { notifyMembers } from "../notify/route";
import { liveTaskByKey } from "../taskState";
import type { RuleKey } from "./catalog";
import { requestTaskKey } from "./officeKeys";
import { noticeSettingsOf, ruleOf, running } from "./settings";

const MINUTE = 60_000;

/** Whether what they asked for is today or tomorrow, on the company's clock. */
export function urgentFor(session: Pick<Doc<"bookingSessions">, "schedule">, timezone: string, now: number): boolean {
  if (!session.schedule) return false;
  if (session.schedule.sameDay) return true;
  return session.schedule.date <= localParts(now + 24 * 60 * MINUTE, timezone).day;
}

/** Who else is told: the person the company named for this notice, if they are still there, or everyone it reaches by role. */
async function named(ctx: MutationCtx, companyId: Id<"companies">, backupId: Id<"members"> | null): Promise<Id<"members">[] | undefined> {
  const member = backupId ? await ctx.db.get(backupId) : null;
  return member && member.companyId === companyId && member.status === "active" ? [member._id] : undefined;
}

/** A request came in and its form says to tell the office. The to-do in Sales is made whatever happens here. */
export async function tellOfficeOfRequest(ctx: MutationCtx, company: Doc<"companies">, session: Doc<"bookingSessions">): Promise<void> {
  const now = Date.now();
  const urgent = urgentFor(session, company.timezone, now);
  const on = await running(ctx, company._id, urgent ? "office_urgent_request" : "office_request");
  // An urgent request with its own notice switched off is still a request.
  const plain = urgent && !on ? await running(ctx, company._id, "office_request") : null;
  const found = on ?? plain;
  if (!found || found.state !== "on") return;
  await notifyMembers(ctx, { companyId: company._id, event: urgent && on ? "urgent_request" : "booking_request", ref: session._id, key: "new" });
  if (urgent && on) await ctx.scheduler.runAfter((on.rule.minutes ?? 30) * MINUTE, internal.notices.requestCheck, { sessionId: session._id });
}

/** Still nobody's: the to-do is open and untouched. Told once more, to the backup when there is one. */
export async function raiseUnclaimed(ctx: MutationCtx, session: Doc<"bookingSessions">): Promise<boolean> {
  if (session.status !== "requested") return false;
  const on = await running(ctx, session.companyId, "office_urgent_request");
  if (!on || on.state !== "on") return false;
  const task = await liveTaskByKey(ctx, session.companyId, requestTaskKey(session._id));
  if (!task || task.status !== "open" || task.withPersonSince !== undefined) return false;
  const only = await named(ctx, session.companyId, on.rule.backupId);
  await notifyMembers(ctx, { companyId: session.companyId, event: "urgent_request", ref: session._id, key: "unclaimed", ...(only ? { only } : {}) });
  return true;
}

/** A customer finished a booking online. Once for the booking, however often its payment is reported. */
export async function tellOfficeOfBooking(ctx: MutationCtx, session: Pick<Doc<"bookingSessions">, "_id" | "companyId">): Promise<void> {
  const on = await running(ctx, session.companyId, "office_booking_confirmed");
  if (on?.state === "on") await notifyMembers(ctx, { companyId: session.companyId, event: "booking_confirmed_online", ref: session._id });
}

/** Somebody has to act on a client's or cleaner's notice: the backup named for that notice, or every Owner and Manager. */
export async function tellOfficeOfNotice(ctx: MutationCtx, row: Doc<"noticeObligations">, event: "customer_update_due" | "customer_notice_attention", rule: RuleKey, key: string): Promise<void> {
  const on = await running(ctx, row.companyId, rule);
  if (!on || on.state !== "on") return;
  // One backup for every client message that needs a person, set where that is said (Settings › Notifications, Office).
  const only = await named(ctx, row.companyId, ruleOf(await noticeSettingsOf(ctx, row.companyId), "office_update_overdue").backupId);
  await notifyMembers(ctx, { companyId: row.companyId, event, ref: row.jobId ?? row.customerId ?? row.cleanerId, key: `${key}:${row._id}`, facts: { obligationId: row._id }, ...(only ? { only } : {}) });
}
