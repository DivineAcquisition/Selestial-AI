/**
 * One owner for each thing a person is owed word of (docs/notifications/00-architecture.md §3).
 *
 *   owe        records that this person should hear this, once, and plans the message that tells them
 *   noticeClaim  asked as a message goes: is it still true, is it still wanted, and what is its private link now
 *   noticeMoved  hears what became of a message, and decides what that means for the person who was owed it
 *   supersede  something newer happened first: what hasn't gone yet doesn't go
 *
 * It adds no second sender. A message is a row in `messages`, planned with the same policy, sent by the same worker, charged
 * once under the same rules, and matched to the same delivery reports as every other (convex/messaging.ts).
 *
 * The row and the change it is about are written in one transaction, so a visit is never moved with its notice lost, or a
 * notice sent about a move that didn't happen. When the notice can't go, the change still stands and a person is asked.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { normalAddress } from "../compliance/recipients";
import { linkState } from "../dispatch/links";
import { delayUpdateKey } from "../dispatch/prompts";
import { payToken, payUrl } from "../finance/payLinks";
import { handOff } from "../dispatch/handoffs";
import { recordEvent, type Actor } from "../events";
import { routeFor, WAITING_FOR_INBOX } from "../inbox/mailboxes";
import { emailProvider } from "../messaging/email";
import { NO_PUBLIC_NAME } from "../messaging/identity";
import { toldHowToStop, withStopLine, type SendIntent } from "../messaging/outbox";
import type { PlanNews } from "./planNews";
import { startingState } from "../messaging/planning";
import { checkSend } from "../messaging/policy";
import { highlevelEmailProvider, textingProvider } from "../quo/route";
import { careLinkState, careLinkUrl } from "../retention/links";
import { liveTaskByKey, setTaskState } from "../taskState";
import { RULES, type NoticeChannel, type RuleKey, type Words } from "./catalog";
import type { ObligationState } from "./schema";
import { OPEN_STATES } from "./schema";
import { noticeSettingsOf, ruleOf, running, stateOf, wordsOf, type Rule } from "./settings";
import { linksFor, stillTrue } from "./truth";
import { compose, LINK, type Vars } from "./words";
import { oneStop } from "../text";

const SYSTEM: Actor = { kind: "system" };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type Obligation = Doc<"noticeObligations">;

export type Owed = {
  company: Doc<"companies">;
  rule: RuleKey;
  /** Names the moment within the rule: the record, its revision and the stage. The person is added to it. */
  moment: string;
  customer?: Doc<"customers">;
  cleaner?: Doc<"cleaners">;
  jobId?: Id<"jobs">;
  assignmentId?: Id<"assignments">;
  bookingSessionId?: Id<"bookingSessions">;
  bookingId?: Id<"bookings">;
  planRef?: string;
  teamPaymentId?: Id<"teamPayments">;
  planNews?: PlanNews;
  visitAt?: number;
  knownAt?: number;
  etaAt?: number;
  expiresAt?: number;
  /** Null when the business has no usable name: nothing goes, and the office is told what to correct. */
  vars: Vars | null;
  /** The private link the words may carry: the client's page for the visit, or the cleaner's own job link. */
  careLinkId?: Id<"retentionLinks">;
  actionLinkId?: Id<"actionLinks">;
  actor: Actor;
  /** A person started this and saw the exact words. */
  byPerson?: boolean;
  /** Wait for a person until then instead of going now. */
  review?: { dueAt: number };
  /** Already met by something else: nothing is sent from here, and the record says who told them. */
  met?: { owner: Obligation["owner"]; why: string; override?: Obligation["override"] };
  /** A person chose not to send it. Kept, so the record never says they know. */
  declined?: string;
};

/** The same person, thing and moment is one obligation, whichever screen, agent or webhook brought it here. */
export const obligationKey = (owed: Pick<Owed, "rule" | "moment" | "customer" | "cleaner">): string => `${owed.rule}:${owed.moment}:${owed.customer ? `customer:${owed.customer._id}` : `cleaner:${owed.cleaner!._id}`}`;

export async function obligationByKey(ctx: Pick<MutationCtx, "db">, companyId: Id<"companies">, key: string): Promise<Obligation | null> {
  return ctx.db
    .query("noticeObligations")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .first();
}

/**
 * Records what a person is owed and plans the message. Asked twice for the same moment, it answers with the first.
 * Null when the company doesn't run this notice and no person asked for it.
 */
