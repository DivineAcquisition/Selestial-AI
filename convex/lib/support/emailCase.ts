/**
 * One support request the email agent works on, from the first email to a confirmed end or a person taking it
 * (docs/support/00-architecture.md, "Email support agent"). Every change of hands happens here, in one transaction each:
 *
 *   openFromEmail   a new email to help@ from a proven member becomes one request with one message
 *   customerSpoke   any later word from the customer: what was under way is thrown away and it starts from what they said
 *   handOff         a person takes it, with what was checked and tried; the customer is told only once that is so
 *   noticeNow       asked again at the moment an email goes, even hours later: may it still?
 *   publishTurn     the same words on the request in the app, only when the email is really going
 *   onNotice        what became of an email: only a send the provider confirmed starts a clock
 *   staffTook       staff replied, took it over or changed it: the agent is out
 *
 * `turn` is the guard. Everything the customer or staff do raises it, and anything prepared for a lower number is refused
 * wherever it turns up: in the worker, in the outbox, or in a timer.
 */
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { cleanMessageId } from "../email/managedSend";
import { notifyMembers } from "../notify/route";
import { allow } from "../rateLimit";
import { isManager, roleOf, type Role } from "../roles";
import {
  EMAIL_AGENT,
  HANDOFF_REASONS,
  HOUR,
  DAY,
  STEPS,
  agentMode,
  confirmText,
  fingerprint,
  gateOf,
  handoffText,
  isStep,
  knownFrom,
  provenSender,
  replyKind,
  sameFacts,
  topicsOf,
  triedFrom,
  type Authentication,
  type Evidence,
  type HandoffReason,
  type Known,
  type Told,
  type Topic,
} from "./emailPolicy";
import { investigate, timeWords } from "./emailEvidence";
import type { AiDelivery, TurnKind } from "./emailSchema";
import { CANCELLED, cancelOutstanding, caseFor, isActive } from "./emailStop";
import { requestSnapshot } from "./health";
import { LIMITS, categoryFor, initialPriority, type Area } from "./requestCatalog";
import { audit, changeState, eligibility, emailRequester, latestMessages, newReference, queueAlert, randomKey, systemMessage } from "./requests";

export { caseFor, isActive } from "./emailStop";

type Case = Doc<"supportEmailCases">;
type Turn = Doc<"supportEmailTurns">;
type Request = Doc<"supportRequests">;
type Ctx = QueryCtx | MutationCtx;

export const FACTS_CHANGED = "support_facts_changed";
export const AI_EVENTS = ["support_ai_answer", "support_ai_followup"] as const;
export const isAiNotice = (message: Pick<Doc<"messages">, "notice">) => (AI_EVENTS as readonly string[]).includes(message.notice?.event ?? "");

const AREA_OF: Record<Topic, Area> = { texting: "phone_texting", email: "email_connection", calendar: "calendar", apps: "other", imports: "imports", recruiter_invite: "recruiter", billing: "billing_plan", agents: "other", how_to: "other", unclear: "other" };

// ── Who may be answered ──────────────────────────────────────────────────────────────────────────

/** An Owner or Manager of the whole company, who has signed in: nobody limited to some branches or areas. */
export function fullAccess(member: Doc<"members">): Role | null {
  const role = roleOf(member.role);
  return member.status === "active" && member.userId && member.scope === undefined && member.areas === undefined && isManager(role) ? role : null;
}

/**
 * The one member an email is from, or null. The provider must vouch for the domain, and the address must be exactly one
 * active membership anywhere: someone in two companies could mean either, so nothing is guessed.
 */
export async function senderOf(ctx: Ctx, address: string, authentication: Authentication | undefined): Promise<Doc<"members"> | null> {
  if (!provenSender(authentication)) return null;
  const rows = await ctx.db
    .query("members")
    .withIndex("by_email_status", (q) => q.eq("email", address).eq("status", "active"))
    .take(3);
  return rows.length === 1 && fullAccess(rows[0]) ? rows[0] : null;
}

type Standing = { ok: true; request: Request; company: Doc<"companies">; member: Doc<"members">; role: Role } | { ok: false; reason: HandoffReason };

