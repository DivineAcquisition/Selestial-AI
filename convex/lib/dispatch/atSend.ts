/**
 * Whether a planned text to a cleaner is still true at the moment it goes. A text can wait: for quiet hours, an
 * approval, a paused company, a provider outage. By then the cleaner may have checked in, sent a new ETA or finished,
 * so the sender asks this last (convex/messaging.ts claim). A closed link stops a text on its own; this is for what a
 * link doesn't say. The answer is why it no longer goes, or null.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { sendablePhone } from "../messaging/provider";
import { arrivalClock, inCycle } from "./arrival";
import { NUMBER_CHANGED } from "./numberChange";
import { dispatchPolicy } from "./policy";
import { forVisit } from "./residential";

const TO_CLEANERS = new Set<Doc<"messages">["purpose"]>(["offer", "backup_offer", "assignment_confirmed", "reminder", "before_photos", "after_photos", "checklist_link", "check_in_nudge", "reconfirm", "departure_check"]);

/** Calendar's own notice of a move, from before it was one of lib/notices: its key ends with the time it names. One may still be waiting. */
function calendarNotice(message: Doc<"messages">): number | undefined {
  const at = message.jobId && message.dedupeKey.startsWith(`calendar-move:${message.jobId}:`) ? Number(message.dedupeKey.split(":")[2]) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

export async function overtaken(ctx: Pick<QueryCtx, "db">, message: Doc<"messages">, now = Date.now()): Promise<string | null> {
  // A client's message that names a visit's time (a company's own workflow reminding them, say) is only true while the visit
  // still has it. A notice of convex/lib/notices is asked more than this, in its own step.
  const visitAt = message.visitAt ?? calendarNotice(message);
  if (visitAt !== undefined && message.jobId && message.customerId && !message.obligationId) {
    const visit = await ctx.db.get(message.jobId);
    if (!visit || visit.status === "cancelled") return "The visit was cancelled before this went.";
    if (visit.startsAt !== visitAt) return "The visit moved to another time before this went.";
  }
  if (!message.assignmentId || !TO_CLEANERS.has(message.purpose)) return null;
  const assignment = await ctx.db.get(message.assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  if (!assignment || !job) return null;
  // Never to a number that is no longer theirs: whoever has it now could open their visit.
  const cleaner = await ctx.db.get(assignment.cleanerId);
  if (cleaner && message.to && sendablePhone(cleaner.phone) !== message.to) return NUMBER_CHANGED;
  if (job.migration?.held) return "This visit came from a migration and is held until you release it, so nothing about it is sent.";
  if (assignment.status !== "accepted") return null;
  switch (message.purpose) {
    case "reminder":
      if (assignment.checkIn) return "They checked in before the reminder went.";
      if (now >= job.startsAt) return "The visit had started before the reminder went.";
      return null;
    case "check_in_nudge": {
      if (assignment.checkIn) return "They checked in before this went.";
      const own = await ctx.db.get(assignment.companyId);
      const company = own ? await forVisit(ctx, own, job) : null;
      const automatic = message.dedupeKey.startsWith("check_in_nudge:");
      if (company && automatic && !inCycle(message.dedupeKey, assignment._id, arrivalClock(job, assignment, dispatchPolicy(company)))) return "They gave a new ETA before this went.";
      return null;
    }
    case "reconfirm":
    case "departure_check":
      if (assignment.checkIn) return "They checked in before this went.";
      if (now >= job.startsAt) return "The visit had started before this went.";
      return assignment.departed || assignment.late || (message.purpose === "reconfirm" && assignment.reconfirmed) ? "They answered before this went." : null;
    case "before_photos":
    case "after_photos":
    case "checklist_link":
      return assignment.completion ? "They had already submitted the visit." : null;
    default:
      return null;
  }
}