export async function owe(ctx: MutationCtx, owed: Owed): Promise<Obligation | null> {
  const { company } = owed;
  const info = RULES[owed.rule];
  const key = obligationKey(owed);
  const existing = await obligationByKey(ctx, company._id, key);
  if (existing) return existing;
  const settings = await noticeSettingsOf(ctx, company._id);
  const rule = ruleOf(settings, owed.rule);
  const auto = owed.byPerson || owed.met ? null : await running(ctx, company._id, owed.rule);
  if (!owed.byPerson && !owed.met && !auto) return null;
  // What Care, a workflow or a person already told them is worth keeping only where these records are in use.
  if (owed.met && !owed.byPerson && stateOf(settings) === "off") return null;

  const now = Date.now();
  const id = await ctx.db.insert("noticeObligations", {
    companyId: company._id,
    key,
    rule: owed.rule,
    audience: owed.customer ? "customer" : "cleaner",
    ...(owed.customer ? { customerId: owed.customer._id } : {}),
    ...(owed.cleaner ? { cleanerId: owed.cleaner._id } : {}),
    ...(owed.jobId ? { jobId: owed.jobId } : {}),
    ...(owed.assignmentId ? { assignmentId: owed.assignmentId } : {}),
    ...(owed.bookingSessionId ? { bookingSessionId: owed.bookingSessionId } : {}),
    ...(owed.bookingId ? { bookingId: owed.bookingId } : {}),
    ...(owed.planRef ? { planRef: owed.planRef } : {}),
    ...(owed.teamPaymentId ? { teamPaymentId: owed.teamPaymentId } : {}),
    ...(owed.planNews ? { planNews: owed.planNews } : {}),
    ...(owed.visitAt !== undefined ? { visitAt: owed.visitAt } : {}),
    ...(owed.knownAt !== undefined ? { knownAt: owed.knownAt } : {}),
    ...(owed.etaAt !== undefined ? { etaAt: owed.etaAt } : {}),
    ...(owed.expiresAt !== undefined ? { expiresAt: owed.expiresAt } : {}),
    state: "pending",
    owner: owed.met?.owner ?? { kind: owed.byPerson ? "person" : "notices" },
    byPerson: owed.byPerson === true,
    ...(owed.vars ? { vars: owed.vars as Record<string, string> } : {}),
    ...(owed.met?.override ? { override: owed.met.override } : {}),
    attempts: 0,
    actor: owed.actor,
    createdAt: now,
    updatedAt: now,
  });
  const row = (await ctx.db.get(id))!;
  if (owed.met) return settle(ctx, row, "met", owed.met.why, undefined, owed.actor);
  if (owed.declined) return settle(ctx, row, "blocked", owed.declined, "not_chosen", owed.actor);
  if (auto?.state === "preview") return settle(ctx, row, "preview", "Previewing: this is who would have been told. Nothing was sent.", "preview", owed.actor);
  if (!owed.vars) return cannot(ctx, row, NO_PUBLIC_NAME, "no_name", owed.actor);

  const template = await wordsOf(ctx, company._id, owed.rule);
  if (!template) return cannot(ctx, row, "This notice has no words of its own.", "no_words", owed.actor);
  if (owed.review) {
    const filled = compose(template.words, info.channels.includes("sms") ? "sms" : "email", owed.vars);
    // Kept as the person will see it: the values are filled in now, so what they approve is what goes, how to stop included.
    const text = owed.customer && !(await toldHowToStop(ctx, company._id, normalAddress("sms", owed.customer.phone))) ? withStopLine(filled.body) : filled.body;
    const words: Words = info.channels.includes("sms") ? { ...frozen(template.words, owed.vars, info.channels), sms: text } : frozen(template.words, owed.vars, info.channels);
    await ctx.db.patch(id, { state: "awaiting_approval", draft: { words, dueAt: owed.review.dueAt }, why: "Waiting for a person to approve the words.", updatedAt: now });
    return (await ctx.db.get(id))!;
  }
  return attempt(ctx, company, row, rule, template.words, owed.vars, { careLinkId: owed.careLinkId, actionLinkId: owed.actionLinkId }, owed.actor);
}

/** The words with every value filled in, for each channel the notice has. */
function frozen(words: Words, vars: Vars, channels: readonly NoticeChannel[]): Words {
  const sms = channels.includes("sms") && words.sms ? compose(words, "sms", vars).body : "";
  const email = channels.includes("email") && words.email ? compose(words, "email", vars) : null;
  return { sms, subject: email?.subject ?? "", preheader: email?.frame?.preheader ?? "", email: email?.body ?? "", action: email?.frame?.action ?? "" };
}

type Links = { careLinkId?: Id<"retentionLinks">; actionLinkId?: Id<"actionLinks"> };
type Way = { channel: NoticeChannel; to: string | null; provider: string | undefined; intent: SendIntent; problem: string | null; code: string | null; retryAt?: number };

