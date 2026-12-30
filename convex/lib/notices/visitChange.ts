/**
 * What a client is told when a visit moves, is cancelled, or their plan changes, whichever screen, agent or approval did it
 * (docs/notifications/01-matrix.md). One decision for all of them, so the same change can't be announced from Calendar and
 * silent from Jobs.
 *
 * A person making the change sees the exact words and the channel first, and chooses:
 *   notify  send it
 *   told    they already told the client; who said so and when is kept
 *   none    not from here; that is kept too, so the visit never says the client knows
 *
 * A change nobody chose for (an approval carried out later, say) follows the company's own rule for that notice. Money is
 * never mentioned: a fee or a refund is Revenue's to record and to tell.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Actor } from "../events";
import { greetingName } from "../greeting";
import { normalAddress } from "../compliance/recipients";
import { publicIdentity, NO_PUBLIC_NAME } from "../messaging/identity";
import { toldHowToStop, withStopLine } from "../messaging/outbox";
import { RULES, type NoticeChannel, type RuleKey } from "./catalog";
import { askOffice, obligationByKey, obligationKey, owe, supersede, wayFor, type Obligation } from "./engine";
import { serviceOf, visitPageLink, visitVars, whenOf } from "./facts";
import { believesPaused, datesIn, newsWords, noNews, nothingNew, upcoming, withChange, type PlanChange, type PlanNews } from "./planNews";
import { noticeSettingsOf, ruleOf, wordsOf } from "./settings";
import { compose, LINK, type Vars } from "./words";

type Ctx = QueryCtx | MutationCtx;

export const choiceValidator = v.union(v.literal("notify"), v.literal("told"), v.literal("none"));
export type Choice = typeof choiceValidator.type;

export type ClientNotice = {
  /** Whether a message can go now. */
  ready: boolean;
  /** One sentence for the screen: who it goes to and how, or why it can't. */
  words: string;
  channel: NoticeChannel | null;
  /** The message exactly as it would read, with the private link named instead of shown. */
  message: { subject: string | null; body: string } | null;
  /** Nothing about the client's visit changes, so there is nothing to choose. */
  nothing?: true;
};

const shown = (body: string) => body.replaceAll(LINK, "[their private link]");

/** What would be sent, by which channel, before anything is changed. The same words and the same policy as the sending itself. */
export async function previewNotice(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers"> | null, rule: RuleKey, vars: Vars | null, actor: Actor, /** After this it is no use to them, so waiting until then is not an answer. */ until = Number.POSITIVE_INFINITY): Promise<ClientNotice> {
  if (!customer) return { ready: false, words: "The visit has no client on record.", channel: null, message: null };
  if (!vars) return { ready: false, words: `Not possible: ${NO_PUBLIC_NAME}`, channel: null, message: null };
  const template = (await wordsOf(ctx, company._id, rule))!;
  const choice = ruleOf(await noticeSettingsOf(ctx, company._id), rule);
  const wanted = RULES[rule].channels.filter((channel) => choice[channel]);
  const reasons: string[] = [];
  const as = (channel: NoticeChannel, words: string): ClientNotice => {
    const filled = compose(template.words, channel, vars);
    return { ready: true, channel, words, message: { subject: filled.subject ?? null, body: shown(channel === "sms" && !told ? withStopLine(filled.body) : filled.body) } };
  };
  const told = await toldHowToStop(ctx, company._id, normalAddress("sms", customer.phone));
  let later: ClientNotice | null = null;
  for (const channel of wanted) {
    const way = await wayFor(ctx, company, { customer }, channel, actor);
    const to = `${channel === "sms" ? "A text" : "An email"} to ${customer.name}`;
    if (!way.problem) return as(channel, to);
    // Sending hours only make it wait: it does go, and the person choosing should know when.
    if (way.retryAt !== undefined && way.retryAt < until) later ??= as(channel, `${to}, but not yet. ${way.problem}`);
    reasons.push(way.problem);
  }
  if (later) return later;
  if (!reasons.length) reasons.push("Every channel is turned off for this notice.");
  if (customer && !customer.phone && !customer.email) reasons.splice(0, reasons.length, `${customer.name} has no phone number or email on file.`);
  return { ready: false, words: `Not possible: ${reasons[0]}`, channel: null, message: { subject: null, body: shown(compose(template.words, "sms", vars).body) } };
}

