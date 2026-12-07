/**
 * Carrying out a decision on an email Prospector prepared (decision 7): the first-email review, which only the Owner
 * decides, and any first email, follow-up or answer under Ask me first. Approving binds to exactly that email and that
 * recipient: if the email, the address or the account changed, or the business replied, opted out or went to Sales
 * meanwhile, it is not sent. Approving schedules it for the next sending window; the send path still checks every rule
 * again immediately before it goes. Silence is never approval.
 *
 * The review approved and carried out, first emails, follow-ups and answers go within the limits from then on. Skipped,
 * handled another way, expired or not carried out, the next first email becomes the review.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordEvent, type Actor } from "../events";
import { handOff, handOffOrAsk, taskForPerson } from "./handoff";
import { closeReview, stampOf } from "./outreach";
import { nextWindow, zoneFor } from "./schedule";
import { settingsOf } from "./settings";
import { endThread } from "./threads";

export function isProspectorProposal(approval: Pick<Doc<"approvals">, "proposal">): boolean {
  return approval.proposal?.kind === "prospector_outreach" || approval.proposal?.kind === "prospector_handoff";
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
  if (proposal?.kind === "prospector_handoff") return afterHandoffDecision(ctx, approval, proposal, decision, decidedBy);
  if (proposal?.kind !== "prospector_outreach") return null;
  const carriedOut = await afterOutreachDecision(ctx, approval, proposal, decision, decidedBy);
  if (proposal.firstReview) await closeReview(ctx, approval, decision === "approved" && carriedOut.ok ? { approvedBy: approval.decidedBy, actor: decidedBy } : null, Date.now());
  return carriedOut;
}

async function afterOutreachDecision(
  ctx: MutationCtx,
  approval: Doc<"approvals">,
  proposal: { sequenceId: Doc<"prospectorSequences">["_id"]; stamp: string },
  decision: "approved" | "changed" | "skipped",
  decidedBy: Actor,
) {
  const sequence = await ctx.db.get(proposal.sequenceId);
  if (!sequence || sequence.companyId !== approval.companyId) return record(ctx, approval, { ok: false, detail: "Not carried out. The email no longer exists." });
  if (sequence.state !== "awaiting_approval") return record(ctx, approval, { ok: false, detail: `Not carried out. The email was already ${sequence.state.replace(/_/g, " ")}.` });
  // A newer email took this one's place (they replied, and Prospector wrote an answer): this decision is about nothing now.
  if (sequence.approvalId && sequence.approvalId !== approval._id) return record(ctx, approval, { ok: false, detail: "Not carried out. A newer email replaced this one." });
  const message = await waitingMessage(ctx, sequence);
  if (message?.kind === "answer") return afterAnswerDecision(ctx, approval, proposal, sequence, message, decision, decidedBy);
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
  if (proposal?.kind === "prospector_handoff") {
    // Nobody decided: the interest stays in front of a person rather than going quiet.
    const org = await ctx.db.get(proposal.organizationId);
    if (org && org.owner === "prospector") await taskForPerson(ctx, { org, key: `prospector:handoff:${proposal.sequenceId}`, title: `${org.name} is interested: decide who follows up`, nextAction: "Nobody approved handing this to Sales. Hand it over or reply yourself.", now: Date.now() });
    return;
  }
  if (proposal?.kind !== "prospector_outreach") return;
  // Nobody reviewed Prospector's first email in time: the next one is offered for review instead.
  if (proposal.firstReview) await closeReview(ctx, approval, null, Date.now());
  const sequence = await ctx.db.get(proposal.sequenceId);
  if (!sequence || sequence.state !== "awaiting_approval" || (sequence.approvalId && sequence.approvalId !== approval._id)) return;
  const message = await waitingMessage(ctx, sequence);
  if (message?.kind === "answer") {
    // An interested business doesn't wait on an unread approval: Sales takes it as it stands.
    await ctx.db.patch(message._id, { state: "cancelled", problem: "Nobody approved the answer in time, so Sales takes it from here." });
    await ctx.db.patch(sequence._id, { state: "answering", approvalId: undefined, updatedAt: Date.now() });
    await handOffOrAsk(ctx, { sequence: { ...sequence, state: "answering", approvalId: undefined }, why: "Nobody approved Prospector's answer in time, so Sales takes it as it stands.", now: Date.now() });
    return;
  }
  await stop(ctx, sequence, message, "declined", `Nobody approved the ${message && message.step > 1 ? "follow-up" : "first email"} within a week, so it wasn't sent.`);
}

/** A decision on Prospector's answer to an interested prospect. */
async function afterAnswerDecision(
  ctx: MutationCtx,
  approval: Doc<"approvals">,
  proposal: { stamp: string },
  sequence: Doc<"prospectorSequences">,
  message: Doc<"prospectorMessages">,
  decision: "approved" | "changed" | "skipped",
  decidedBy: Actor,
) {
  const now = Date.now();
  if (decision !== "approved") {
    const words = decision === "changed" ? `You're answering this yourself${approval.note ? `: ${approval.note}` : "."} Prospector writes nothing more here.` : `You chose not to send Prospector's answer${approval.note ? `: ${approval.note}` : "."} Reply yourself or hand it to Sales.`;
    await endThread(ctx, sequence, decision === "changed" ? "owner" : "declined", words, now, { coolDown: false });
    await recordEvent(ctx, { companyId: approval.companyId, type: "prospector.answer_declined", actor: decidedBy, subject: { table: "prospectorSequences", id: sequence._id } });
    return record(ctx, approval, { ok: true, detail: "Nothing was sent." });
  }
  const [contact, org, settings, company] = await Promise.all([ctx.db.get(sequence.contactId), ctx.db.get(sequence.organizationId), settingsOf(ctx, approval.companyId), ctx.db.get(approval.companyId)]);
  if (!contact?.email || !org || !settings || !company || message.state !== "awaiting_approval" || stampOf(contact.email, message.subject, message.body) !== proposal.stamp || message.to !== contact.email) {
    await ctx.db.patch(message._id, { state: "cancelled", problem: "The answer or the person changed after it was written." });
    await ctx.db.patch(sequence._id, { state: "answering", approvalId: undefined, updatedAt: now });
    return record(ctx, approval, { ok: false, detail: "Not carried out. The answer or its recipient changed after it was written." });
  }
  if (org.owner !== "prospector" || org.stage === "handed_off" || contact.state === "opted_out" || contact.state === "do_not_contact" || contact.state === "bounced") {
    await endThread(ctx, sequence, "superseded", "The account moved on before the answer went, so it wasn't sent.", now, { coolDown: false });
    return record(ctx, approval, { ok: false, detail: "Not carried out. The business opted out or went to Sales meanwhile." });
  }
  const sendAt = nextWindow(now, zoneFor(org.address?.state, company.timezone), settings.limits.sendStartHour, settings.limits.sendEndHour);
  await ctx.db.patch(sequence._id, { state: "answering", approvalId: undefined, nextSendAt: sendAt, updatedAt: now });
  await ctx.db.patch(message._id, { state: "queued", sendAfter: sendAt, approvedAt: now });
  await ctx.db.patch(org._id, { nextAction: "Answer approved; it goes in the next sending window.", updatedAt: now });
  await recordEvent(ctx, { companyId: approval.companyId, type: "prospector.answer_approved", actor: decidedBy, subject: { table: "prospectorSequences", id: sequence._id } });
  return record(ctx, approval, { ok: true, detail: "Approved. It goes from your outreach inbox in the same thread, after every rule is checked again." });
}

