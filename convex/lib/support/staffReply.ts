/** A staff reply the customer sees and is emailed (docs/support/00-architecture.md): from the desk, or from a draft staff used. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { userError } from "../errors";
import { staffTook } from "./emailCase";
import { audit, changeState, emailRequester } from "./requests";

/** The first name shown with a staff reply. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0]?.slice(0, 40) || "Support";

export async function replyAsStaff(ctx: MutationCtx & { staff: Doc<"staff"> }, request: Doc<"supportRequests">, input: { body: string; asksForInfo: boolean }) {
  if (request.state === "resolved") throw userError("This request is resolved. Reopen it before replying.");
  const me = { kind: "staff" as const, staffId: ctx.staff._id };
  const now = Date.now();
  // First, so nothing automatic that was about to go can go after a person has answered.
  await staffTook(ctx, request._id, now);
  const messageId = await ctx.db.insert("supportMessages", { requestId: request._id, companyId: request.companyId, author: "staff", staffId: ctx.staff._id, staffName: firstName(ctx.staff.name), body: input.body, via: "app", asksForInfo: input.asksForInfo || undefined, attachmentIds: [], at: now });
  let current = request;
  if (input.asksForInfo) current = await changeState(ctx, request, "waiting_customer", me, now, { silent: true });
  else if (request.state === "new" || request.state === "triaged" || request.state === "waiting_customer") current = await changeState(ctx, request, "investigating", me, now, { silent: true });
  await ctx.db.patch(request._id, {
    lastStaffAt: now,
    updatedAt: now,
    awaitingStaff: false,
    ...(request.firstStaffReplyAt === undefined ? { firstStaffReplyAt: now } : {}),
    // Whoever answers an unowned request owns it.
    ...(request.assigneeId === undefined ? { assigneeId: ctx.staff._id } : {}),
  });
  if (request.assigneeId === undefined) await audit(ctx, current, me, "assigned", { to: ctx.staff._id });
  await audit(ctx, current, me, input.asksForInfo ? "asked_for_info" : "replied");
  await emailRequester(ctx, (await ctx.db.get(request._id))!, input.asksForInfo ? "support_needs_info" : "support_reply", messageId);
  return { messageId };
}