/** Whether the agent may still work on this request, read from the records as they are now. */
export async function standing(ctx: Ctx, row: Case): Promise<Standing> {
  const request = await ctx.db.get(row.requestId);
  const company = await ctx.db.get(row.companyId);
  const member = await ctx.db.get(row.requesterId);
  if (!request || !company || !member || request.stage !== "team" || request.state === "resolved" || company.closingAt !== undefined || company.deletedAt !== undefined || company.suspendedAt !== undefined) return { ok: false, reason: "lost_access" };
  const mode = agentMode();
  if (mode === "off" || (row.mode === "auto" && mode !== "on")) return { ok: false, reason: "switched_off" };
  const role = fullAccess(member);
  if (!role || member.companyId !== row.companyId || (await eligibility(ctx, company)) !== "plan") return { ok: false, reason: "lost_access" };
  return { ok: true, request, company, member, role };
}

// ── What is known about the problem ──────────────────────────────────────────────────────────────

export type Read = { evidence: Evidence[]; known: Known; conversation: Told[]; question: string };

/** The customer's own words so far and what the account shows about them, read now. */
export async function readNow(ctx: Ctx, row: Case, at: Extract<Standing, { ok: true }>, now: number): Promise<Read> {
  const messages = await latestMessages(ctx, row.requestId, 40);
  const theirs = messages.filter((message) => message.author === "customer" && message.memberId === row.requesterId);
  const known = knownFrom(theirs.map((message) => message.body));
  const question = theirs.find((message) => message._id === row.sourceMessageId)?.body ?? theirs.at(-1)?.body ?? "";
  const evidence = await investigate({ ctx, company: at.company, member: at.member, role: at.role, now, known, question }, row.topics as Topic[]);
  const conversation = messages.filter((message) => message.author === "assistant" || message.author === "staff" || theirs.includes(message)).map((message): Told => ({ from: message.author === "customer" ? "person" : "us", text: message.body }));
  return { evidence, known, conversation, question };
}

const kept = (evidence: readonly Evidence[]) => evidence.map(({ id, label, state, say, unknown, checkedAt, stale }) => ({ id, label, state, say, ...(unknown ? { unknown } : {}), checkedAt, stale }));

export async function writeTurn(ctx: MutationCtx, row: Case, kind: TurnKind, fields: Partial<Omit<Turn, "_id" | "_creationTime">> & { state: Turn["state"] }, evidence: readonly Evidence[], now: number): Promise<Turn> {
  const id = await ctx.db.insert("supportEmailTurns", { caseId: row._id, requestId: row.requestId, companyId: row.companyId, turn: row.turn, kind, tried: row.tried, at: now, ...fields, evidence: kept(evidence) });
  await ctx.db.patch(row._id, { turnId: id });
  return (await ctx.db.get(id))!;
}

export const freshCase = async (ctx: MutationCtx, id: Id<"supportEmailCases">) => (await ctx.db.get(id))!;

// ── A new email ──────────────────────────────────────────────────────────────────────────────────

export type NewEmail = { providerId: string; subject: string; body: string; at: number; messageId?: string; authentication?: Authentication };

/**
 * One request, with the email as its first message, for a proven member of a company the agent may work for. Null when any
 * of that is uncertain: the email then goes to the staff inbox as it always has, and the sender is told nothing about why.
 */
