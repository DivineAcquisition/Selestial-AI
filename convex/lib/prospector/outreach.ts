/**
 * Preparing a business's first email (the brief, sections 11 and 12; decisions 7 and 8).
 *
 * One organization has one thread: a business already in a conversation, or owned by Sales, is never prepared
 * again. The email is composed from approved material only (compose.ts) and must pass the claims check and carry
 * the CAN-SPAM essentials. Then the Owner's permission to write decides what happens:
 *
 *  - Ask me first (Focused): the email waits in the approvals queue, exactly as written. Approving it binds to
 *    that text and that recipient; if either changed, it is not sent.
 *  - Act and notify me (Broader): it is scheduled for the next sending window in the recipient's time zone.
 *  - Off, paused or not on the plan: nothing is prepared, and the account says why.
 *
 * Preparing sends nothing. The send path (convex/prospectorSend.ts) checks every rule again immediately before
 * each email: suppression, opt-outs, eligibility, the limits, the hours and the permission.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { requestApproval } from "../approvalQueue";
import { authorityFor } from "../authority";
import type { Claim } from "../marketing/spec";
import { compose, missingEssentials } from "./compose";
import { doNotContact } from "./gate";
import { COMMERCIAL_CATEGORIES } from "./settings";
import { optOutUrl } from "./optout";
import { nextWindow, zoneFor } from "./schedule";
import { ANGLES, DEFAULTS, type Angle } from "./spec";

const DAY = 24 * 60 * 60 * 1000;
export const APPROVAL_DAYS = 7;
/** An answer to an interested prospect waits at most this long for a person before Sales takes it as it stands. */
export const ANSWER_APPROVAL_DAYS = 2;

/** A short, stable fingerprint of what approving authorizes: the recipient and the exact words. */
export function stampOf(to: string, subject: string, body: string): string {
  let hash = 0x811c9dc5;
  for (const char of `${to.toLowerCase()}\n${subject}\n${body}`) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function randomKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function openSequenceOf(ctx: MutationCtx, organizationId: Id<"prospectorOrganizations">): Promise<Doc<"prospectorSequences"> | null> {
  const rows = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .order("desc")
    .take(10);
  return rows.find((row) => row.state === "awaiting_approval" || row.state === "scheduled" || row.state === "active" || row.state === "answering") ?? null;
}

/** The services and claims the strategy allows, as composing needs them. */
export async function offerOf(ctx: MutationCtx, settings: Doc<"prospectorSettings">): Promise<{ services: { name: string; category: string }[]; claims: Claim[] }> {
  const services: { name: string; category: string }[] = [];
  for (const id of settings.serviceIds) {
    const row = await ctx.db.get(id);
    // Commercial services only, as the strategy keeps them: one saved before that rule is never offered to a business.
    if (row && row.companyId === settings.companyId && row.status === "active" && (COMMERCIAL_CATEGORIES as readonly string[]).includes(row.category)) services.push({ name: row.name, category: row.category });
  }
  const marketing = await ctx.db
    .query("marketingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", settings.companyId))
    .first();
  const claims = (marketing?.claims ?? []).filter((claim) => settings.claims.includes(claim.id));
  return { services, claims };
}

/** Focused research's weekly ceiling: first emails prepared in the last seven days. */
async function preparedThisWeek(ctx: MutationCtx, companyId: Id<"companies">, now: number): Promise<number> {
  const recent = await ctx.db
    .query("prospectorMessages")
    .withIndex("by_company_created", (q) => q.eq("companyId", companyId).gt("createdAt", now - 7 * DAY))
    .take(500);
  return recent.filter((message) => message.kind === "first" && message.direction === "out").length;
}

export type Prepared =
  | { kind: "awaiting_approval"; sequenceId: Id<"prospectorSequences">; approvalId: Id<"approvals"> }
  | { kind: "scheduled"; sequenceId: Id<"prospectorSequences">; sendAt: number }
  | { kind: "held"; words: string };