export type NoticeResult = { status: "queued" | "held" | "not_sent" | "told" | "not_chosen" | "waiting"; words: string; obligationId: Id<"noticeObligations"> | null };

/** What became of a notice so far, in words that never claim more than is known. */
export function resultOf(row: Obligation | null, name: string): NoticeResult {
  if (!row) return { status: "not_chosen", words: `${name} was not told from here.`, obligationId: null };
  const base = { obligationId: row._id };
  if (row.state === "met") return { status: "told", words: row.why ?? `${name} was already told.`, ...base };
  if (row.state === "blocked" && row.code === "not_chosen") return { status: "not_chosen", words: `${name} was not told from here.`, ...base };
  if (row.state === "pending" && row.why) return { status: "held", words: row.why, ...base };
  if (row.state === "pending") return { status: "queued", words: `A message to ${name} is on its way. The visit shows when it arrives.`, ...base };
  if (row.state === "awaiting_approval") return { status: "waiting", words: "Waiting for someone to approve the words.", ...base };
  if (row.state === "sent" || row.state === "delivered") return { status: "queued", words: row.state === "delivered" ? "Delivered." : "Sent. Not yet confirmed as delivered.", ...base };
  return { status: "not_sent", words: row.why ?? "It could not go.", ...base };
}

type By = { actor: Actor; member?: Doc<"members">; choice?: Choice };

async function decide(ctx: MutationCtx, by: By, owed: Omit<Parameters<typeof owe>[1], "actor" | "byPerson" | "met">): Promise<Obligation | null> {
  const { actor, member, choice } = by;
  if (member && choice === "notify") return owe(ctx, { ...owed, actor, byPerson: true });
  if (member && choice === "told") return owe(ctx, { ...owed, actor, byPerson: true, met: { owner: { kind: "person", name: member.name, id: member._id }, why: `${member.name} said they had already told them.`, override: { by: member._id, at: Date.now() } } });
  if (member && choice === "none") return owe(ctx, { ...owed, actor, byPerson: true, declined: `${member.name} chose not to tell them from here.` });
  return owe(ctx, { ...owed, actor });
}

/** Who carries a change that was the client's own request: their answer in that conversation is the notice. */
export type AlreadyAnswered = { name: string; id?: string };

// ── A visit moved ────────────────────────────────────────────────────────────────────────────────

/** A message in one of these definitely never went. Anything else may have reached them, whatever its notice says now. */
const NEVER_WENT: ReadonlySet<Doc<"messages">["status"]> = new Set(["queued", "held", "not_sent", "failed"]);

/**
 * The time the client knows this visit by. Moved twice before the first message went, they never heard of the time in
 * between: "moved from noon" would only confuse someone expecting you at ten, and "Thursday is cancelled" would leave them
 * waiting on Tuesday. One that may have reached them counts as heard.
 */
export async function knownStart(ctx: Ctx, job: Pick<Doc<"jobs">, "_id" | "companyId" | "startsAt">, now = job.startsAt): Promise<number> {
  const rows = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .take(60);
  let known = now;
  for (const row of rows) {
    if (row.rule !== "visit_moved") continue;
    // Somebody told them, or said so.
    if (row.state === "met") break;
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_obligation", (q) => q.eq("obligationId", row._id))
      .take(20);
    if (messages.some((message) => !NEVER_WENT.has(message.status))) break;
    known = row.knownAt ?? known;
  }
  return known;
}

/** The same for several visits. */
export const knownStarts = (ctx: Ctx, jobs: readonly Doc<"jobs">[]): Promise<number[]> => Promise.all(jobs.map((job) => knownStart(ctx, job)));

/** A visit's words at the time its client knows. */
async function asKnown(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, job: Doc<"jobs">): Promise<{ at: number; vars: Vars | null }> {
  const at = await knownStart(ctx, job);
  return { at, vars: await visitVars(ctx, company, customer, { ...job, startsAt: at }) };
}

async function movedVars(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, moved: Doc<"jobs">, known: number): Promise<Vars | null> {
  const vars = await visitVars(ctx, company, customer, moved);
  return vars && { ...vars, old_when: (await whenOf(ctx, company, { ...moved, startsAt: known })).when };
}

const NEVER_KNEW = "They were never told about the other time, so there is nothing to correct.";

