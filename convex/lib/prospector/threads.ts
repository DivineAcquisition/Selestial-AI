/**
 * Ending a Prospector thread, from the send path (convex/prospectorSend.ts) or a reply (lib/prospector/inbound.ts).
 * Nothing queued or waiting for approval is sent afterwards, and a business that already heard from Prospector cools
 * down (decision 4), unless the thread ends for a reason that should leave the business open, such as a referral.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent } from "../events";
import { closeReview } from "./outreach";
import { settingsOf } from "./settings";
import type { StopReason } from "./spec";

const DAY = 24 * 60 * 60 * 1000;
export const PROSPECTOR = { kind: "agent", agent: "prospector" } as const;
const OPEN = new Set(["queued", "awaiting_approval", "draft"]);

export async function endThread(ctx: MutationCtx, sequence: Doc<"prospectorSequences">, reason: StopReason, words: string, now: number, options: { coolDown?: boolean } = {}): Promise<void> {
  if (sequence.state === "stopped" || sequence.state === "completed") return;
  await ctx.db.patch(sequence._id, { state: "stopped", stopReason: reason, nextSendAt: undefined, approvalId: undefined, endedAt: now, updatedAt: now });
  await cancelOpen(ctx, sequence, words);
  const org = await ctx.db.get(sequence.organizationId);
  if (org) {
    const settings = sequence.sent > 0 && options.coolDown !== false ? await settingsOf(ctx, sequence.companyId) : null;
    await ctx.db.patch(org._id, {
      nextAction: words.slice(0, 200),
      ...(org.activeContactId === sequence.contactId ? { activeContactId: undefined } : {}),
      ...(settings ? { coolDownUntil: now + settings.limits.coolDownDays * DAY } : {}),
      updatedAt: now,
    });
  }
  await recordEvent(ctx, { companyId: sequence.companyId, type: "prospector.thread_stopped", actor: PROSPECTOR, subject: { table: "prospectorSequences", id: sequence._id }, data: { reason } });
}

/**
 * Cancels whatever the thread still had to send: a queued email, one waiting for approval, a draft. An approval still
 * waiting for it is set aside, so nobody is asked about an email that will never go. Set aside, the first-email review
 * passes to the next first email.
 */
export async function cancelOpen(ctx: MutationCtx, sequence: Doc<"prospectorSequences">, words: string): Promise<number> {
  const approval = sequence.approvalId ? await ctx.db.get(sequence.approvalId) : null;
  if (approval?.status === "pending") {
    await ctx.db.patch(approval._id, { status: "expired", note: `No longer needed: ${words}`.slice(0, 500), decidedAt: Date.now() });
    if (approval.proposal?.kind === "prospector_outreach" && approval.proposal.firstReview) await closeReview(ctx, approval, null, Date.now());
  }
  const messages = await ctx.db
    .query("prospectorMessages")
    .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
    .take(40);
  let cancelled = 0;
  for (const row of messages) {
    if (row.direction === "out" && OPEN.has(row.state)) {
      await ctx.db.patch(row._id, { state: "cancelled", problem: words.slice(0, 300) });
      cancelled += 1;
    }
  }
  return cancelled;
}

/** The thread's messages, oldest first. */
export async function threadMessages(ctx: MutationCtx, sequence: Pick<Doc<"prospectorSequences">, "_id">): Promise<Doc<"prospectorMessages">[]> {
  return ctx.db
    .query("prospectorMessages")
    .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
    .take(40);
}
