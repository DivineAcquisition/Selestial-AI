/**
 * Handing interested businesses to Sales (decision 5; the brief, section 14).
 *
 * Prospector hands off once it knows the interest, the location and the service fit, the person's part in the
 * decision, the timing and a rough size and frequency. A prospect who asks for a price, a walkthrough or a person
 * goes at once with the open questions listed, and Prospector never asks more than `DEFAULTS.maxQualifyingTurns`
 * times before handing off with what it has.
 *
 * The handoff:
 *  - files one Sales inquiry (lib/sales/intake.ts `fileInquiry`), source "prospector", named by the thread so it
 *    is filed once; the person's own reply is the inquiry, and what they said about size, timing and their role
 *    are facts in their own words;
 *  - records that they wrote to the company by email, so Sales may answer by email;
 *  - leaves Sales a note with everything Prospector knew: the research with sources and dates, every email both
 *    ways, what is known and what is still open;
 *  - makes Sales the owner of the whole organization. Prospector writes to no one there again, and later replies
 *    to its thread go to the Sales conversation.
 *
 * Agent Controls decides: "Act" hands off; "Ask me first" files the handoff for approval; "Off" leaves a task for
 * a person. Whatever the level, the interest is never dropped silently.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { requestApproval } from "../approvalQueue";
import { authorityFor } from "../authority";
import { recordEvent, type Actor } from "../events";
import type { Fact } from "../sales/agentSchema";
import { fileInquiry } from "../sales/intake";
import { enqueueRun } from "../sales/runs";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import { claimedBy } from "../workflows/custom/claims";
import { settingsOf } from "./settings";
import { onDay, QUALIFIERS, QUALIFIER_WORDS, REPLY_WORDS, type Qualifier } from "./spec";
import { endThread, PROSPECTOR, threadMessages } from "./threads";

const DAY = 24 * 60 * 60 * 1000;

const date = (at: number) => new Date(at).toISOString().slice(0, 10);

/** What is known and still open for Sales, from the organization's qualification. */
export function qualificationOf(org: Pick<Doc<"prospectorOrganizations">, "qualification">): { have: Qualifier[]; open: Qualifier[]; notes: { qualifier: Qualifier; words: string }[]; turns: number } {
  const have = [...new Set(org.qualification?.have ?? [])];
  return { have, open: QUALIFIERS.filter((q) => !have.includes(q)), notes: org.qualification?.notes ?? [], turns: org.qualification?.turns ?? 0 };
}

export type HandoffResult = { kind: "handed_off"; opportunityId: Id<"salesOpportunities"> } | { kind: "awaiting_approval" } | { kind: "task"; words: string };

/** Hands off, or asks first, as Agent Controls says for `prospector.hand_off`. */
export async function handOffOrAsk(ctx: MutationCtx, input: { sequence: Doc<"prospectorSequences">; why: string; now: number }): Promise<HandoffResult> {
  const { sequence, now } = input;
  const org = await ctx.db.get(sequence.organizationId);
  const contact = await ctx.db.get(sequence.contactId);
  if (!org || !contact) return { kind: "task", words: "The account is gone." };
  // The company's own workflow decides when an interested business goes to Sales.
  const company = await ctx.db.get(sequence.companyId);
  const owned = company ? await claimedBy(ctx, company, org._id, "prospect.hand_off") : null;
  if (owned) {
    const words = `Your workflow “${owned.workflow}” has it from here.`;
    await ctx.db.patch(org._id, { nextAction: words.slice(0, 200), updatedAt: now });
    return { kind: "task", words };
  }
  const authority = await authorityFor(ctx, sequence.companyId, "prospector.hand_off", now);
  if (authority.kind === "level" && (authority.level === "execute" || authority.level === "execute_and_report")) {
    const opportunityId = await handOff(ctx, { sequence, why: input.why, actor: PROSPECTOR, now });
    return opportunityId ? { kind: "handed_off", opportunityId } : { kind: "task", words: "Sales already has it." };
  }
  const who = contact.name || contact.email || "They";
  if (authority.kind === "level" && authority.level === "propose") {
    const pending = sequence.approvalId ? await ctx.db.get(sequence.approvalId) : null;
    if (!pending || pending.status !== "pending") {
      const approvalId = await requestApproval(ctx, {
        companyId: sequence.companyId,
        action: "prospector.hand_off",
        summary: `Hand ${org.name} to Sales`,
        reason: `${who} wrote back: ${input.why} Prospector has what Sales needs to take it from here.`,
        decideBy: now + 2 * DAY,
        authorizes: `Sales takes over ${org.name} with everything Prospector learned, and answers ${who}. Prospector writes nothing more there.`,
        ifWaiting: "Nothing is sent. The conversation waits for you; a task reminds you.",
        proposal: { kind: "prospector_handoff", organizationId: org._id, sequenceId: sequence._id },
        about: { table: "prospectorOrganizations", id: org._id },
      });
      await ctx.db.patch(sequence._id, { approvalId, updatedAt: now });
    }
    await ctx.db.patch(org._id, { nextAction: "Ready for Sales: waiting for your approval to hand it over.", updatedAt: now });
    return { kind: "awaiting_approval" };
  }
  // Off, paused or unavailable: a person decides, and the interest stays in front of them.
  const words = authority.kind === "level" ? "Handing to Sales is off in Agent Controls, so a person decides what happens next." : "Prospector is paused, so a person decides what happens next.";
  await taskForPerson(ctx, { org, key: `prospector:handoff:${sequence._id}`, title: `${org.name} is interested: decide who follows up`, nextAction: `${who} wrote back with interest. Hand it to Sales or reply yourself. ${words}`, now });
  await ctx.db.patch(org._id, { nextAction: words.slice(0, 200), updatedAt: now });
  return { kind: "task", words };
}