/**
 * A new time is worth knowing until the visit starts, or until the old time comes, whichever is first: after the old time a
 * client who wasn't told has already been let down, and a person calls.
 */
const movedUntil = (to: number, from: number) => Math.max(Date.now() + 15 * 60_000, Math.min(to, from > Date.now() ? from : to));

export async function previewMoved(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, to: number, actor: Actor): Promise<ClientNotice> {
  const customer = await ctx.db.get(job.customerId);
  if (to === job.startsAt) return { ready: false, words: "The start time stays the same, so there is nothing to tell the client.", channel: null, message: null, nothing: true };
  const known = await knownStart(ctx, job);
  const vars = customer && (await movedVars(ctx, company, customer, { ...job, startsAt: to }, known));
  if (vars && vars.old_when === vars.when) return { ready: false, words: NEVER_KNEW, channel: null, message: null, nothing: true };
  return previewNotice(ctx, company, customer, "visit_moved", vars, actor, movedUntil(to, known));
}

/** Tells the client their visit has another time. `job` is the visit as it is now; each move is its own moment, so a visit moved back is told again. */
export async function tellMoved(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, from: number, by: By, answered?: AlreadyAnswered): Promise<Obligation | null> {
  if (job.startsAt === from || job.migration?.held) return null;
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return null;
  const known = await knownStart(ctx, job, from);
  const vars = await movedVars(ctx, company, customer, job, known);
  const owed = {
    company,
    rule: "visit_moved" as const,
    moment: `${job._id}:${job.scheduleRevision ?? 0}`,
    customer,
    jobId: job._id,
    visitAt: job.startsAt,
    knownAt: known,
    expiresAt: movedUntil(job.startsAt, known),
    vars,
  };
  // Back at the time they have had all along: whoever moved it, there is nothing to say.
  if (vars && vars.old_when === vars.when) return owe(ctx, { ...owed, actor: by.actor, ...(by.member ? { byPerson: true } : {}), met: { owner: { kind: "notices" }, why: NEVER_KNEW } });
  if (answered) return owe(ctx, { ...owed, actor: by.actor, met: { owner: { kind: "care", name: answered.name, ...(answered.id ? { id: answered.id } : {}) }, why: `${answered.name} is answering them about it.` } });
  return decide(ctx, by, { ...owed, careLinkId: await visitPageLink(ctx, company, job, by.actor) });
}

// ── A visit cancelled ────────────────────────────────────────────────────────────────────────────

/** No use to them after the time they expect it. */
const cancelledUntil = (job: Doc<"jobs">, known = job.startsAt) => (known > Date.now() ? known : job.startsAt);

export async function previewCancelled(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, actor: Actor): Promise<ClientNotice> {
  const customer = await ctx.db.get(job.customerId);
  const known = customer && (await asKnown(ctx, company, customer, job));
  return previewNotice(ctx, company, customer, "visit_cancelled", known && known.vars, actor, cancelledUntil(job, known?.at));
}

export async function tellCancelled(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, by: By, answered?: AlreadyAnswered): Promise<Obligation | null> {
  if (job.startsAt <= Date.now() || job.migration?.held) return null;
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return null;
  const known = await asKnown(ctx, company, customer, job);
  const owed = { company, rule: "visit_cancelled" as const, moment: `${job._id}`, customer, jobId: job._id, visitAt: job.startsAt, knownAt: known.at, expiresAt: cancelledUntil(job, known.at), vars: known.vars };
  if (answered) return owe(ctx, { ...owed, actor: by.actor, met: { owner: { kind: "care", name: answered.name, ...(answered.id ? { id: answered.id } : {}) }, why: `${answered.name} is answering them about it.` } });
  return decide(ctx, by, owed);
}

// ── A plan changed ───────────────────────────────────────────────────────────────────────────────

export type { PlanChange } from "./planNews";

/**
 * What the client hasn't heard about this plan, from its newest notice: each one carries everything before it that they
 * hadn't. One that never left is unheard for certain. One that failed, was left to a person, or may have gone, might have
 * been heard: it is all said again, which is true either way.
 */