/** Whether one channel could carry this now: an address, a sender, and the sending policy's own answer. */
export async function wayFor(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, person: { customer?: Doc<"customers"> | null; cleaner?: Doc<"cleaners"> | null }, channel: NoticeChannel, actor: Actor): Promise<Way> {
  const who = person.customer ?? person.cleaner!;
  const to = normalAddress(channel, channel === "sms" ? who.phone : who.email);
  const recipient = person.customer ? { kind: "customer" as const, id: person.customer._id } : { kind: "cleaner" as const, id: person.cleaner!._id };
  // A notice is Dispatch's own standard message. It names no agent, so pausing one doesn't silence a cancellation; the
  // company's pause, a suspension, a STOP, permission and sending hours all still decide.
  const intent: SendIntent = { category: "operational", origin: actor.kind === "member" ? "manual" : "dispatch", recipient };
  const label = person.customer ? "client" : "cleaner";
  const way: Way = { channel, to, provider: undefined, intent, problem: null, code: null };
  if (!to) return { ...way, problem: channel === "sms" ? `This ${label} has no phone number we can text.` : `This ${label} has no email address on file.`, code: "no_address" };
  const provider = channel === "sms" ? await textingProvider(ctx, company._id, to) : ((await highlevelEmailProvider(ctx, company._id, to)) ?? ((await routeFor(ctx, company._id, person.customer ? "care" : null)).kind === "gmail" ? { name: "gmail" } : emailProvider()));
  if (!provider) return { ...way, problem: channel === "sms" ? "Texting isn't connected." : "Email isn't connected.", code: "sender_not_ready" };
  const answer = await checkSend(ctx, { companyId: company._id, channel, to, now: Date.now(), ...intent });
  if (answer.ok) return { ...way, provider: provider.name };
  return { ...way, provider: provider.name, problem: answer.words.replace(/\bwork (emails|texts)\b/, "service $1"), code: answer.code, ...(answer.retryAt !== undefined ? { retryAt: answer.retryAt } : {}) };
}

/** Plans the message or messages for an obligation: the first channel that may go, or each of them when the company wants both. */
async function attempt(ctx: MutationCtx, company: Doc<"companies">, row: Obligation, rule: Rule, words: Words, vars: Vars | null, links: Links, actor: Actor): Promise<Obligation> {
  const info = RULES[row.rule];
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const cleaner = row.cleanerId ? await ctx.db.get(row.cleanerId) : null;
  if (!customer && !cleaner) return cannot(ctx, row, "Their record is gone.", "no_address", actor);
  const wanted = info.channels.filter((channel) => rule[channel]);
  if (!wanted.length) return cannot(ctx, row, "Every channel is turned off for this notice.", "no_channel", actor);
  const ways: Way[] = [];
  for (const channel of wanted) {
    const way = await wayFor(ctx, company, { customer, cleaner }, channel, actor);
    // "Later" is no answer when later is after it stopped being any use.
    if (way.problem && way.retryAt !== undefined && row.expiresAt !== undefined && way.retryAt >= row.expiresAt) {
      way.problem = `${way.problem} That is after it would still be any use.`;
      way.retryAt = undefined;
      way.code = "too_late";
    }
    ways.push(way);
  }
  const now = ways.filter((way) => !way.problem);
  const later = ways.filter((way) => way.problem && way.retryAt !== undefined);
  const chosen = rule.mode === "both" ? [...now, ...later] : now.length ? [now[0]] : later.length ? [later[0]] : [];
  if (!chosen.length) return cannot(ctx, row, ways.map((way) => way.problem).filter((words, i, all) => all.indexOf(words) === i).join(" "), ways[0].code ?? "blocked", actor);
  for (const way of chosen) await plan(ctx, company, row, way, vars ? compose(words, way.channel, vars) : { body: way.channel === "sms" ? words.sms : words.email, ...(way.channel === "email" ? { subject: words.subject, frame: { ...(words.action ? { action: words.action } : {}), ...(words.preheader ? { preheader: words.preheader } : {}) } } : {}) }, links, actor);
  return (await ctx.db.get(row._id))!;
}