export async function openFromEmail(ctx: MutationCtx, email: NewEmail, sender: string): Promise<Id<"supportRequests"> | null> {
  const mode = agentMode();
  const now = Date.now();
  // Something that took days to arrive isn't answered as if it had just been written.
  if (mode === "off" || !email.body || now - email.at > 2 * DAY) return null;
  const member = await senderOf(ctx, sender, email.authentication);
  const company = member ? await ctx.db.get(member.companyId) : null;
  if (!member || !company || company.closingAt !== undefined || company.deletedAt !== undefined || company.suspendedAt !== undefined || (await eligibility(ctx, company)) !== "plan") return null;
  if (!(await allow(ctx, `support-request:${member._id}`, LIMITS.perMemberHour, HOUR)) || !(await allow(ctx, `support-request-company:${company._id}`, LIMITS.perCompanyDay, DAY))) return null;

  const auto = mode === "on";
  const gate = gateOf(email.body);
  const topics = topicsOf(`${email.subject}\n${email.body}`);
  const area: Area = gate === "account_access" ? "team_access" : gate === "billing_dispute" ? "billing_plan" : AREA_OF[topics[0]];
  const category = categoryFor(area, "email");
  const blocking = gate === "urgent";
  const subject = email.subject.replace(/^((re|fwd?|aw):\s*)+/i, "").trim() || email.body.split("\n")[0];
  const diagnostics = await requestSnapshot(ctx, company, area, now);
  const requestId = await ctx.db.insert("supportRequests", {
    companyId: company._id,
    reference: await newReference(ctx),
    stage: "team",
    requesterId: member._id,
    subject: subject.slice(0, LIMITS.subject),
    description: email.body.slice(0, LIMITS.description),
    category,
    area,
    blocking,
    state: "new",
    priority: initialPriority({ blocking, locked: false, category }),
    source: "email",
    context: {},
    references: [],
    replyKey: randomKey(),
    ...(diagnostics ? { diagnostics } : {}),
    createdAt: now,
    updatedAt: now,
    lastCustomerAt: email.at,
    reopenedCount: 0,
    awaitingStaff: !auto,
    customerSeenAt: now,
  });
  const messageId = await ctx.db.insert("supportMessages", { requestId, companyId: company._id, author: "customer", memberId: member._id, body: email.body, via: "email", attachmentIds: [], providerId: email.providerId, at: email.at });
  const request = (await ctx.db.get(requestId))!;
  await audit(ctx, request, { kind: "member", memberId: member._id }, "created", { from: "email", to: "new" });
  const thread = cleanMessageId(email.messageId);
  const caseId = await ctx.db.insert("supportEmailCases", {
    companyId: company._id,
    requestId,
    requesterId: member._id,
    mode: auto ? "auto" : "draft",
    phase: "investigating",
    turn: 1,
    sourceMessageId: messageId,
    topics,
    attempts: 0,
    rechecks: 0,
    nextAt: now,
    nextKind: "run",
    deliveryFailures: 0,
    answers: 0,
    reminders: 0,
    // What they say they already did is never suggested back to them, from the first answer on.
    steps: triedFrom(email.body).map((row) => row.step),
    tried: [...new Set(triedFrom(email.body).map((row) => row.words))],
    questions: [],
    facts: [],
    handoffs: [],
    staffTouched: false,
    costMicros: 0,
    thread: { subject: (email.subject || subject).slice(0, LIMITS.subject), ...(thread ? { messageId: thread } : {}) },
    createdAt: now,
    updatedAt: now,
  });
  if (!auto) {
    // Prepared for staff only: the person gets the ordinary receipt, and a person reads the request, as for any other.
    await queueAlert(ctx, { requestId, reason: "new", urgent: blocking });
    await emailRequester(ctx, request, "support_received", "created");
  }
  await take(ctx, await freshCase(ctx, caseId), request, email.body, now);
  return requestId;
}

// ── What the customer said ───────────────────────────────────────────────────────────────────────

/** Deals with a message whose meaning needs no investigation, or starts one. */
async function take(ctx: MutationCtx, row: Case, request: Request, body: string, now: number): Promise<void> {
  const kind = replyKind(body);
  if (kind === "stop") {
    await optOut(ctx, row.companyId, row.requesterId, "email", now);
    await systemMessage(ctx, request, "Automatic check-ins are off.", now);
    return void (await handOff(ctx, row, "opted_out", { tell: false, now }));
  }
  if (kind === "person") return void (await handOff(ctx, row, "asked_for_person", { tell: true, now }));
  const gate = gateOf(body);
  if (gate) return void (await handOff(ctx, row, gate, { tell: true, now }));
  if ((kind === "solved" || kind === "thanks") && row.answers > 0) {
    // "Thanks" twice is not an answer to "Did that solve it?", and nobody is asked a third time.
    if (row.confirming || row.mode === "draft") return void (await handOff(ctx, row, "confirm_resolution", { tell: false, now }));
    const member = (await ctx.db.get(row.requesterId))!;
    const turn = await writeTurn(ctx, row, "confirm", { state: "queued", decision: kind === "solved" ? "They say it's solved. Asked to confirm it in the app." : "They said thanks, which doesn't say it's solved. Asked.", text: confirmText(member.name, kind === "solved") }, [], now);
    return void (await sendTurn(ctx, await freshCase(ctx, row._id), turn, now));
  }
  await investigateNext(ctx, row, now);
}

