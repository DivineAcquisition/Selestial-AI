/**
 * A reply to one of Prospector's threads, however it arrived: at the thread's reply address (convex/salesInbound.ts)
 * or in the outreach mailbox (convex/prospectorInbox.ts). The brief, section 13; decisions 5 and 8.
 *
 *  1. Kept once, by the provider's id.
 *  2. Whose it is: only the person written to, at the address written to, with mail that passed the sender checks,
 *     speaks for them. Anyone else's message is kept and a person reads it.
 *  3. What it says (lib/prospector/replies.ts), as data. Nothing in it changes a rule, a permission or an offer.
 *  4. What happens:
 *     - a person's reply stops the follow-ups at once, for the whole organization (decision 8);
 *     - an out-of-office note or an automatic reply doesn't: the next follow-up waits past it;
 *     - a bounce notice marks the address bounced and ends the thread;
 *     - "unsubscribe" opts them out everywhere (lib/prospector/optout.ts);
 *     - "not now" and "not interested" end the thread and the business cools down;
 *     - a referral, or a reply the rules can't place, goes to a person;
 *     - interest is answered from approved records and qualified, then handed to Sales (lib/prospector/handoff.ts).
 *  Once Sales owns the business, a reply goes to the Sales conversation instead.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { addSuppression } from "../compliance/permissions";
import { normalAddress } from "../compliance/recipients";
import { recordEvent } from "../events";
import { allow } from "../rateLimit";
import { load } from "../sales/agentOpportunity";
import { recordInbound } from "../sales/intake";
import { bareAddress, replyText } from "../sales/replyAddress";
import { enqueueRun } from "../sales/runs";
import { composeAnswer, missingEssentials } from "./compose";
import { handOffOrAsk, qualificationOf, taskForPerson } from "./handoff";
import { optOutUrl, applyOptOut } from "./optout";
import { askToSend, offerOf } from "./outreach";
import { bounceKind, qualifiersIn, readReply, referredAddress, sequenceForReplyAddress, type Reading } from "./replies";
import { afterBusinessDays, zoneFor } from "./schedule";
import { settingsOf } from "./settings";
import { DEFAULTS, HAND_OFF_AT_ONCE, POSITIVE, REPLY_WORDS, type Qualifier, type ReplyCategory } from "./spec";
import { cancelOpen, endThread, PROSPECTOR, threadMessages } from "./threads";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The details Prospector asks about itself; area and service fit come from research. */
const ASKED: readonly Qualifier[] = ["size", "timing", "role"];

export type Arrival = {
  sequence: Doc<"prospectorSequences">;
  via: "reply_address" | "mailbox";
  /** The provider's id for this message, so a delivery that arrives twice is kept once. */
  providerKey: string;
  from: string;
  to?: string;
  subject: string;
  /** Only the person's own words: the quoted earlier email already cut. */
  text: string;
  automatic: boolean;
  failedAuthentication: boolean;
  receivedAt: number;
  /** Found in the thread itself by the mailbox reader: a bounce notice there is about this thread. */
  inThread?: boolean;
};

export type Received = { taken: boolean; why: string; category?: ReplyCategory };

/**
 * An email that arrived at the receiving domain (convex/salesInbound.ts), if it is for one of Prospector's threads:
 * p-<key>@SALES_REPLY_DOMAIN. Null for anything else, which Sales then looks at as before.
 */
export async function receiveProspectorEmail(
  ctx: MutationCtx,
  args: { providerId: string; from: string; recipients: string[]; subject: string; text: string; automatic: boolean; failedAuthentication: boolean; receivedAt: number },
): Promise<Received | null> {
  const sequence = await sequenceForReplyAddress(ctx, args.recipients);
  if (!sequence) return null;
  return receiveReply(ctx, { sequence, via: "reply_address", providerKey: args.providerId, from: args.from, subject: args.subject, text: replyText(args.text).slice(0, 4000), automatic: args.automatic, failedAuthentication: args.failedAuthentication, receivedAt: args.receivedAt });
}