async function plan(ctx: MutationCtx, company: Doc<"companies">, row: Obligation, way: Way, filled: { body: string; subject?: string; frame?: { action?: string; preheader?: string } }, links: Links, actor: Actor): Promise<void> {
  const now = Date.now();
  const fresh = (await ctx.db.get(row._id))!;
  const start = startingState({ problem: way.problem, code: way.code, retryAt: way.retryAt, now });
  const carries = filled.body.includes(LINK);
  const messageId = await ctx.db.insert("messages", {
    companyId: company._id,
    purpose: row.customerId ? "visit_notice" : "crew_notice",
    channel: way.channel,
    ...(way.channel === "email" ? { subject: filled.subject, ...(filled.frame && Object.keys(filled.frame).length ? { frame: filled.frame } : {}), replyTo: (await readProfile(ctx, company._id)).identity.supportEmail ?? undefined } : {}),
    ...(row.customerId ? { customerId: row.customerId } : {}),
    ...(row.cleanerId ? { cleanerId: row.cleanerId } : {}),
    ...(row.jobId ? { jobId: row.jobId } : {}),
    // On a cleaner's own message only: a client's message is never listed among one cleaner's texts.
    ...(row.cleanerId && row.assignmentId ? { assignmentId: row.assignmentId } : {}),
    ...(row.visitAt !== undefined ? { visitAt: row.visitAt } : {}),
    ...(carries && links.careLinkId ? { careLinkId: links.careLinkId } : {}),
    ...(carries && links.actionLinkId ? { linkId: links.actionLinkId } : {}),
    obligationId: row._id,
    to: way.to ?? undefined,
    body: oneStop(filled.body),
    dedupeKey: `notice:${row.key}:${way.channel}:${fresh.attempts + 1}`,
    status: start.status,
    attempts: 0,
    provider: way.provider,
    problem: way.problem ?? undefined,
    ...start.fields,
    queuedAt: now,
  });
  if (way.to) await ctx.db.insert("sendIntents", { companyId: company._id, messageId, channel: way.channel, address: way.to, at: now, ...way.intent });
  await ctx.db.patch(row._id, { attempts: fresh.attempts + 1, state: "pending", why: start.status === "held" ? (way.problem ?? undefined) : undefined, code: start.status === "held" ? (way.code ?? undefined) : undefined, updatedAt: now });
  await recordEvent(ctx, { companyId: company._id, type: `message.${start.status}`, actor, subject: { table: "messages", id: messageId }, data: { purpose: row.customerId ? "visit_notice" : "crew_notice", rule: row.rule, channel: way.channel, ...(row.jobId ? { jobId: row.jobId } : {}), ...(way.code ? { policy: way.code } : {}) } });
  if (start.status === "queued") await ctx.scheduler.runAfter(0, internal.messaging.deliver, { messageId });
  if (start.status === "held") await ctx.scheduler.runAt(way.retryAt!, internal.messaging.deliver, { messageId });
}

// ── What became of it ────────────────────────────────────────────────────────────────────────────

async function settle(ctx: MutationCtx, row: Obligation, state: ObligationState, why: string | undefined, code: string | undefined, actor: Actor): Promise<Obligation> {
  await ctx.db.patch(row._id, { state, why: why?.slice(0, 500), code, updatedAt: Date.now() });
  await recordEvent(ctx, { companyId: row.companyId, type: `notice.${state}`, actor, subject: row.jobId ? { table: "jobs", id: row.jobId } : row.customerId ? { table: "customers", id: row.customerId } : { table: "cleaners", id: row.cleanerId! }, data: { rule: row.rule, obligationId: row._id, ...(code ? { reason: code } : {}) } });
  return (await ctx.db.get(row._id))!;
}

/** It could not go. What matters is given to a person, once, with a time to act by. */
async function cannot(ctx: MutationCtx, row: Obligation, why: string, code: string, actor: Actor, state: "blocked" | "failed" | "unknown" = "blocked"): Promise<Obligation> {
  const settled = await settle(ctx, row, state, why, code, actor);
  if (!RULES[row.rule].critical) return settled;
  return askOffice(ctx, settled, why);
}

/** Nobody approved the words before they stopped being true. The client may still not know, so the to-do to reach them stays. */
export async function neverApproved(ctx: MutationCtx, row: Obligation): Promise<Obligation> {
  await ctx.db.patch(row._id, { draft: undefined });
  return cannot(ctx, row, "Nobody approved it before the arrival time it named, so it wasn't sent.", "not_approved", SYSTEM);
}

/** The one to-do about telling a client that this cleaner is late (lib/dispatch/live.ts), whoever opens it. */
export const delayTaskKey = (assignmentId: Id<"assignments">, startsAt: number) => delayUpdateKey({ _id: assignmentId }, { startsAt });
const taskKey = (row: Pick<Obligation, "key" | "rule" | "assignmentId" | "visitAt">) => (row.rule === "running_late" && row.assignmentId && row.visitAt !== undefined ? delayTaskKey(row.assignmentId, row.visitAt) : `notice:${row.key}`);

const ASK: Partial<Record<RuleKey, (name: string) => string>> = {
  visit_moved: (name) => `Tell ${name} their visit moved`,
  visit_cancelled: (name) => `Tell ${name} their visit is cancelled`,
  plan_changed: (name) => `Tell ${name} about the change to their service`,
  running_late: (name) => `Tell ${name} their cleaner is running late`,
  completion_missing: (name) => `Get ${name}'s report for a visit that should be over`,
  pay_problem: (name) => `Tell ${name} their payment didn't go through`,
};