async function unheard(ctx: Ctx, companyId: Id<"companies">, planRef: string): Promise<PlanNews> {
  const row = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_plan", (q) => q.eq("companyId", companyId).eq("planRef", planRef))
    .order("desc")
    .first();
  if (!row?.planNews) return noNews(false);
  const after = believesPaused(row.planNews);
  if (row.state === "met" || row.state === "sent" || row.state === "delivered" || row.state === "preview") return noNews(after);
  const messages = await ctx.db
    .query("messages")
    .withIndex("by_obligation", (q) => q.eq("obligationId", row._id))
    .take(20);
  if (messages.some((message) => message.status === "sent" || message.status === "delivered")) return noNews(after);
  const never = (row.state === "pending" || row.state === "superseded" || row.state === "awaiting_approval") && messages.every((message) => NEVER_WENT.has(message.status));
  const news = upcoming(row.planNews, Date.now());
  return never ? news : { ...news, knewPaused: after || news.knewPaused };
}

const NOTHING_CHANGED = "They were never told about the earlier change, and nothing they know of is different, so there is nothing to say.";

async function planVars(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, service: string, news: PlanNews, timezone: string): Promise<Vars | null> {
  const identity = await publicIdentity(ctx, company);
  return identity.name ? { first_name: greetingName(customer.name), company: identity.name, service, change: newsWords(news, timezone) } : null;
}

export async function previewPlanNotice(ctx: Ctx, company: Doc<"companies">, input: { customerId: Id<"customers">; service: string; change: PlanChange; timezone: string; planRef: string }, actor: Actor): Promise<ClientNotice> {
  const customer = await ctx.db.get(input.customerId);
  const news = withChange(await unheard(ctx, company._id, input.planRef), input.change, input.timezone);
  if (nothingNew(news)) return { ready: false, words: NOTHING_CHANGED, channel: null, message: null, nothing: true };
  return previewNotice(ctx, company, customer, "plan_changed", customer && (await planVars(ctx, company, customer, input.service, news, input.timezone)), actor);
}

/**
 * One message for the whole change, and for anything about the plan they hadn't heard before it: what was waiting doesn't go
 * as well. `revision` names it, so carrying the same change out twice tells the client once.
 */
export async function tellPlanChanged(
  ctx: MutationCtx,
  company: Doc<"companies">,
  input: { customerId: Id<"customers">; service: string; change: PlanChange; timezone: string; planRef: string; revision: string; /** When the first visit it touches would have been. */ firstAt?: number | null },
  by: By,
  answered?: AlreadyAnswered,
): Promise<Obligation | null> {
  const customer = await ctx.db.get(input.customerId);
  if (!customer) return null;
  const moment = `${input.planRef}:${input.revision}`;
  const same = await obligationByKey(ctx, company._id, obligationKey({ rule: "plan_changed", moment, customer }));
  if (same) return same;
  const before = await unheard(ctx, company._id, input.planRef);
  const news = withChange(before, input.change, input.timezone);
  const stopped = await supersede(ctx, company._id, { planRef: input.planRef }, "Their service changed again before this went, so one message says all of it.", { rules: ["plan_changed"] });
  const first = datesIn(news).find((at) => at > Date.now()) ?? input.firstAt;
  const owed = {
    company,
    rule: "plan_changed" as const,
    moment,
    customer,
    planRef: input.planRef,
    planNews: news,
    ...(first && first > Date.now() ? { expiresAt: first } : {}),
    vars: await planVars(ctx, company, customer, input.service, news, input.timezone),
  };
  if (nothingNew(news)) return owe(ctx, { ...owed, actor: by.actor, ...(by.member ? { byPerson: true } : {}), met: { owner: { kind: "notices" }, why: NOTHING_CHANGED } });
  // Their answer is about what they asked for. Something else they hadn't heard still has to be said.
  if (answered && nothingNew(before)) return owe(ctx, { ...owed, actor: by.actor, met: { owner: { kind: "care", name: answered.name, ...(answered.id ? { id: answered.id } : {}) }, why: `${answered.name} is answering them about it.` } });
  const row = await decide(ctx, by, owed);
  if (row || !stopped) return row;
  // A message somebody chose to send was stopped by a change nobody was asked about, and this company's don't go by themselves.
  const why = `A message about their service was stopped, because the plan changed again. They still have to hear: \u201c${newsWords(news, input.timezone)}\u201d`;
  return askOffice(ctx, (await owe(ctx, { ...owed, actor: by.actor, byPerson: true, declined: why }))!, why);
}

export { serviceOf };