/** A decision on handing a business to Sales. */
async function afterHandoffDecision(
  ctx: MutationCtx,
  approval: Doc<"approvals">,
  proposal: { organizationId: Doc<"prospectorOrganizations">["_id"]; sequenceId: Doc<"prospectorSequences">["_id"] },
  decision: "approved" | "changed" | "skipped",
  decidedBy: Actor,
) {
  const [org, sequence] = await Promise.all([ctx.db.get(proposal.organizationId), ctx.db.get(proposal.sequenceId)]);
  if (!org || !sequence || org.companyId !== approval.companyId || sequence.organizationId !== org._id) return record(ctx, approval, { ok: false, detail: "Not carried out. The account no longer exists." });
  if (org.owner !== "prospector") return record(ctx, approval, { ok: false, detail: "Not carried out. Sales already has it." });
  const now = Date.now();
  if (decision !== "approved") {
    const words = decision === "changed" ? `You're following up yourself${approval.note ? `: ${approval.note}` : "."}` : `You chose not to hand it to Sales${approval.note ? `: ${approval.note}` : "."}`;
    await endThread(ctx, sequence, "owner", words, now, { coolDown: false });
    return record(ctx, approval, { ok: true, detail: "Not handed over. Prospector writes nothing more here." });
  }
  const opportunityId = await handOff(ctx, { sequence, why: "Approved for Sales.", actor: decidedBy, now });
  return record(ctx, approval, opportunityId ? { ok: true, detail: "Handed to Sales with everything Prospector learned." } : { ok: false, detail: "Not carried out. Sales already has it." });
}