/** A task for a person about one account, opened once per key. */
export async function taskForPerson(ctx: MutationCtx, input: { org: Doc<"prospectorOrganizations">; key: string; title: string; nextAction: string; now: number }): Promise<Id<"tasks">> {
  const live = await liveTaskByKey(ctx, input.org.companyId, input.key);
  if (live) return live._id;
  const taskId = await openTask(ctx, {
    companyId: input.org.companyId,
    agent: "prospector",
    title: input.title.slice(0, 200),
    nextAction: input.nextAction.slice(0, 500),
    dueAt: input.now + DAY,
    completionCondition: "Someone has read the reply and decided what happens next.",
    about: { table: "prospectorOrganizations", id: input.org._id },
    key: input.key,
    actor: PROSPECTOR,
  });
  // Said once, on the account's own record; the managers are told (convex/lib/notify/fromEvents.ts).
  await recordEvent(ctx, { companyId: input.org.companyId, type: "prospector.needs_person", actor: PROSPECTOR, subject: { table: "prospectorOrganizations", id: input.org._id }, data: { taskId } });
  return taskId;
}

/** Hands the organization to Sales. Null when it is already Sales' (asked twice, it does nothing new). */
export async function handOff(ctx: MutationCtx, input: { sequence: Doc<"prospectorSequences">; why: string; actor: Actor; now: number }): Promise<Id<"salesOpportunities"> | null> {
  const { sequence, now } = input;
  const [company, org, contact, settings] = await Promise.all([ctx.db.get(sequence.companyId), ctx.db.get(sequence.organizationId), ctx.db.get(sequence.contactId), settingsOf(ctx, sequence.companyId)]);
  if (!company || !org || !contact || org.owner !== "prospector") return null;
  const messages = (await threadMessages(ctx, sequence)).sort((a, b) => a.createdAt - b.createdAt);
  const replies = messages.filter((row) => row.direction === "in" && row.state === "received");
  const latest = [...replies].reverse().find((row) => row.category && ["interested", "more_info", "pricing", "walkthrough"].includes(row.category)) ?? replies.at(-1);
  const { have, open, notes } = qualificationOf(org);
  const consentWhy = latest?.category ? REPLY_WORDS[latest.category].toLowerCase() : "interested";

  const facts: Fact[] = [
    { key: "prospector_business", value: org.name.slice(0, 200), source: { kind: "record", ref: org._id }, status: "unverified", at: org.createdAt },
    ...(org.address?.line1 ? [{ key: "prospector_address", value: [org.address.line1, org.address.city, org.address.state, org.address.postalCode].filter(Boolean).join(", ").slice(0, 200), source: { kind: "record" as const, ref: org._id }, status: "unverified" as const, at: org.updatedAt }] : []),
    ...(contact.title ? [{ key: "prospector_contact_title", value: contact.title.slice(0, 200), source: { kind: "record" as const, ref: contact._id }, status: "unverified" as const, at: contact.updatedAt }] : []),
    ...notes.map((note) => ({ key: `prospector_${note.qualifier}`, value: note.words.slice(0, 200), source: { kind: "customer" as const, ...(latest ? { ref: latest._id } : {}), excerpt: note.words.slice(0, 200) }, status: "stated" as const, at: latest?.receivedAt ?? now })),
  ];
  const timing = notes.find((note) => note.qualifier === "timing")?.words;

  const { opportunity, created } = await fileInquiry(ctx, company, {
    contact: { name: contact.name?.trim() || org.name, ...(contact.email ? { email: contact.email } : {}) },
    kind: "commercial",
    source: { kind: "prospector", externalId: org._id },
    inquiry: latest?.body || `Interested in cleaning for ${org.name}.`,
    receivedAt: latest?.receivedAt ?? now,
    channel: "email",
    facts,
    ...(timing ? { timing } : {}),
    // They wrote to the company by email about cleaning: Sales may answer them by email.
    consent: contact.email ? [{ channel: "email", source: "email_reply", evidence: `Replied by email to ${settings?.senderName ?? company.name}'s message (${consentWhy}).` }] : [],
    dedupeKey: `prospector:${sequence._id}`,
    ...(latest?.providerMessageId ? { providerId: latest.providerMessageId } : {}),
    actor: input.actor,
  });

  if (created) {
    // Everything Prospector knew, for the person and the agent who take it from here.
    const research = (
      await ctx.db
        .query("prospectorFacts")
        .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
        .take(20)
    ).filter((fact) => fact.source.kind !== "reply");
    const lines = [
      `Handed over by Prospector on ${date(now)}: ${input.why}`,
      "",
      `Business: ${org.name}${org.address?.city ? `, ${org.address.city}${org.address.state ? `, ${org.address.state}` : ""}` : ""}${org.website ? ` (${org.website})` : ""}.`,
      `Contact: ${[contact.name, contact.title, contact.email].filter(Boolean).join(", ")}.`,
      `Known: ${have.length ? have.map((q) => QUALIFIER_WORDS[q]).join("; ") : "interest only"}.`,
      ...notes.map((note) => `  - ${QUALIFIER_WORDS[note.qualifier]}: "${note.words}"`),
      `Still open: ${open.length ? open.map((q) => QUALIFIER_WORDS[q]).join("; ") : "nothing"}.`,
      "",
      ...(research.length ? ["Research (source, date, confidence):", ...research.slice(0, 8).map((fact) => `  - ${fact.statement.slice(0, 160)} (${fact.source.label}, ${date(fact.retrievedAt)}, ${fact.confidence})`), ""] : []),
      "The conversation:",
      ...messages
        .filter((row) => row.state === "sent" || row.state === "received" || row.state === "unconfirmed")
        .slice(-8)
        .map((row) => `  - ${date(row.sentAt ?? row.receivedAt ?? row.createdAt)} ${row.direction === "out" ? "Prospector" : (contact.name ?? "They")}: ${row.body.split("\n—\n")[0].replace(/\s+/g, " ").slice(0, 400)}`),
      "",
      "Prospector found and wrote to this business. Whether it becomes work is Sales'; it isn't counted as Prospector's.",
    ];
    await ctx.db.insert("salesMessages", { companyId: company._id, opportunityId: opportunity._id, customerId: opportunity.customerId, direction: "note", channel: "internal", author: { kind: "system" }, body: lines.join("\n").slice(0, 4000), at: now });
    const first = await ctx.db
      .query("salesMessages")
      .withIndex("by_company_opportunity", (q) => q.eq("companyId", company._id).eq("opportunityId", opportunity._id))
      .first();
    await enqueueRun(ctx, opportunity, { trigger: "inquiry", key: `inquiry:${opportunity._id}`, messageId: first?._id });
  }

  await endThread(ctx, sequence, "handed_off", "Handed to Sales.", now, { coolDown: false });
  if (sequence.state === "stopped" && sequence.stopReason !== "handed_off") await ctx.db.patch(sequence._id, { stopReason: "handed_off", updatedAt: now });
  if (contact.state !== "replied" && contact.state !== "opted_out") await ctx.db.patch(contact._id, { state: "replied", updatedAt: now });
  await ctx.db.patch(org._id, {
    owner: "sales",
    stage: "handed_off",
    opportunityId: opportunity._id,
    handedOffAt: now,
    activeContactId: undefined,
    nextAction: `With Sales since ${onDay(now, company.timezone)}. Prospector writes nothing more here.`,
    updatedAt: now,
  });
  const task = await liveTaskByKey(ctx, org.companyId, `prospector:handoff:${sequence._id}`);
  if (task) await setTaskState(ctx, task, "done", { outcome: "Handed to Sales.", closedAt: now }, input.actor);
  await recordEvent(ctx, { companyId: company._id, type: "prospector.handed_off", actor: input.actor, subject: { table: "prospectorOrganizations", id: org._id }, data: { opportunityId: opportunity._id, known: have.length, open: open.length } });
  return opportunity._id;
}