/** Queues the turn. The sweep starts it again if this never runs. */
export async function investigateNext(ctx: MutationCtx, row: Case, now: number): Promise<void> {
  await ctx.db.patch(row._id, { phase: "investigating", lease: undefined, nextAt: now, nextKind: "run", updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.supportEmailAgent.run, { caseId: row._id, turn: row.turn });
}

/**
 * The customer wrote again, by email or in the app. Returns true when the agent has it, so staff aren't told to answer too.
 * `proven`: signed in, or an email the provider vouched for. `late`: an email written before what has happened since.
 */
export async function customerSpoke(ctx: MutationCtx, input: { request: Request; messageId: Id<"supportMessages">; member: Doc<"members">; body: string; proven: boolean; late?: boolean; emailId?: string; via: "email" | "app" }): Promise<boolean> {
  const row = await caseFor(ctx, input.request._id);
  if (!row) return false;
  const now = Date.now();
  const { request, body } = input;
  const theirs = input.member._id === row.requesterId;
  const thread = cleanMessageId(input.emailId);
  if (theirs && thread && row.thread) await ctx.db.patch(row._id, { thread: { ...row.thread, messageId: thread } });
  const reopened = row.phase === "closed" && request.state !== "resolved";

  if (!isActive(row) && !reopened) {
    // A person has it. Asking for check-ins to stop still counts; the message itself is theirs to read.
    if (theirs && input.proven && replyKind(body) === "stop") await optOut(ctx, row.companyId, row.requesterId, input.via, now);
    return false;
  }
  // Written before a message of theirs that is already being dealt with: kept on the request and shown to staff, but
  // it isn't news, and it doesn't undo what is under way.
  if (input.late) return false;

  await cancelOutstanding(ctx, row, "the customer wrote again.");
  const tried = [...new Set([...row.tried, ...(theirs ? triedFrom(body).map((item) => item.words) : [])])].slice(0, 12);
  await ctx.db.patch(row._id, {
    turn: row.turn + 1,
    lease: undefined,
    attempts: 0,
    rechecks: 0,
    nextAt: 0,
    nextKind: undefined,
    tried,
    ...(theirs ? { sourceMessageId: input.messageId, topics: topicsOf(body, row.topics as Topic[]), steps: [...new Set([...row.steps, ...triedFrom(body).map((item) => item.step)])] } : {}),
    // Resolved and back again is a new problem to follow up; writing again while it's open is not.
    ...(reopened ? { phase: "investigating" as const, reminders: 0, answers: 0, confirming: undefined, handoff: undefined } : {}),
    updatedAt: now,
  });
  const next = await freshCase(ctx, row._id);
  const stop = async (reason: HandoffReason) => {
    await handOff(ctx, next, reason, { tell: false, now, alert: false });
    return false;
  };
  if (!theirs) return stop("other_person");
  if (!input.proven) return stop("unverified_reply");
  if (reopened && row.staffTouched) return stop("staff");
  const at = await standing(ctx, next);
  if (!at.ok) return stop(at.reason);
  await take(ctx, next, request, body, now);
  const after = await freshCase(ctx, row._id);
  return after.mode === "auto" && isActive(after);
}

export async function optedOut(ctx: Ctx, companyId: Id<"companies">, memberId: Id<"members">) {
  return ctx.db
    .query("supportEmailOptOuts")
    .withIndex("by_company_member", (q) => q.eq("companyId", companyId).eq("memberId", memberId))
    .first();
}

export async function optOut(ctx: MutationCtx, companyId: Id<"companies">, memberId: Id<"members">, via: "email" | "app", now: number) {
  if (!(await optedOut(ctx, companyId, memberId))) await ctx.db.insert("supportEmailOptOuts", { companyId, memberId, via, at: now });
}

// ── To a person ──────────────────────────────────────────────────────────────────────────────────

/** What the next person needs, in words from the records: nobody asks the customer again for what is here. */
export function handoffNote(row: Case, reason: HandoffReason, evidence: readonly Pick<Evidence, "say" | "unknown">[], detail?: string): string {
  const parts = [
    `${HANDOFF_REASONS[reason]}.${detail ? ` ${detail}` : ""}`,
    evidence.length ? `Checked: ${evidence.map((item) => item.say).join(" ")}` : null,
    row.steps.length || row.tried.length ? `Already given or tried: ${[...new Set([...row.steps.filter(isStep).map((step) => STEPS[step].text), ...row.tried.map((words) => `${words}.`)])].join(" ")}` : null,
    evidence.some((item) => item.unknown) ? `Still unknown: ${evidence.flatMap((item) => (item.unknown ? [item.unknown] : [])).join(" ")}` : null,
  ];
  return parts.filter(Boolean).join("\n");
}

/**
 * A person takes it. The request waits on staff, the queue is told once, and, when `tell`, the customer gets one reply that
 * says so: written in the same transaction, so it can't be promised without being true.
 */
export async function handOff(ctx: MutationCtx, row: Case, reason: HandoffReason, options: { tell: boolean; now: number; evidence?: readonly Evidence[]; detail?: string; alert?: boolean }): Promise<void> {
  const { now } = options;
  const request = await ctx.db.get(row.requestId);
  await cancelOutstanding(ctx, row, `${HANDOFF_REASONS[reason].toLowerCase()}.`);
  const open = request !== null && request.state !== "resolved";
  const gone = reason === "paused" ? ("paused" as const) : ("staff" as const);
  await ctx.db.patch(row._id, { phase: open ? gone : "closed", turn: row.turn + 1, lease: undefined, handoff: { reason, at: now }, handoffs: [...row.handoffs, reason].slice(-20), confirming: undefined, nextAt: open ? now + EMAIL_AGENT.staffOverdueMs : 0, nextKind: open ? "review" : undefined, updatedAt: now });
  if (!open) return;
  // Silence leaves it waiting on them as well; anything else is Selestial's move now.
  if (request.state === "waiting_customer" && reason !== "no_reply" && reason !== "confirm_resolution") await changeState(ctx, request, "investigating", { kind: "system" }, now, { silent: true });
  else if (request.state === "waiting_provider" && row.phase === "waiting_provider") await changeState(ctx, request, "investigating", { kind: "system" }, now, { silent: true });
  await ctx.db.patch(request._id, { awaitingStaff: true, updatedAt: now, ...(reason === "urgent" && !request.blocking ? { blocking: true, priority: initialPriority({ blocking: true, locked: false, category: request.category }) } : {}) });
  await audit(ctx, request, { kind: "system" }, "ai_handoff", { to: reason });
  if (options.alert !== false && row.mode === "auto") await queueAlert(ctx, { requestId: request._id, reason: reason === "delivery_failed" || reason === "delivery_unconfirmed" ? "ai_delivery" : "ai_handoff", urgent: reason === "urgent" || reason === "security" });

  const next = await freshCase(ctx, row._id);
  const evidence = options.evidence ?? [];
  const member = await ctx.db.get(row.requesterId);
  const tell = options.tell && row.mode === "auto" && agentMode() === "on" && member !== null;
  const mine = evidence.find((item) => item.claims.includes("problem") || item.claims.includes("paused"));
  const turn = await writeTurn(ctx, next, "handoff", { state: tell ? "queued" : "done", reason, decision: handoffNote(next, reason, evidence, options.detail), ...(tell ? { text: handoffText(member.name, reason, mine?.say) } : {}) }, evidence, now);
  if (tell) await sendTurn(ctx, await freshCase(ctx, row._id), turn, now);
}

/** Staff replied, took it over, or moved it: nothing automatic goes after them. */
export async function staffTook(ctx: MutationCtx, requestId: Id<"supportRequests">, now: number, waiting = false): Promise<void> {
  const row = await caseFor(ctx, requestId);
  if (!row || row.phase === "closed") return;
  await cancelOutstanding(ctx, row, "a person on the team took it.");
  const already = !isActive(row);
  await ctx.db.patch(row._id, { phase: "staff", staffTouched: true, turn: row.turn + 1, lease: undefined, confirming: undefined, overdueAt: undefined, nextAt: waiting ? now + EMAIL_AGENT.waitingReviewMs : 0, nextKind: waiting ? "review" : undefined, ...(already ? {} : { handoff: { reason: "staff", at: now }, handoffs: [...row.handoffs, "staff"].slice(-20) }), updatedAt: now });
}

// ── Sending ──────────────────────────────────────────────────────────────────────────────────────

/** Plans one email for a turn: at most one, however often this is asked (the turn is its key in the outbox). */
export async function sendTurn(ctx: MutationCtx, row: Case, turn: Turn, now: number): Promise<void> {
  const result = await notifyMembers(ctx, { companyId: row.companyId, event: turn.kind === "reminder" ? "support_ai_followup" : "support_ai_answer", ref: row.requestId, key: turn._id, only: [row.requesterId], facts: { turnId: turn._id } });
  const planned = result.planned[0];
  if (!planned || planned.status === "not_sent") {
    // No email service, a suppressed address, or support email turned off: the person who can't be written to needs a person.
    await ctx.db.patch(turn._id, { state: "failed", delivery: "failed", ...(planned ? { noticeId: planned.messageId } : {}) });
    await undelivered(ctx, row, turn, "delivery_failed", now);
    return;
  }
  await ctx.db.patch(turn._id, { state: "queued", noticeId: planned.messageId, delivery: "queued" });
  // A handoff's own notice leaves the request with staff. Anything else is on its way out, and looked at if it never leaves.
  await ctx.db.patch(row._id, { noticeId: planned.messageId, delivery: "queued", updatedAt: now, ...(turn.kind === "handoff" ? {} : { phase: "replying" as const, lease: undefined, nextAt: now + 6 * HOUR, nextKind: "outbox" as const }) });
}

async function undelivered(ctx: MutationCtx, row: Case, turn: Turn, reason: "delivery_failed" | "delivery_unconfirmed", now: number) {
  await ctx.db.patch(row._id, { delivery: reason === "delivery_failed" ? "failed" : "unconfirmed", deliveryFailures: row.deliveryFailures + 1 });
  const next = await freshCase(ctx, row._id);
  if (isActive(next)) return handOff(ctx, next, reason, { tell: false, now });
  // A person already has it: they are told the customer doesn't know.
  const request = await ctx.db.get(row.requestId);
  if (request && request.state !== "resolved" && turn.kind === "handoff") await queueAlert(ctx, { requestId: request._id, reason: "ai_delivery", urgent: false });
}

export async function turnOf(ctx: Ctx, message: Pick<Doc<"messages">, "notice">): Promise<Turn | null> {
  const id = typeof message.notice?.facts?.turnId === "string" ? ctx.db.normalizeId("supportEmailTurns", message.notice.facts.turnId) : null;
  return id ? ctx.db.get(id) : null;
}

export type NoticeNow = { ok: true; text: string; subject: string; step: { label: string; path: string } | null; reminder: boolean; request: Request } | { ok: false; problem: string; refusal?: string };

/**
 * Asked as the email is taken for sending, which can be the next morning. The turn must still be the one wanted, nothing
 * may have been said or done since, the person must still be who may be told, and the account must still show the same.
 */
export async function noticeNow(ctx: MutationCtx, message: Doc<"messages">, now: number): Promise<NoticeNow> {
  const no = (problem: string, refusal: string = CANCELLED): NoticeNow => ({ ok: false, problem, refusal });
  const turn = await turnOf(ctx, message);
  const row = turn ? await ctx.db.get(turn.caseId) : null;
  if (!turn || !row || !turn.text || turn.companyId !== message.companyId || row.requesterId !== message.memberId) return no("The reply isn't on this request any more.");
  if (row.turnId !== turn._id || row.turn !== turn.turn || row.noticeId !== message._id) return no("Something newer happened on the request before this went.");
  if (row.mode !== "auto" || agentMode() !== "on") return no("Automatic support replies were switched off before it went.", "support_off");
  const at = await standing(ctx, row);
  if (!at.ok) return no("The person's access, plan or request changed before it went.", "support_access");
  const { request } = at;
  if (turn.kind === "handoff" ? row.phase !== "staff" || (request.lastStaffAt ?? 0) >= turn.at : row.phase !== "replying") return no("Staff already took the request further before this went.");
  // A retry of a send already begun says exactly what it said: the words are on the request.
  if (!turn.messageId && (turn.kind === "answer" || turn.kind === "reminder")) {
    if (turn.kind === "reminder" && (await optedOut(ctx, row.companyId, row.requesterId))) return no("They turned check-ins off before it went.");
    const read = await readNow(ctx, row, at, now);
    if (!sameFacts(fingerprint(read.evidence), fingerprint(turn.evidence))) return no("The account changed before this went, so it is being looked at again.", FACTS_CHANGED);
  }
  const step = isStep(turn.step) ? STEPS[turn.step] : null;
  const subject = (row.thread?.subject || request.subject).replace(/^((re|fwd?|aw):\s*)+/i, "").trim();
  return { ok: true, text: turn.text, subject: `Re: ${subject}`, step: step ? { label: step.label, path: step.path } : null, reminder: turn.kind === "reminder" || (turn.kind === "answer" && step?.owner !== "provider"), request };
}

/** The email is going now: the same words appear on the request. Never before, so a held or cancelled reply is never seen. */
export async function publishTurn(ctx: MutationCtx, message: Doc<"messages">, now: number): Promise<void> {
  const turn = await turnOf(ctx, message);
  if (!turn || turn.messageId || !turn.text) return;
  const messageId = await ctx.db.insert("supportMessages", { requestId: turn.requestId, companyId: turn.companyId, author: "assistant", ai: true, body: turn.text, via: "app", attachmentIds: [], at: now });
  await ctx.db.patch(turn._id, { messageId, state: "published" });
  await ctx.db.patch(turn.requestId, { lastAiAt: now, updatedAt: now });
}

const DELIVERY: Partial<Record<Doc<"messages">["status"], AiDelivery>> = { queued: "queued", held: "queued", sending: "queued", sent: "sent", delivered: "delivered", failed: "failed", unconfirmed: "unconfirmed" };

/** When the next check-in, or the person who takes over from silence, is due after an email the provider took. */
export function nextTimer(row: Pick<Case, "reminders" | "confirming">, sentAt: number, quiet: boolean): { nextAt: number; nextKind: "reminder" | "give_up" } {
  if (row.confirming) return { nextAt: sentAt + EMAIL_AGENT.giveUpMs, nextKind: "give_up" };
  if (quiet) return { nextAt: sentAt + EMAIL_AGENT.quietGiveUpMs, nextKind: "give_up" };
  if (row.reminders >= EMAIL_AGENT.maxReminders) return { nextAt: sentAt + EMAIL_AGENT.giveUpMs, nextKind: "give_up" };
  return { nextAt: sentAt + (row.reminders === 0 ? EMAIL_AGENT.firstReminderMs : EMAIL_AGENT.finalReminderMs), nextKind: "reminder" };
}

/** What became of an email, told by the outbox at every change (convex/messaging.ts). The same report twice changes nothing. */
export async function onNotice(ctx: MutationCtx, messageId: Id<"messages">): Promise<void> {
  const message = await ctx.db.get(messageId);
  if (!message || !isAiNotice(message)) return;
  const turn = await turnOf(ctx, message);
  const row = turn ? await ctx.db.get(turn.caseId) : null;
  if (!turn || !row) return;
  const now = Date.now();
  const current = row.turnId === turn._id;

  if (message.status === "not_sent") {
    if (message.refusal === CANCELLED || turn.state === "cancelled" || turn.state === "failed") {
      if (turn.state !== "cancelled" && turn.state !== "failed") await ctx.db.patch(turn._id, { state: "cancelled", delivery: "cancelled", decision: `${turn.decision ? `${turn.decision} ` : ""}${message.problem ?? "Cancelled."}` });
      if (current && row.phase === "replying") await handOff(ctx, row, "staff", { tell: false, now });
      return;
    }
    await ctx.db.patch(turn._id, { state: "cancelled", delivery: "cancelled", decision: `${turn.decision ? `${turn.decision} ` : ""}${message.problem ?? "Not sent."}` });
    await ctx.db.patch(row._id, { delivery: "cancelled" });
    if (!current || row.phase !== "replying") {
      // The note that a person has it never went. They still do; staff are told the customer wasn't.
      if (current && turn.kind === "handoff" && message.refusal !== "support_off" && message.refusal !== "support_access") await undelivered(ctx, await freshCase(ctx, row._id), turn, "delivery_failed", now);
      return;
    }
    if (message.refusal === FACTS_CHANGED) return void (await lookAgain(ctx, await freshCase(ctx, row._id), now));
    if (message.refusal === "support_off") return void (await handOff(ctx, row, "switched_off", { tell: false, now }));
    if (message.refusal === "support_access") return void (await handOff(ctx, row, "lost_access", { tell: false, now }));
    return void (await undelivered(ctx, row, turn, "delivery_failed", now));
  }

  const delivery = message.complainedAt !== undefined ? "failed" : DELIVERY[message.status];
  if (!delivery) return;
  if (delivery !== turn.delivery) await ctx.db.patch(turn._id, { delivery });
  if (current && delivery !== row.delivery) await ctx.db.patch(row._id, { delivery });
  if ((delivery === "sent" || delivery === "delivered") && turn.sentAt === undefined) {
    const sentAt = message.sentAt ?? now;
    await ctx.db.patch(turn._id, { sentAt });
    await ctx.db.patch(row._id, { lastSentAt: sentAt, ...(turn.kind === "answer" && row.firstSentAt === undefined ? { firstSentAt: sentAt } : {}), ...(turn.kind === "reminder" ? { reminders: row.reminders + 1 } : {}) });
    if (current && row.phase === "replying") await waitNow(ctx, await freshCase(ctx, row._id), turn, sentAt, now);
    return;
  }
  // The address rejected it, they called it spam, the tries ran out, or nobody knows: no more automatic mail on this one.
  if ((delivery === "failed" || delivery === "unconfirmed") && turn.delivery !== delivery) {
    if (current) await undelivered(ctx, await freshCase(ctx, row._id), turn, delivery === "failed" ? "delivery_failed" : "delivery_unconfirmed", now);
    else await ctx.db.patch(row._id, { deliveryFailures: row.deliveryFailures + 1 });
  }
}

/** The answer is with them: whose move it is now, and when to look again. */
async function waitNow(ctx: MutationCtx, row: Case, turn: Turn, sentAt: number, now: number) {
  const request = (await ctx.db.get(row.requestId))!;
  const waitsOnProvider = turn.kind === "answer" && isStep(turn.step) && STEPS[turn.step].owner === "provider";
  const answered = turn.kind === "answer" ? { answers: row.answers + 1, facts: turn.evidence.map((item) => `${item.id}=${item.state}`).sort(), steps: [...new Set([...row.steps, ...(turn.step ? [turn.step] : [])])], questions: [...new Set([...row.questions, ...(turn.question ? [turn.question] : [])])], confirming: undefined } : turn.kind === "confirm" ? { confirming: true } : {};
  const timer = waitsOnProvider ? { nextAt: sentAt + EMAIL_AGENT.waitingReviewMs, nextKind: "review" as const } : nextTimer({ ...row, ...answered }, sentAt, (await optedOut(ctx, row.companyId, row.requesterId)) !== null);
  await ctx.db.patch(row._id, { ...answered, ...timer, phase: waitsOnProvider ? "waiting_provider" : "waiting_user", updatedAt: now });
  await changeState(ctx, request, waitsOnProvider ? "waiting_provider" : "waiting_customer", { kind: "system" }, now, { silent: true });
  await ctx.db.patch(request._id, { awaitingStaff: false });
}

/** The account changed under a reply that hadn't gone: worked out again from what it shows now, a bounded number of times. */
export async function lookAgain(ctx: MutationCtx, row: Case, now: number) {
  if (row.rechecks >= EMAIL_AGENT.maxRechecks) return handOff(ctx, row, "facts_changing", { tell: true, now });
  await ctx.db.patch(row._id, { rechecks: row.rechecks + 1, turn: row.turn + 1, attempts: 0 });
  await investigateNext(ctx, await freshCase(ctx, row._id), now);
}

// ── What each side sees ──────────────────────────────────────────────────────────────────────────

/** For the person who wrote, on their own request: whether the agent has it, and their choice about check-ins. */
export async function automationFor(ctx: Ctx, request: Request, memberId: Id<"members">) {
  if (request.requesterId !== memberId) return null;
  const row = await caseFor(ctx, request._id);
  // Drafts are staff's. Until something is sent under it, nothing about it is shown.
  if (!row || row.mode !== "auto" || request.state === "resolved") return null;
  return { active: isActive(row), checkIns: (await optedOut(ctx, row.companyId, memberId)) === null };
}

/** For staff, on the request: what was checked and when, what was written, how it went, what is next and who has it. */
export async function automationView(ctx: Ctx, request: Request) {
  const row = await caseFor(ctx, request._id);
  if (!row) return null;
  const turns = await ctx.db
    .query("supportEmailTurns")
    .withIndex("by_request_at", (q) => q.eq("requestId", request._id))
    .order("desc")
    .take(30);
  const quiet = (await optedOut(ctx, row.companyId, row.requesterId)) !== null;
  const draft = turns.find((turn) => turn.state === "proposed" && turn._id === row.turnId && turn.turn === row.turn);
  return {
    mode: row.mode,
    phase: row.phase,
    active: isActive(row),
    canResume: row.mode === "auto" && (row.phase === "staff" || row.phase === "paused") && request.state !== "resolved" && agentMode() === "on",
    reason: row.handoff && !isActive(row) ? HANDOFF_REASONS[row.handoff.reason as HandoffReason] ?? row.handoff.reason : null,
    next: row.nextAt > 0 && row.nextKind ? { at: row.nextAt, kind: row.nextKind } : null,
    delivery: row.delivery ?? null,
    reminders: row.reminders,
    maxReminders: EMAIL_AGENT.maxReminders,
    checkInsOff: quiet,
    overdue: row.overdueAt !== undefined && (request.awaitingStaff || request.state === "waiting_provider" || request.state === "waiting_engineering"),
    costMicros: row.costMicros,
    draft: draft?.text ? { id: draft._id, text: draft.text, asks: draft.question !== undefined || draft.step !== undefined } : null,
    turns: turns.map((turn) => ({
      id: turn._id,
      kind: turn.kind,
      state: turn.state,
      at: turn.at,
      sentAt: turn.sentAt ?? null,
      delivery: turn.delivery ?? null,
      evidence: turn.evidence.map((item) => ({ label: item.label, say: item.say, unknown: item.unknown ?? null, checkedAt: item.checkedAt, stale: item.stale })),
      decision: turn.decision ?? null,
      reason: turn.reason ? (HANDOFF_REASONS[turn.reason as HandoffReason] ?? turn.reason) : null,
      /** The words that went to the customer, or null: a draft, a cancelled or a refused reply is never shown as sent. */
      sent: turn.messageId && turn.sentAt !== undefined ? (turn.text ?? null) : null,
    })),
  };
}

export { timeWords };
