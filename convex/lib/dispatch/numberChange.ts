/**
 * A cleaner's number was changed. What was texted to the old one may be in someone else's hands now, so nothing more goes
 * there and the links it was sent stop opening their visits: texts still waiting end, and each open visit's links are
 * replaced. The replacements are not texted from here. A person sees which visits they are for and sends them, and any
 * text Dispatch plans after this carries the new link to the new number.
 *
 * A visit they have already checked in at keeps its link: they are holding it, on site.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent, type Actor } from "../events";
import { sendablePhone } from "../messaging/provider";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { assignmentLinks, issueLink, linkState, revokeLink } from "./links";

const DAY = 24 * 60 * 60_000;
const SYSTEM: Actor = { kind: "system" };
export const NUMBER_CHANGED = "Their phone number changed before this went.";

export async function cleanerNumberChanged(ctx: MutationCtx, input: { companyId: Id<"companies">; cleanerId: Id<"cleaners">; name: string; before: string | undefined; after: string | undefined; actor: Actor }): Promise<void> {
  const old = sendablePhone(input.before);
  if (old === null || old === sendablePhone(input.after)) return;
  const now = Date.now();
  const visits: Doc<"assignments">[] = [];
  for (const status of ["accepted", "offered"] as const) {
    visits.push(
      ...(await ctx.db
        .query("assignments")
        .withIndex("by_company_cleaner_status_start", (q) => q.eq("companyId", input.companyId).eq("cleanerId", input.cleanerId).eq("status", status).gte("jobStartsAt", now - 2 * DAY))
        .take(100)),
    );
  }
  let replaced = 0;
  for (const assignment of visits) {
    const waiting = await ctx.db
      .query("messages")
      .withIndex("by_company_assignment", (q) => q.eq("companyId", input.companyId).eq("assignmentId", assignment._id))
      .order("desc")
      .take(50);
    for (const message of waiting) {
      if ((message.status !== "queued" && message.status !== "held") || message.to !== old) continue;
      await ctx.db.patch(message._id, { status: "not_sent", problem: NUMBER_CHANGED, refusal: "overtaken", holdReason: undefined });
      await recordEvent(ctx, { companyId: message.companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose, policy: "overtaken" } });
    }
    if (assignment.checkIn) continue;
    for (const link of await assignmentLinks(ctx, assignment)) {
      if (linkState(link, now) !== "active") continue;
      await revokeLink(ctx, link, "Their phone number changed.", input.actor);
      // The checklist and photos are on the job page too, so only the way into the visit or its offer is replaced.
      if (link.purpose !== "job" && link.purpose !== "offer") continue;
      await issueLink(ctx, { assignment, purpose: link.purpose, expiresAt: link.expiresAt, actor: input.actor });
      replaced += 1;
    }
  }
  if (replaced === 0) return;
  const key = `dispatch.number_changed:${input.cleanerId}`;
  const existing = await liveTaskByKey(ctx, input.companyId, key);
  const taskId =
    existing?._id ??
    (await openTask(ctx, {
      companyId: input.companyId,
      agent: "dispatch",
      title: `Send ${input.name} new links: their number changed`,
      nextAction: "Send a new link for each open visit",
      dueAt: now + DAY,
      completionCondition: "The cleaner has a working link for each open visit, or a person reached them another way",
      about: { table: "cleaners", id: input.cleanerId },
      key,
      actor: SYSTEM,
    }));
  const words = `${input.name}'s number changed. The links texted to the old one are closed for ${replaced === 1 ? "1 open visit" : `${replaced} open visits`}. Send a new link from each visit, or reach them another way. Nothing was texted to either number.`;
  await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: words, dueAt: now + DAY, withPersonSince: now }, SYSTEM, { sameStatus: true });
}