/** Asks a person to do it instead. One to-do per obligation, due before it stops mattering, naming nobody's number or address. */
export async function askOffice(ctx: MutationCtx, row: Obligation, why: string): Promise<Obligation> {
  const person = row.customerId ? await ctx.db.get(row.customerId) : row.cleanerId ? await ctx.db.get(row.cleanerId) : null;
  const name = person?.name ?? "them";
  const now = Date.now();
  const by = Math.min(row.expiresAt ?? Number.POSITIVE_INFINITY, row.visitAt !== undefined && row.visitAt > now ? row.visitAt - 30 * MINUTE : Number.POSITIVE_INFINITY, now + 2 * HOUR);
  const task = await handOff(ctx, {
    companyId: row.companyId,
    to: row.rule === "completion_missing" ? "quality" : row.rule === "pay_problem" ? "finance" : "customer_care",
    key: taskKey(row),
    title: ASK[row.rule]?.(name) ?? `Tell ${name} yourself`,
    question: `${why} Reach them yourself, then mark this done or press \u201cMark as told\u201d on the visit.`,
    trigger: "A notice to them could not go, or nobody knows whether it went.",
    completionCondition: "They have been told, or a person decided not to",
    escalation: "The change itself stands. Until someone acts, they may not know.",
    dueAt: Math.max(by, now + 5 * MINUTE),
    about: row.jobId ? { table: "jobs", id: row.jobId } : row.customerId ? { table: "customers", id: row.customerId } : { table: "cleaners", id: row.cleanerId! },
    actor: SYSTEM,
  });
  if (row.taskId !== task._id) await ctx.db.patch(row._id, { taskId: task._id, updatedAt: now });
  // A to-do alone is easy to miss on the day: somebody is told, by their own notice settings. The member router is loaded
  // in its own step, so a change to a visit never waits on it. Its key names the obligation, so asking again tells nobody twice.
  if (row.customerId && row.state !== "awaiting_approval") await ctx.scheduler.runAfter(0, internal.notices.tellOffice, { obligationId: row._id });
  return (await ctx.db.get(row._id))!;
}

/** The to-do about an obligation, when it is met after all. */
export async function closeAsk(ctx: MutationCtx, row: Obligation, outcome: string, actor: Actor): Promise<void> {
  const task = await liveTaskByKey(ctx, row.companyId, taskKey(row));
  if (task) await setTaskState(ctx, task, "done", { outcome: outcome.slice(0, 500), closedAt: Date.now(), withPersonSince: null }, actor);
}

/** Refusals that say the person doesn't want this, or that somebody decided it shouldn't go: another channel is never tried around them. */
const FINAL: ReadonlySet<string> = new Set(["suppressed", "provider_block", "messaging_paused", "company_suspended", "no_plan", "agent_paused", "conversation_owned", "overtaken", "notices_off", "too_late", "frequency"]);

/** Hears that a message changed, from the one place every change passes (convex/messaging.ts logStep). */
export async function noticeMoved(ctx: MutationCtx, messageId: Id<"messages">): Promise<void> {
  const message = await ctx.db.get(messageId);
  const row = message?.obligationId ? await ctx.db.get(message.obligationId) : null;
  if (!message || !row || row.state === "met" || row.state === "superseded") return;
  const all = await ctx.db
    .query("messages")
    .withIndex("by_obligation", (q) => q.eq("obligationId", row._id))
    .take(20);
  const has = (...states: Doc<"messages">["status"][]) => all.find((one) => states.includes(one.status));
  const delivered = has("delivered");
  const sent = has("sent");
  if (delivered || sent) {
    const next: ObligationState = delivered ? "delivered" : "sent";
    if (row.state === next) return;
    await settle(ctx, row, next, undefined, undefined, SYSTEM);
    await closeAsk(ctx, row, "They were told after all.", SYSTEM);
    return;
  }
  const waiting = has("queued", "sending");
  if (waiting) {
    if (row.state !== "pending") await settle(ctx, row, "pending", undefined, undefined, SYSTEM);
    return;
  }
  const held = has("held");
  if (held) {
    await ctx.db.patch(row._id, { state: "pending", why: held.problem?.slice(0, 500), code: held.refusal ?? held.holdReason, updatedAt: Date.now() });
    // Waiting for a person to reconnect an inbox or add funds isn't "soon". It keeps its place, and someone is asked too.
    if (RULES[row.rule].critical && (held.refusal === WAITING_FOR_INBOX || held.holdReason === "messaging_balance" || held.holdReason === "messaging_limit") && !row.taskId) await askOffice(ctx, (await ctx.db.get(row._id))!, held.problem ?? "It is waiting.");
    return;
  }
  const unknown = has("unconfirmed");
  if (unknown) {
    if (row.state !== "unknown") await cannot(ctx, row, "Nobody knows whether the message went. It was not sent again, so they don't get it twice.", "unconfirmed", SYSTEM, "unknown");
    return;
  }
  // Every attempt ended without going.
  const last = all.sort((a, b) => b.queuedAt - a.queuedAt || b._creationTime - a._creationTime)[0];
  if (last.refusal === "overtaken") {
    await settle(ctx, row, "superseded", last.problem, "overtaken", SYSTEM);
    return;
  }
  if (await fallback(ctx, row, all, last)) return;
  await cannot(ctx, row, last.problem ?? "The message did not go.", last.refusal ?? "failed", SYSTEM, last.status === "failed" ? "failed" : "blocked");
}

