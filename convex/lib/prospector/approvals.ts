/**
 * Carrying out a decision on a first email Prospector prepared (Focused research, decision 7). Approving binds to
 * exactly that email and that recipient: if the email, the address or the account changed, or the business
 * replied, opted out or went to Sales meanwhile, it is not sent. Approving schedules it for the next sending
 * window; the send path still checks every rule again immediately before it goes. Silence is never approval.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent, type Actor } from "../events";
import { stampOf } from "./outreach";
import { nextWindow, zoneFor } from "./schedule";
import { settingsOf } from "./settings";

export function isProspectorProposal(approval: Pick<Doc<"approvals">, "proposal">): boolean {
  return approval.proposal?.kind === "prospector_outreach";
}

async function record(ctx: MutationCtx, approval: Doc<"approvals">, result: { ok: boolean; detail: string }) {
  const carriedOut = { ...result, at: Date.now() };
  await ctx.db.patch(approval._id, { carriedOut });
  return carriedOut;
}

/** The email the thread is waiting on: the first email, or a follow-up under Ask me first. */
async function waitingMessage(ctx: MutationCtx, sequence: Doc<"prospectorSequences">): Promise<Doc<"prospectorMessages"> | null> {
  const rows = await ctx.db
    .query("prospectorMessages")
    .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
    .take(20);
  const out = rows.filter((row) => row.direction === "out");
  return out.find((row) => row.state === "awaiting_approval") ?? out.find((row) => row.step === sequence.sent + 1) ?? null;
}

async function stop(ctx: MutationCtx, sequence: Doc<"prospectorSequences">, message: Doc<"prospectorMessages"> | null, reason: "declined" | "owner" | "superseded", words: string) {
  const now = Date.now();
  await ctx.db.patch(sequence._id, { state: "stopped", stopReason: reason, approvalId: undefined, nextSendAt: undefined, endedAt: now, updatedAt: now });
  if (message && (message.state === "awaiting_approval" || message.state === "queued" || message.state === "draft")) await ctx.db.patch(message._id, { state: "cancelled", problem: words.slice(0, 300) });
  const org = await ctx.db.get(sequence.organizationId);
  if (org && org.activeContactId === sequence.contactId) await ctx.db.patch(org._id, { activeContactId: undefined, nextAction: words.slice(0, 200), updatedAt: now });
  // A business that already heard from Prospector is left alone for the cool-down, whatever ended the thread.
  if (org && sequence.sent > 0) {
    const settings = await settingsOf(ctx, sequence.companyId);
    await ctx.db.patch(org._id, { coolDownUntil: now + (settings?.limits.coolDownDays ?? 90) * 24 * 60 * 60 * 1000 });
  }
}

export async function afterProspectorDecision(ctx: MutationCtx, approval: Doc<"approvals">, decision: "approved" | "changed" | "skipped", decidedBy: Actor) {
  const proposal = approval.proposal;
  if (proposal?.kind !== "prospector_outreach") return null;
  const sequence = await ctx.db.get(proposal.sequenceId);
  if (!sequence || sequence.companyId !== approval.companyId) return record(ctx, approval, { ok: false, detail: "Not carried out. The email no longer exists." });
  if (sequence.state !== "awaiting_approval") return record(ctx, approval, { ok: false, detail: `Not carried out. The email was already ${sequence.state.replace(/_/g, " ")}.` });
  const message = await waitingMessage(ctx, sequence);
  if (decision !== "approved") {
    const words = decision === "changed" ? `You chose to handle this another way${approval.note ? `: ${approval.note}` : "."}` : `You chose not to send this${approval.note ? `: ${approval.note}` : "."}`;
    await stop(ctx, sequence, message, decision === "changed" ? "owner" : "declined", words);
    if (decision === "skipped") {
      const org = await ctx.db.get(sequence.organizationId);
      if (org && org.stage === "ready") await ctx.db.patch(org._id, { stage: "set_aside", setAsideReason: words.slice(0, 200), updatedAt: Date.now() });
    }
    await recordEvent(ctx, { companyId: approval.companyId, type: "prospector.first_email_declined", actor: decidedBy, subject: { table: "prospectorSequences", id: sequence._id } });
    return record(ctx, approval, { ok: true, detail: "Set aside. Nothing was sent." });
  }
  // Approving authorizes this email, as written, to this person. Anything that moved since means it is not sent.
  const contact = await ctx.db.get(sequence.contactId);
  const org = await ctx.db.get(sequence.organizationId);
  const settings = await settingsOf(ctx, approval.companyId);
  const company = await ctx.db.get(approval.companyId);
  const changed =
    !message || !contact || !org || !settings || !company || !contact.email || message.state !== "awaiting_approval" || stampOf(contact.email, message.subject, message.body) !== proposal.stamp || message.to !== contact.email;
  if (changed) {
    await stop(ctx, sequence, message, "superseded", "The email or the person changed after it was prepared, so it wasn't sent. Prospector prepares it again if it still fits.");
    return record(ctx, approval, { ok: false, detail: "Not carried out. The email or its recipient changed after it was prepared." });
  }
  if (org.owner !== "prospector" || org.stage === "replied" || org.stage === "handed_off" || org.stage === "do_not_contact" || contact.state === "opted_out" || contact.state === "do_not_contact" || contact.state === "bounced") {
    await stop(ctx, sequence, message, "superseded", "The account moved on before the email went, so it wasn't sent.");
    return record(ctx, approval, { ok: false, detail: "Not carried out. The business replied, opted out or went to Sales meanwhile." });
  }
  const now = Date.now();
  const first = message.step <= 1;
  const sendAt = nextWindow(now, zoneFor(org.address?.state, company.timezone), settings.limits.sendStartHour, settings.limits.sendEndHour);
  await ctx.db.patch(sequence._id, { state: sequence.sent > 0 ? "active" : "scheduled", approvalId: undefined, nextSendAt: sendAt, updatedAt: now });
  await ctx.db.patch(message._id, { state: "queued", sendAfter: sendAt, approvedAt: now });
  await ctx.db.patch(org._id, { nextAction: first ? "First email approved; it goes in the next sending window." : `Follow-up ${message.step - 1} approved; it goes in the next sending window unless they reply first.`, updatedAt: now });
  await recordEvent(ctx, { companyId: approval.companyId, type: first ? "prospector.first_email_approved" : "prospector.follow_up_approved", actor: decidedBy, subject: { table: "prospectorSequences", id: sequence._id } });
  return record(ctx, approval, { ok: true, detail: "Approved. It goes from your outreach inbox in the next sending window, after every rule is checked again." });
}

export async function afterProspectorExpiry(ctx: MutationCtx, approval: Doc<"approvals">): Promise<void> {
  const proposal = approval.proposal;
  if (proposal?.kind !== "prospector_outreach") return;
  const sequence = await ctx.db.get(proposal.sequenceId);
  if (!sequence || sequence.state !== "awaiting_approval") return;
  const message = await waitingMessage(ctx, sequence);
  await stop(ctx, sequence, message, "declined", `Nobody approved the ${message && message.step > 1 ? "follow-up" : "first email"} within a week, so it wasn't sent.`);
}