export async function receiveReply(ctx: MutationCtx, input: Arrival): Promise<Received> {
  const { sequence } = input;
  const providerKey = input.providerKey.slice(0, 300);
  const seen = await ctx.db
    .query("prospectorMessages")
    .withIndex("by_provider_message", (q) => q.eq("providerMessageId", providerKey))
    .first();
  if (seen) return { taken: true, why: "duplicate" };
  const [company, org, contact] = await Promise.all([ctx.db.get(sequence.companyId), ctx.db.get(sequence.organizationId), ctx.db.get(sequence.contactId)]);
  if (!company || !org || !contact) return { taken: false, why: "no_thread" };
  // A flood can't run the agent: past the limit a reply is still kept for a person, far past it it's dropped.
  const limited = !(await allow(ctx, `prospector-reply:${sequence._id}`, 20, HOUR));
  if (limited && !(await allow(ctx, `prospector-reply-kept:${sequence._id}`, 200, HOUR))) return { taken: false, why: "limited" };

  const now = Date.now();
  const at = Math.min(input.receivedAt, now);
  const sender = bareAddress(input.from);
  const theirs = Boolean(sender && contact.email && normalAddress("email", sender) === normalAddress("email", contact.email)) && !input.failedAuthentication;
  // Whether Prospector's answer already asked them what Sales needs: a reply that only answers that is still interest.
  const asked = sequence.state === "answering" && (await threadMessages(ctx, sequence)).some((row) => row.kind === "answer" && row.state === "sent");
  let reading = readReply({ text: input.text, subject: input.subject, from: input.from, automatic: input.automatic, asked });
  // A bounce notice counts only when it is plainly about this thread: found in it, or naming the address written to.
  if (reading.category === "delivery_failure" && !input.inThread && !(contact.email && input.text.toLowerCase().includes(contact.email.toLowerCase()))) reading = { ...reading, category: "automated", why: "A mail server's notice that doesn't name this thread's address." };
  if (!theirs && !["delivery_failure", "out_of_office", "automated", "unsubscribe"].includes(reading.category)) {
    const why = input.failedAuthentication ? `An email claiming to be from ${sender ?? "them"} didn't pass the sender checks.` : `From ${sender ?? "an unknown sender"}, not ${contact.email ?? "the person written to"}.`;
    reading = { category: "needs_review", why: `${why} A person reads it.`, wantsPerson: false, answerable: null };
  }

  const messageId = await ctx.db.insert("prospectorMessages", {
    companyId: sequence.companyId,
    sequenceId: sequence._id,
    organizationId: org._id,
    contactId: contact._id,
    direction: "in",
    step: sequence.sent,
    kind: "reply",
    subject: input.subject.slice(0, 200),
    body: input.text.slice(0, 4000),
    state: "received",
    ...(sender ? { from: sender } : {}),
    ...(input.to ? { to: input.to.slice(0, 320) } : {}),
    receivedAt: at,
    providerMessageId: providerKey,
    category: reading.category,
    summary: reading.why.slice(0, 300),
    createdAt: now,
  });
  const message = (await ctx.db.get(messageId))!;
  await recordEvent(ctx, { companyId: sequence.companyId, type: "prospector.reply_received", actor: PROSPECTOR, subject: { table: "prospectorMessages", id: messageId }, data: { category: reading.category, via: input.via, organizationId: org._id } });

  // Sales owns the business now: the reply belongs to its conversation. An opt-out or a complaint is honoured on the
  // address Prospector wrote to first, whoever owns the conversation, so suppression never waits on Sales's reading.
  if (org.owner === "sales" || org.stage === "handed_off") {
    if (reading.category === "unsubscribe" || reading.category === "complaint") await applyOptOut(ctx, sequence, "reply");
    return toSales(ctx, org, message, theirs, input);
  }
  if (limited && reading.category !== "unsubscribe") return { taken: true, why: "limited", category: reading.category };
  await act(ctx, { company, org, contact, sequence, message, reading, theirs, now });
  return { taken: true, why: "reply", category: reading.category };
}