/**
 * Care changed a visit at the client's request and answered them, which met the notice of that change. When the answer didn't
 * go, or nobody knows, the client may not know about their own visit: the obligation says so. Care asks a person to look
 * itself (lib/clientCare/steps.ts), so no second to-do is opened here. A later answer that does arrive meets it again.
 */
export async function careAnswered(ctx: MutationCtx, messageId: Id<"messages">): Promise<void> {
  const message = await ctx.db.get(messageId);
  if (!message?.careRequestId || !message.jobId) return;
  const bad = message.status === "failed" || message.status === "not_sent" || message.status === "unconfirmed";
  const good = message.status === "sent" || message.status === "delivered";
  if (!bad && !good) return;
  const rows = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_job", (q) => q.eq("companyId", message.companyId).eq("jobId", message.jobId))
    .order("desc")
    .take(20);
  const row = rows.find((one) => one.owner.kind === "care" && one.owner.id === message.careRequestId && !one.override && one.state !== "superseded");
  if (!row) return;
  if (good) {
    const next: ObligationState = message.status === "delivered" ? "delivered" : "sent";
    if (row.state !== next) await settle(ctx, row, next, "Care told them in its reply.", undefined, SYSTEM);
    return;
  }
  const next: ObligationState = message.status === "unconfirmed" ? "unknown" : "failed";
  if (row.state !== next) await settle(ctx, row, next, `Care's reply didn't reach them: ${message.problem ?? "it is not known whether it went"}`, message.refusal ?? message.status, SYSTEM);
}

/** After one channel definitely didn't work, the other one the company allows, if it hasn't been tried and nothing forbids it. */
async function fallback(ctx: MutationCtx, row: Obligation, all: Doc<"messages">[], last: Doc<"messages">): Promise<boolean> {
  if (last.refusal && FINAL.has(last.refusal)) return false;
  if (row.expiresAt !== undefined && Date.now() >= row.expiresAt) return false;
  const rule = ruleOf(await noticeSettingsOf(ctx, row.companyId), row.rule);
  if (rule.mode === "both") return false;
  const tried = new Set(all.map((one) => one.channel ?? "sms"));
  const next = RULES[row.rule].channels.find((channel) => rule[channel] && !tried.has(channel));
  const company = await ctx.db.get(row.companyId);
  if (!next || !company || (await stillTrue(ctx, row, Date.now())) !== null) return false;
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const cleaner = row.cleanerId ? await ctx.db.get(row.cleanerId) : null;
  if (!customer && !cleaner) return false;
  const way = await wayFor(ctx, company, { customer, cleaner }, next, row.byPerson ? row.actor : SYSTEM);
  if (way.problem && (way.retryAt === undefined || (row.expiresAt !== undefined && way.retryAt >= row.expiresAt))) return false;
  // The other channel's words, from the same facts. They are still true: that was just asked.
  const template = await wordsOf(ctx, row.companyId, row.rule);
  if (!row.vars || !template || !(next === "sms" ? template.words.sms : template.words.email)) return false;
  const words = compose(template.words, next, row.vars as Vars);
  await plan(ctx, company, row, way, words, { careLinkId: last.careLinkId, actionLinkId: last.linkId }, SYSTEM);
  return true;
}

// ── As it goes ───────────────────────────────────────────────────────────────────────────────────

export type NoticeClaim = { ok: true; body: string } | { ok: false; code: string; problem: string; retryAt?: number };

/** A paused rollout is looked at again this often; lifting the pause sends what still applies at once. */
const PAUSE_RECHECK_MS = 6 * HOUR;
export const NOTICES_PAUSED = "notices_paused" as const;