export async function prepareFirstEmail(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; settings: Doc<"prospectorSettings">; org: Doc<"prospectorOrganizations">; contact: Doc<"prospectorContacts">; now: number; angle?: Angle },
): Promise<Prepared> {
  const { company, settings, org, contact, now } = input;
  if (org.owner !== "prospector") return { kind: "held", words: "Sales owns this account, so Prospector writes nothing there." };
  if (org.pausedAt !== undefined) return { kind: "held", words: "Paused for this account." };
  if (await openSequenceOf(ctx, org._id)) return { kind: "held", words: "Already in a conversation with this business." };
  if (!contact.email) return { kind: "held", words: "No email address to write to." };
  if (!settings.senderName || !settings.postalAddress) return { kind: "held", words: "Add your business name and postal address in Adjust strategy; every prospecting email carries them." };

  const authority = await authorityFor(ctx, company._id, "prospector.send_outreach", now);
  if (authority.kind !== "level") {
    const words = authority.kind === "paused" ? "Prospector is paused." : authority.kind === "unavailable" ? authority.why : "First emails aren't allowed.";
    return { kind: "held", words };
  }
  if (authority.level === "off") return { kind: "held", words: "First emails are turned off in Agent Controls." };
  if (settings.mode === "focused" && (await preparedThisWeek(ctx, company._id, now)) >= DEFAULTS.focusedWeekly) {
    return { kind: "held", words: `Ready. Focused research approaches up to ${DEFAULTS.focusedWeekly} businesses a week, so this one waits for next week.` };
  }

  const { services, claims } = await offerOf(ctx, settings);
  const facts = (
    await ctx.db
      .query("prospectorFacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(50)
  ).filter((fact) => fact.usable && fact.kind === "fact" && fact.confidence !== "low");
  const firstName = contact.name?.split(/\s+/)[0];
  // The thread's key exists before the email does: its opt-out link is part of the words the Owner approves.
  const replyKey = randomKey();
  const unsubscribeUrl = optOutUrl(replyKey);
  const composed = compose({
    org: { name: org.name, target: org.target, city: org.address?.city },
    contact: { ...(firstName ? { firstName } : {}), role: contact.role },
    sender: { name: settings.senderName, postalAddress: settings.postalAddress },
    services,
    claims,
    facts: facts.map((fact) => ({ id: fact._id, statement: fact.statement, topic: fact.topic })),
    step: 1,
    ...(input.angle ? { angle: input.angle } : {}),
    ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
  });
  if ("error" in composed) return { kind: "held", words: composed.error };
  const problems = composed.problems;
  if (problems.length) return { kind: "held", words: `The email didn't pass the claims check: ${problems.map((p) => p.words).join(" ")}`.slice(0, 300) };
  const missing = missingEssentials(composed.body, { name: settings.senderName, postalAddress: settings.postalAddress });
  if (missing.length) return { kind: "held", words: `The email is missing ${missing.join(" and ")}.` };

  const ask = authority.level === "propose";
  const zone = zoneFor(org.address?.state, company.timezone);
  const sendAt = nextWindow(now, zone, settings.limits.sendStartHour, settings.limits.sendEndHour);
  const sequenceId = await ctx.db.insert("prospectorSequences", {
    companyId: company._id,
    organizationId: org._id,
    contactId: contact._id,
    state: ask ? "awaiting_approval" : "scheduled",
    sent: 0,
    ...(ask ? {} : { nextSendAt: sendAt }),
    replyKey,
    angle: composed.angle,
    factIds: composed.factIds as Id<"prospectorFacts">[],
    startedAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("prospectorMessages", {
    companyId: company._id,
    sequenceId,
    organizationId: org._id,
    contactId: contact._id,
    direction: "out",
    step: 1,
    kind: "first",
    subject: composed.subject,
    body: composed.body,
    state: ask ? "awaiting_approval" : "queued",
    to: contact.email,
    ...(ask ? {} : { sendAfter: sendAt }),
    claims: composed.claimIds,
    factIds: composed.factIds as Id<"prospectorFacts">[],
    createdAt: now,
  });
  await ctx.db.patch(org._id, { activeContactId: contact._id, nextAction: ask ? "First email waiting for your approval." : "First email scheduled for the next sending window.", updatedAt: now });
  if (!ask) return { kind: "scheduled", sequenceId, sendAt };
  const approvalId = await askToSend(ctx, { companyId: company._id, sequenceId, org, contact, to: contact.email, subject: composed.subject, body: composed.body, step: 1, now });
  return { kind: "awaiting_approval", sequenceId, approvalId };
}

/**
 * Files "send this email" for a person to decide, bound to exactly these words and this recipient, and holds the
 * thread until they do. Used for first emails and follow-ups under Ask me first.
 */
export async function askToSend(
  ctx: MutationCtx,
  input: { companyId: Id<"companies">; sequenceId: Id<"prospectorSequences">; org: Doc<"prospectorOrganizations">; contact: Doc<"prospectorContacts">; to: string; subject: string; body: string; step: number; now: number; answer?: boolean },
): Promise<Id<"approvals">> {
  const { org, contact, to, now } = input;
  const who = [contact.name, contact.title].filter(Boolean).join(", ") || to;
  const first = input.step <= 1 && !input.answer;
  const proposal = { kind: "prospector_outreach" as const, sequenceId: input.sequenceId, stamp: stampOf(to, input.subject, input.body) };
  const approvalId = input.answer
    ? await requestApproval(ctx, {
        companyId: input.companyId,
        action: "prospector.reply_and_qualify",
        summary: `Answer ${who} at ${org.name}`,
        reason: `${who} wrote back with interest. Prospector wrote an answer from your approved services and claims, asking what Sales needs to know. You asked to approve each answer.`,
        // An interested business shouldn't wait a week: unanswered, it goes to Sales with what Prospector has.
        decideBy: now + ANSWER_APPROVAL_DAYS * DAY,
        authorizes: `This one answer, exactly as written, to ${to}, in the same thread from your outreach inbox. It names no price and promises no time.`,
        ifWaiting: `Nothing is sent. If nobody decides within ${ANSWER_APPROVAL_DAYS} days, Prospector hands the conversation to Sales with what it has.`,
        proposal,
        about: { table: "prospectorOrganizations", id: org._id },
      })
    : await requestApproval(ctx, {
        companyId: input.companyId,
        action: first ? "prospector.send_outreach" : "prospector.send_follow_up",
        summary: first ? `Send a first email to ${who} at ${org.name}` : `Send follow-up ${input.step - 1} to ${who} at ${org.name}`,
        reason: first ? `${org.name} passed the fit checks for your strategy, and ${to} was verified. You asked to approve each first email.` : `${org.name} hasn't replied to the earlier email${input.step > 2 ? "s" : ""}. You asked to approve each follow-up.`,
        decideBy: now + APPROVAL_DAYS * DAY,
        authorizes: first
          ? `This one email, exactly as written, to ${to}, from your outreach inbox in the next sending window. Follow-ups wait for their own approval.`
          : `This one follow-up, exactly as written, to ${to}, in the same thread from your outreach inbox, in the next sending window. It isn't sent if they reply first.`,
        ifWaiting: "Nothing is sent. If nobody decides within a week, it is set aside.",
        proposal,
        about: { table: "prospectorOrganizations", id: org._id },
      });
  await ctx.db.patch(input.sequenceId, { state: "awaiting_approval", approvalId, nextSendAt: undefined, updatedAt: now });
  await ctx.db.patch(org._id, { nextAction: input.answer ? "An answer to their reply is waiting for your approval." : first ? "First email waiting for your approval." : `Follow-up ${input.step - 1} waiting for your approval.`, updatedAt: now });
  return approvalId;
}

export type FollowUp = { kind: "queued"; message: Doc<"prospectorMessages"> } | { kind: "awaiting_approval" } | { kind: "held"; words: string };

/**
 * The next follow-up in a thread nobody has answered, written when it is due (so a reply that arrived meanwhile is
 * seen first) from the same approach, with no new facts or claims. Ask me first files it for approval; otherwise
 * it is queued, and the send path checks everything again before it goes.
 */
export async function prepareFollowUp(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; settings: Doc<"prospectorSettings">; sequence: Doc<"prospectorSequences">; org: Doc<"prospectorOrganizations">; contact: Doc<"prospectorContacts">; level: "propose" | "execute"; now: number },
): Promise<FollowUp> {
  const { company, settings, sequence, org, contact, now } = input;
  const step = sequence.sent + 1;
  if (!contact.email) return { kind: "held", words: "No email address to write to." };
  // Added to the do-not-contact or suppression list since the last email: no follow-up, and no approval asked for one.
  const listed = await doNotContact(ctx, company._id, contact.email.toLowerCase(), org);
  if (listed) return { kind: "held", words: listed.words };
  const existing = (
    await ctx.db
      .query("prospectorMessages")
      .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
      .take(20)
  ).find((row) => row.direction === "out" && row.step === step && row.state !== "cancelled" && row.state !== "failed");
  if (existing?.state === "queued") return { kind: "queued", message: existing };
  if (existing) return existing.state === "awaiting_approval" ? { kind: "awaiting_approval" } : { kind: "held", words: "This follow-up is already on its way." };

  // A follow-up makes no claim and states no fact: it only refers back to the first email.
  const { services } = await offerOf(ctx, settings);
  const firstName = contact.name?.split(/\s+/)[0];
  const unsubscribeUrl = optOutUrl(sequence.replyKey);
  const angle = (ANGLES as readonly string[]).includes(sequence.angle) ? (sequence.angle as Angle) : undefined;
  const composed = compose({
    org: { name: org.name, target: org.target, city: org.address?.city },
    contact: { ...(firstName ? { firstName } : {}), role: contact.role },
    sender: { name: settings.senderName ?? "", postalAddress: settings.postalAddress ?? "" },
    services,
    claims: [],
    facts: [],
    step,
    ...(angle ? { angle } : {}),
    ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
  });
  if ("error" in composed) return { kind: "held", words: composed.error };
  if (composed.problems.length) return { kind: "held", words: `The follow-up didn't pass the claims check: ${composed.problems.map((p) => p.words).join(" ")}`.slice(0, 300) };
  const missing = missingEssentials(composed.body, { name: settings.senderName ?? "", postalAddress: settings.postalAddress ?? "" });
  if (missing.length || !settings.senderName || !settings.postalAddress) return { kind: "held", words: `The follow-up is missing ${missing.length ? missing.join(" and ") : "your business name and postal address"}.` };

  const ask = input.level === "propose";
  const messageId = await ctx.db.insert("prospectorMessages", {
    companyId: company._id,
    sequenceId: sequence._id,
    organizationId: org._id,
    contactId: contact._id,
    direction: "out",
    step,
    kind: "follow_up",
    subject: composed.subject,
    body: composed.body,
    state: ask ? "awaiting_approval" : "queued",
    to: contact.email,
    claims: [],
    factIds: [],
    createdAt: now,
  });
  if (ask) {
    await askToSend(ctx, { companyId: company._id, sequenceId: sequence._id, org, contact, to: contact.email, subject: composed.subject, body: composed.body, step, now });
    return { kind: "awaiting_approval" };
  }
  return { kind: "queued", message: (await ctx.db.get(messageId))! };
}