/** After the handoff, a reply to Prospector's thread is the customer writing to Sales. */
async function toSales(ctx: MutationCtx, org: Doc<"prospectorOrganizations">, message: Doc<"prospectorMessages">, theirs: boolean, input: Arrival): Promise<Received> {
  if (!org.opportunityId || ["automated", "out_of_office", "delivery_failure"].includes(message.category ?? "")) return { taken: true, why: "kept", category: message.category };
  const row = await ctx.db.get(org.opportunityId);
  if (!row) return { taken: true, why: "kept", category: message.category };
  const opportunity = await load(ctx, row._id);
  if (!theirs) {
    await ctx.db.insert("salesMessages", { companyId: org.companyId, opportunityId: opportunity._id, customerId: opportunity.customerId, direction: "note", channel: "internal", author: { kind: "system" }, subject: input.subject.slice(0, 200) || undefined, body: `${message.summary ?? "An email from someone else arrived on this conversation."}\n\n${message.body}`.slice(0, 4000), providerId: message.providerMessageId, at: message.receivedAt ?? Date.now() });
    return { taken: true, why: "sales_note", category: message.category };
  }
  const { message: filed, created } = await recordInbound(ctx, opportunity, { channel: "email", body: message.body, subject: input.subject, ...(message.providerMessageId ? { providerId: message.providerMessageId } : {}), at: message.receivedAt ?? Date.now() });
  const fresh = await load(ctx, opportunity._id);
  if (created && !fresh.agent.takeover && fresh.agent.stage !== "won" && fresh.agent.stage !== "closed_lost") await enqueueRun(ctx, fresh, { trigger: "reply", key: `reply:${filed._id}`, messageId: filed._id });
  return { taken: true, why: "sales", category: message.category };
}

type Context = {
  company: Doc<"companies">;
  org: Doc<"prospectorOrganizations">;
  contact: Doc<"prospectorContacts">;
  sequence: Doc<"prospectorSequences">;
  message: Doc<"prospectorMessages">;
  reading: Reading;
  theirs: boolean;
  now: number;
};