/** Asked as the message goes, after everything that could have changed since it was planned. */
export async function noticeClaim(ctx: MutationCtx, message: Doc<"messages">): Promise<NoticeClaim> {
  const row = message.obligationId ? await ctx.db.get(message.obligationId) : null;
  if (!row || row.companyId !== message.companyId) return { ok: false, code: "overtaken", problem: "What this was about no longer exists." };
  if (row.state === "superseded" || row.state === "met") return { ok: false, code: "overtaken", problem: row.why ?? "Something newer took its place." };
  if (!row.byPerson && !row.approvedBy) {
    const settings = await noticeSettingsOf(ctx, row.companyId);
    if (settings?.paused) return { ok: false, code: NOTICES_PAUSED, problem: "These notices are paused. It waits, and is checked again before it goes.", retryAt: Date.now() + PAUSE_RECHECK_MS };
    if (stateOf(settings) !== "on" || !ruleOf(settings, row.rule).enabled) return { ok: false, code: "notices_off", problem: "This notice was turned off before it went." };
  }
  const untrue = await stillTrue(ctx, row, Date.now());
  if (untrue) return { ok: false, code: "overtaken", problem: untrue };
  // Written for an address that is no longer theirs: whoever has it now could open their private link. Trying again uses the new one.
  const channel = message.channel ?? "sms";
  const person = row.customerId ? await ctx.db.get(row.customerId) : row.cleanerId ? await ctx.db.get(row.cleanerId) : null;
  if (!person || normalAddress(channel, channel === "sms" ? person.phone : person.email) !== normalAddress(channel, message.to)) {
    return { ok: false, code: "address_changed", problem: channel === "sms" ? "Their phone number changed before this went, so it was not sent to the old one." : "Their email address changed before this went, so it was not sent to the old one." };
  }
  let body = message.body;
  if (body.includes(LINK) && message.careLinkId) {
    const link = await ctx.db.get(message.careLinkId);
    if (!link || link.companyId !== row.companyId || careLinkState(link, Date.now()) !== "active") return { ok: false, code: "link_closed", problem: "Their private link was closed before this went." };
    const url = await careLinkUrl(link);
    if (!url) return { ok: false, code: "no_link", problem: "Links aren't set up, so there was no link to send." };
    body = body.replaceAll(LINK, url);
  }
  if (body.includes(LINK) && row.bookingId) {
    // The booking's own pay link, made only now, while its invoice can still be paid.
    const booking = await ctx.db.get(row.bookingId);
    const invoice = booking?.invoiceId ? await ctx.db.get(booking.invoiceId) : null;
    const token = invoice && invoice.companyId === row.companyId && invoice.status === "open" ? await payToken(invoice) : null;
    if (!token) return { ok: false, code: "link_closed", problem: "The deposit could no longer be paid when this was due." };
    body = body.replaceAll(LINK, payUrl(token));
  }
  if (message.linkId) {
    const link = await ctx.db.get(message.linkId);
    if (!link || linkState(link, Date.now()) !== "active") return { ok: false, code: "link_closed", problem: "Their private link was closed before this went." };
  }
  return { ok: true, body };
}

// ── Something newer happened ─────────────────────────────────────────────────────────────────────

/** Not told, and somebody was asked to do it. */
const UNMET: readonly ObligationState[] = ["blocked", "failed", "unknown"];

/**
 * Drops what hasn't gone yet for a visit, plan or booking, because `why` made it untrue. What was already handed over can't
 * be called back. One that never reached them is over too, with the to-do it left: nobody should ring a client about a time
 * that has changed again since.
 */
export async function supersede(ctx: MutationCtx, companyId: Id<"companies">, about: { jobId?: Id<"jobs">; planRef?: string }, why: string, options: { rules?: readonly RuleKey[]; assignmentId?: Id<"assignments">; except?: Id<"noticeObligations">; /** Somebody still has to speak to them, about something else now: the to-do stays. */ keepAsk?: boolean } = {}): Promise<number> {
  const rows = about.jobId
    ? await ctx.db
        .query("noticeObligations")
        .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", about.jobId))
        .order("desc")
        .take(100)
    : about.planRef
      ? await ctx.db
          .query("noticeObligations")
          .withIndex("by_company_plan", (q) => q.eq("companyId", companyId).eq("planRef", about.planRef))
          .order("desc")
          .take(50)
      : [];
  let dropped = 0;
  for (const row of rows) {
    if (row._id === options.except || !(OPEN_STATES.includes(row.state) || UNMET.includes(row.state)) || (options.rules && !options.rules.includes(row.rule)) || (options.assignmentId && row.assignmentId !== options.assignmentId)) continue;
    // The obligation first, so hearing about its messages below changes nothing more.
    await settle(ctx, row, "superseded", why, "overtaken", SYSTEM);
    for (const message of await ctx.db.query("messages").withIndex("by_obligation", (q) => q.eq("obligationId", row._id)).take(20)) {
      if (message.status !== "queued" && message.status !== "held") continue;
      await ctx.db.patch(message._id, { status: "not_sent", problem: why, refusal: "overtaken", holdReason: undefined });
      await recordEvent(ctx, { companyId, type: "message.not_sent", actor: SYSTEM, subject: { table: "messages", id: message._id }, data: { purpose: message.purpose, policy: "overtaken" } });
    }
    if (!options.keepAsk) await closeAsk(ctx, row, why, SYSTEM);
    dropped += 1;
  }
  return dropped;
}

// ── What a person does about it ──────────────────────────────────────────────────────────────────

/** A person told them another way. It closes the to-do, and anything still waiting doesn't go. */
export async function markTold(ctx: MutationCtx, row: Obligation, member: Doc<"members">, note: string | undefined): Promise<Obligation> {
  const now = Date.now();
  const actor: Actor = { kind: "member", memberId: member._id };
  const met = await settle(ctx, row, "met", `${member.name} told them.`, "told_by_person", actor);
  await ctx.db.patch(met._id, { override: { by: member._id, at: now, ...(note ? { note } : {}) }, owner: { kind: "person", name: member.name, id: member._id } });
  for (const message of await ctx.db.query("messages").withIndex("by_obligation", (q) => q.eq("obligationId", row._id)).take(20)) {
    if (message.status === "queued" || message.status === "held") await ctx.db.patch(message._id, { status: "not_sent", problem: `${member.name} told them another way.`, refusal: "overtaken", holdReason: undefined });
  }
  await closeAsk(ctx, row, `${member.name} told them.`, actor);
  return (await ctx.db.get(row._id))!;
}

export type Again = { ok: true; obligation: Obligation } | { ok: false; why: string };

/** Sends a draft a person approved. Approved once: a second press, or a stale screen, changes nothing. */
export async function approveDraft(ctx: MutationCtx, row: Obligation, member: Doc<"members">, seen: number): Promise<Again> {
  if (row.state !== "awaiting_approval" || !row.draft) return { ok: false, why: "This was already decided." };
  if (row.updatedAt !== seen) return { ok: false, why: "The words changed since you opened them. Read them again, then send." };
  const untrue = await stillTrue(ctx, row, Date.now());
  if (untrue) {
    await supersede(ctx, row.companyId, { jobId: row.jobId }, untrue, { rules: [row.rule], ...(row.assignmentId ? { assignmentId: row.assignmentId } : {}) });
    return { ok: false, why: untrue };
  }
  const company = (await ctx.db.get(row.companyId))!;
  const actor: Actor = { kind: "member", memberId: member._id };
  const { draft } = row;
  await ctx.db.patch(row._id, { approvedBy: member._id, draft: undefined, state: "pending", updatedAt: Date.now() });
  const rule = ruleOf(await noticeSettingsOf(ctx, company._id), row.rule);
  // Somebody approved exactly these words, so they go as they are, by whichever channel may carry them.
  const sent = await attempt(ctx, company, (await ctx.db.get(row._id))!, rule, draft.words, null, {}, actor);
  return { ok: true, obligation: sent };
}

/** Tries again after a definite failure. Never while nobody knows whether the last one went: that would risk a second copy. */
export async function tryAgain(ctx: MutationCtx, row: Obligation, member: Doc<"members">): Promise<Again> {
  if (row.state === "unknown") return { ok: false, why: "Nobody knows yet whether the last one went, so it can't be sent again. Check with them, then mark them as told." };
  if (row.state !== "failed" && row.state !== "blocked") return { ok: false, why: "There is nothing to send again." };
  if (row.attempts >= 6) return { ok: false, why: "This was tried several times. Reach them another way." };
  const untrue = await stillTrue(ctx, row, Date.now());
  if (untrue) return { ok: false, why: untrue };
  const template = await wordsOf(ctx, row.companyId, row.rule);
  const company = await ctx.db.get(row.companyId);
  if (!row.vars || !template || !company) return { ok: false, why: "The record no longer has what this message says. Reach them another way." };
  const actor: Actor = { kind: "member", memberId: member._id };
  await ctx.db.patch(row._id, { approvedBy: member._id, updatedAt: Date.now() });
  const rule = ruleOf(await noticeSettingsOf(ctx, company._id), row.rule);
  const after = await attempt(ctx, company, (await ctx.db.get(row._id))!, rule, template.words, row.vars as Vars, await linksFor(ctx, company, row, actor), actor);
  return after.state === "blocked" ? { ok: false, why: after.why ?? "It still can't go." } : { ok: true, obligation: after };
}