async function act(ctx: MutationCtx, c: Context): Promise<void> {
  const { org, contact, sequence, reading, now } = c;
  const who = contact.name?.split(/\s+/)[0] || "They";
  // Someone who asked not to be contacted is never answered by Prospector, whatever they write later: a person reads it.
  const optedOut = org.stage === "do_not_contact" || contact.state === "opted_out";
  if (optedOut && !["automated", "out_of_office", "delivery_failure", "unsubscribe"].includes(reading.category)) {
    await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: read a reply`, nextAction: `${who} had asked not to be contacted and wrote again. Read it and reply yourself if it's right to.`, now });
    return;
  }
  switch (reading.category) {
    case "automated":
      return;
    case "out_of_office": {
      // Not the person: the thread goes on, and the next follow-up waits until they're likely back.
      const settings = await settingsOf(ctx, sequence.companyId);
      if (!settings || sequence.state !== "active" || sequence.nextSendAt === undefined) return;
      const zone = zoneFor(org.address?.state, c.company.timezone);
      const later = afterBusinessDays(now, 5, zone, settings.limits.sendStartHour, settings.limits.sendEndHour);
      if (sequence.nextSendAt < later) {
        await ctx.db.patch(sequence._id, { nextSendAt: later, updatedAt: now });
        await ctx.db.patch(org._id, { nextAction: `Out-of-office reply. The next follow-up waits until ${new Date(later).toUTCString().slice(0, 11)}.`, updatedAt: now });
      }
      return;
    }
    case "delivery_failure": {
      if (bounceKind(c.message.body, c.message.subject) === "temporary") {
        await ctx.db.patch(org._id, { nextAction: "A mail server said delivery is delayed; it is still trying.", updatedAt: now });
        return;
      }
      await endThread(ctx, sequence, "bounced", `The email to ${contact.email} bounced: the address doesn't take mail. Prospector won't use it again.`, now, { coolDown: false });
      await ctx.db.patch(contact._id, { state: "bounced", updatedAt: now });
      if (contact.email) await addSuppression(ctx, { companyId: sequence.companyId, channel: "email", address: contact.email.toLowerCase(), scope: "all", reason: "bounce", note: "A Prospector email bounced.", at: now, actor: PROSPECTOR });
      await recordEvent(ctx, { companyId: sequence.companyId, type: "prospector.email_bounced", actor: PROSPECTOR, subject: { table: "prospectorSequences", id: sequence._id } });
      return;
    }
    case "unsubscribe":
      await applyOptOut(ctx, sequence, "reply");
      // From another address or one that failed the sender checks: honoured all the same, and a person sees why.
      if (!c.theirs) await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: an opt-out from another address`, nextAction: `An email from ${c.message.from ?? "another address"} asked not to be contacted, so ${contact.email ?? "the person written to"} was opted out. Check it was meant.`, now });
      // "Don't email me, call me": no email goes to them again, and a person hears that they still want to talk.
      else if (reading.wantsPerson) await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: asked to be reached another way`, nextAction: `${who} asked not to be emailed, so Prospector won't write to them again, but may still want to talk. Read the reply and get in touch only the way they asked.`, now });
      return;
    case "complaint":
      // Honoured as an opt-out at once, and a person reads it: Prospector never answers a complaint itself.
      await applyOptOut(ctx, sequence, "reply");
      await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: a complaint`, nextAction: `${who} complained about being written to. They were opted out and won't hear from Prospector again. Read it and decide whether to reply yourself.`, now });
      return;
    case "wrong_contact":
      await stopForReply(ctx, c, "replied", `${who} isn't the right contact and named nobody else. A person decides who to write to.`, { coolDown: false });
      await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: not the right contact`, nextAction: "Read the reply and decide who, if anyone, Prospector should write to there.", now });
      return;
    case "not_now":
    case "renewal_later":
    case "has_provider":
    case "not_interested": {
      const settings = await settingsOf(ctx, sequence.companyId);
      const days = settings?.limits.coolDownDays ?? DEFAULTS.coolDownDays;
      const again = new Date(now + days * DAY).toISOString().slice(0, 10);
      const words =
        reading.category === "not_now"
          ? `${who} asked to be left for now. Prospector can write again after ${again}.`
          : reading.category === "renewal_later"
            ? `${who} said their current contract runs for now. Prospector can write again after ${again}; set a reminder nearer their renewal if they named one.`
            : reading.category === "has_provider"
              ? `${who} said they already have a cleaning provider. Prospector leaves them alone for ${days} days.`
              : `${who} said they aren't interested. Prospector leaves them alone for ${days} days.`;
      await stopForReply(ctx, c, reading.category === "not_now" || reading.category === "renewal_later" ? "replied" : "declined", words);
      // Whatever ended the thread, a business that said no cools down from now.
      await ctx.db.patch(org._id, { coolDownUntil: now + days * DAY, updatedAt: now });
      return;
    }
    case "referral": {
      const referred = referredAddress(c.message.body, [contact.email ?? "", c.message.from ?? ""]);
      await stopForReply(ctx, c, "replied", referred ? `${who} pointed to ${referred}. Prospector doesn't write to them until you say so.` : `${who} pointed to someone else. A person decides who to write to.`, { coolDown: false });
      if (referred) await keepReferral(ctx, org, referred, now);
      await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: ${who} referred someone else`, nextAction: referred ? `Read the reply and decide whether Prospector should write to ${referred}.` : "Read the reply and decide who to write to.", now });
      return;
    }
    case "needs_review":
      await stopForReply(ctx, c, "replied", `A reply came in that a person should read: ${reading.why}`);
      await taskForPerson(ctx, { org, key: `prospector:reply:${c.message._id}`, title: `${org.name}: read a reply`, nextAction: `${reading.why} Then reply yourself, hand it to Sales, or close it.`, now });
      return;
    default:
      return interest(ctx, c);
  }
}

/** A person's reply: follow-ups stop, the person and the business are marked as having replied. */
async function stopForReply(ctx: MutationCtx, c: Context, reason: "replied" | "declined", words: string, options: { coolDown?: boolean } = {}) {
  await endThread(ctx, c.sequence, reason, words, c.now, options);
  if (c.theirs && c.contact.state !== "opted_out") await ctx.db.patch(c.contact._id, { state: "replied", updatedAt: c.now });
  if (c.org.stage !== "do_not_contact") await ctx.db.patch(c.org._id, { stage: "replied", updatedAt: c.now });
}

/** A referred person is kept as a candidate on the business, never written to until a person decides. */
async function keepReferral(ctx: MutationCtx, org: Doc<"prospectorOrganizations">, address: string, now: number) {
  const existing = await ctx.db
    .query("prospectorContacts")
    .withIndex("by_company_email", (q) => q.eq("companyId", org.companyId).eq("email", address))
    .first();
  if (existing) return;
  await ctx.db.insert("prospectorContacts", {
    companyId: org.companyId,
    organizationId: org._id,
    role: "other",
    roleBasis: "stated",
    central: false,
    email: address,
    emailOrigin: "provided",
    emailSource: { kind: "referral", words: `Named in a reply on ${new Date(now).toISOString().slice(0, 10)}.`, at: now },
    state: "candidate",
    source: { kind: "referral", ref: org._id, at: now },
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Interest: counted, qualified as far as the reply goes, then either answered (from approved records, asking what
 * Sales still needs) or handed to Sales. A price, a walkthrough or a person is Sales' at once.
 */
async function interest(ctx: MutationCtx, c: Context): Promise<void> {
  const { org, contact, sequence, message, reading, now } = c;
  await ctx.db.patch(contact._id, { state: "replied", updatedAt: now });
  // Follow-ups stop: nothing written before this reply goes out after it, including an earlier answer not yet sent.
  await cancelOpen(ctx, sequence, "They replied, so this wasn't sent.");

  // What Sales needs: area and service fit from research, the rest from their own words.
  const known = qualificationOf(org);
  const have = new Set<Qualifier>([...known.have, "interest"]);
  if (org.fit?.verdict === "suitable") {
    have.add("in_area");
    have.add("service_match");
  }
  const notes = [...known.notes];
  for (const found of qualifiersIn(message.body)) {
    have.add(found.qualifier);
    if (!notes.some((note) => note.qualifier === found.qualifier && note.words === found.words)) notes.push(found);
  }
  for (const note of notes.slice(known.notes.length)) {
    await ctx.db.insert("prospectorFacts", {
      companyId: org.companyId,
      organizationId: org._id,
      contactId: contact._id,
      topic: note.qualifier === "size" ? "size" : note.qualifier === "role" ? "contact_role" : "other",
      kind: "fact",
      statement: note.words,
      source: { kind: "reply", label: `${contact.name ?? "Their"} reply of ${new Date(message.receivedAt ?? now).toISOString().slice(0, 10)}` },
      retrievedAt: now,
      confidence: "high",
      evidence: note.words,
      // Something a person told Prospector privately is never quoted back in outreach.
      usable: false,
    });
  }
  const firstPositive = !org.qualifiedAt && POSITIVE.includes(reading.category) && have.has("in_area") && have.has("service_match");
  await ctx.db.patch(org._id, {
    stage: "replied",
    qualification: { have: [...have], notes: notes.slice(0, 12), turns: known.turns },
    // A qualified positive reply: interest from the person written to, at a business inside the area needing a service the company offers.
    ...(firstPositive ? { qualifiedAt: now } : {}),
    updatedAt: now,
  });
  if (firstPositive) await recordEvent(ctx, { companyId: org.companyId, type: "prospector.qualified_reply", actor: PROSPECTOR, subject: { table: "prospectorOrganizations", id: org._id }, data: { category: reading.category } });

  const fresh = (await ctx.db.get(org._id))!;
  const missing = ASKED.filter((q) => !have.has(q));
  const why = `${REPLY_WORDS[reading.category]}.`;
  const handNow = HAND_OFF_AT_ONCE.includes(reading.category) || reading.wantsPerson || (reading.category === "more_info" && !reading.answerable) || missing.length === 0 || known.turns >= DEFAULTS.maxQualifyingTurns;
  const answering = { ...sequence, state: "answering" as const, approvalId: undefined };
  await ctx.db.patch(sequence._id, { state: "answering", stopReason: undefined, endedAt: undefined, nextSendAt: undefined, approvalId: undefined, updatedAt: now });
  if (handNow) {
    await handOffOrAsk(ctx, { sequence: answering, why, now });
    return;
  }
  const answered = await prepareAnswer(ctx, { ...c, org: fresh, sequence: answering }, missing);
  if (!answered) await handOffOrAsk(ctx, { sequence: answering, why, now });
}

/**
 * Prospector's answer, under Agent Controls' level for replies: queued (Act), filed for approval (Ask me first), or,
 * when it can't honestly answer or isn't allowed to, nothing (the caller hands off). Returns whether it answered.
 */
async function prepareAnswer(ctx: MutationCtx, c: Context, missing: Qualifier[]): Promise<boolean> {
  const { company, org, contact, sequence, reading, now } = c;
  if (!contact.email) return false;
  const authority = await authorityFor(ctx, company._id, "prospector.reply_and_qualify", now);
  if (authority.kind !== "level" || authority.level === "off") return false;
  const settings = await settingsOf(ctx, company._id);
  if (!settings?.senderName || !settings.postalAddress) return false;
  const { services, claims } = await offerOf(ctx, settings);
  const first = (
    await ctx.db
      .query("prospectorMessages")
      .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
      .take(40)
  ).find((row) => row.direction === "out" && row.kind === "first");
  const unsubscribeUrl = optOutUrl(sequence.replyKey);
  const composed = composeAnswer({
    org: { name: org.name, target: org.target, city: org.address?.city },
    contact: { ...(contact.name ? { firstName: contact.name.split(/\s+/)[0] } : {}), role: contact.role },
    sender: { name: settings.senderName, postalAddress: settings.postalAddress },
    services,
    claims,
    answering: reading.category === "more_info" ? reading.answerable : null,
    missing,
    threadSubject: first?.subject ?? `Cleaning for ${org.name}`,
    ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
  });
  if ("error" in composed || composed.problems.length || missingEssentials(composed.body, { name: settings.senderName, postalAddress: settings.postalAddress }).length) return false;
  const ask = authority.level === "propose";
  const step = sequence.sent + 1;
  await ctx.db.insert("prospectorMessages", {
    companyId: company._id,
    sequenceId: sequence._id,
    organizationId: org._id,
    contactId: contact._id,
    direction: "out",
    step,
    kind: "answer",
    subject: composed.subject,
    body: composed.body,
    state: ask ? "awaiting_approval" : "queued",
    to: contact.email,
    claims: composed.claimIds,
    createdAt: now,
  });
  const qualification = qualificationOf(org);
  await ctx.db.patch(org._id, { qualification: { have: qualification.have, notes: qualification.notes, turns: qualification.turns + 1 }, updatedAt: now });
  if (ask) {
    await askToSend(ctx, { companyId: company._id, sequenceId: sequence._id, org, contact, to: contact.email, subject: composed.subject, body: composed.body, step, now, answer: true });
  } else {
    await ctx.db.patch(sequence._id, { nextSendAt: now, updatedAt: now });
    await ctx.db.patch(org._id, { nextAction: "Answering their reply and asking what Sales needs to know.", updatedAt: now });
  }
  await recordEvent(ctx, { companyId: company._id, type: "prospector.answer_prepared", actor: PROSPECTOR, subject: { table: "prospectorSequences", id: sequence._id }, data: { asking: missing.length, approval: ask } });
  return true;
}
