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
import { publicIdentity, NO_PUBLIC_NAME } from "../messaging/identity";
import { RULES, type NoticeChannel, type RuleKey } from "./catalog";
import { owe, wayFor, type Obligation } from "./engine";
import { longDay, serviceOf, shortDay, visitPageLink, visitVars, whenOf } from "./facts";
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
    return { ready: true, channel, words, message: { subject: filled.subject ?? null, body: shown(filled.body) } };
  };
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
 * The time the client knows, in words. Moved twice before the first message went, they never heard of the time in between:
 * "moved from noon" would only confuse someone expecting you at ten. One that may have reached them counts as heard.
 */
async function knownWhen(ctx: Ctx, job: Doc<"jobs">): Promise<string | null> {
  const rows = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .order("desc")
    .take(60);
  let known: string | null = null;
  for (const row of rows) {
    if (row.rule !== "visit_moved") continue;
    // Somebody told them, or said so.
    if (row.state === "met") break;
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_obligation", (q) => q.eq("obligationId", row._id))
      .take(20);
    if (messages.some((message) => !NEVER_WENT.has(message.status))) break;
    known = row.vars?.old_when ?? known;
  }
  return known;
}

async function movedVars(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, moved: Doc<"jobs">, from: number): Promise<Vars | null> {
  const vars = await visitVars(ctx, company, customer, moved);
  return vars && { ...vars, old_when: (await knownWhen(ctx, moved)) ?? (await whenOf(ctx, company, { ...moved, startsAt: from })).when };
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
  const vars = customer && (await movedVars(ctx, company, customer, { ...job, startsAt: to }, job.startsAt));
  if (vars && vars.old_when === vars.when) return { ready: false, words: NEVER_KNEW, channel: null, message: null, nothing: true };
  return previewNotice(ctx, company, customer, "visit_moved", vars, actor, movedUntil(to, job.startsAt));
}

/** Tells the client their visit has another time. `job` is the visit as it is now; each move is its own moment, so a visit moved back is told again. */
export async function tellMoved(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, from: number, by: By, answered?: AlreadyAnswered): Promise<Obligation | null> {
  if (job.startsAt === from || job.migration?.held) return null;
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return null;
  const vars = await movedVars(ctx, company, customer, job, from);
  const owed = {
    company,
    rule: "visit_moved" as const,
    moment: `${job._id}:${job.scheduleRevision ?? 0}`,
    customer,
    jobId: job._id,
    visitAt: job.startsAt,
    expiresAt: movedUntil(job.startsAt, from),
    vars,
  };
  // Back at the time they have had all along: whoever moved it, there is nothing to say.
  if (vars && vars.old_when === vars.when) return owe(ctx, { ...owed, actor: by.actor, ...(by.member ? { byPerson: true } : {}), met: { owner: { kind: "notices" }, why: NEVER_KNEW } });
  if (answered) return owe(ctx, { ...owed, actor: by.actor, met: { owner: { kind: "care", name: answered.name, ...(answered.id ? { id: answered.id } : {}) }, why: `${answered.name} is answering them about it.` } });
  return decide(ctx, by, { ...owed, careLinkId: await visitPageLink(ctx, company, job, by.actor) });
}

// ── A visit cancelled ────────────────────────────────────────────────────────────────────────────

export async function previewCancelled(ctx: Ctx, company: Doc<"companies">, job: Doc<"jobs">, actor: Actor): Promise<ClientNotice> {
  const customer = await ctx.db.get(job.customerId);
  return previewNotice(ctx, company, customer, "visit_cancelled", customer && (await visitVars(ctx, company, customer, job)), actor, job.startsAt);
}

export async function tellCancelled(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, by: By, answered?: AlreadyAnswered): Promise<Obligation | null> {
  if (job.startsAt <= Date.now() || job.migration?.held) return null;
  const customer = await ctx.db.get(job.customerId);
  if (!customer) return null;
  const owed = { company, rule: "visit_cancelled" as const, moment: `${job._id}`, customer, jobId: job._id, visitAt: job.startsAt, expiresAt: job.startsAt, vars: await visitVars(ctx, company, customer, job) };
  if (answered) return owe(ctx, { ...owed, actor: by.actor, met: { owner: { kind: "care", name: answered.name, ...(answered.id ? { id: answered.id } : {}) }, why: `${answered.name} is answering them about it.` } });
  return decide(ctx, by, owed);
}

// ── A plan changed ───────────────────────────────────────────────────────────────────────────────

/** A change to a series, as a person would say it. Dates are the visits already booked that it takes away. */
export type PlanChange =
  | { kind: "skip"; date: number }
  | { kind: "pause"; from: number; until: number | null; dates: number[] }
  | { kind: "resume"; from: number }
  | { kind: "end"; lastDay: number | null; dates: number[] }
  | { kind: "change"; from: number; schedule: string; dates: number[] };

const listDates = (dates: number[], timezone: string): string => {
  const words = [...dates].sort((a, b) => a - b).map((at) => shortDay(at, timezone));
  return words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
};

export function planWords(change: PlanChange, timezone: string): string {
  const gone = "dates" in change && change.dates.length ? ` ${change.dates.length === 1 ? "This visit" : "These visits"} won't happen: ${listDates(change.dates, timezone)}.` : "";
  switch (change.kind) {
    case "skip":
      return `Your visit on ${longDay(change.date, timezone)} won't happen. The rest of your visits stay as they are.`;
    case "pause":
      return `Your service is paused from ${longDay(change.from, timezone)}${change.until === null ? "" : `, and starts again on ${longDay(change.until, timezone)}`}.${gone}`;
    case "resume":
      return `Your service starts again from ${longDay(change.from, timezone)}.`;
    case "end":
      return `Your recurring service is ending.${change.lastDay === null ? "" : ` The last day is ${longDay(change.lastDay, timezone)}.`}${gone}`;
    case "change":
      return `From ${longDay(change.from, timezone)}, your visits are ${change.schedule}.${change.dates.length ? ` This replaces ${change.dates.length === 1 ? "the visit" : "the visits"} booked for ${listDates(change.dates, timezone)}.` : ""}`;
  }
}

async function planVars(ctx: Ctx, company: Doc<"companies">, customer: Doc<"customers">, service: string, change: PlanChange, timezone: string): Promise<Vars | null> {
  const identity = await publicIdentity(ctx, company);
  return identity.name ? { first_name: greetingName(customer.name), company: identity.name, service, change: planWords(change, timezone) } : null;
}

export async function previewPlanNotice(ctx: Ctx, company: Doc<"companies">, input: { customerId: Id<"customers">; service: string; change: PlanChange; timezone: string }, actor: Actor): Promise<ClientNotice> {
  const customer = await ctx.db.get(input.customerId);
  return previewNotice(ctx, company, customer, "plan_changed", customer && (await planVars(ctx, company, customer, input.service, input.change, input.timezone)), actor);
}

/** One message for the whole change. `revision` names it, so carrying the same change out twice tells the client once. */
export async function tellPlanChanged(
  ctx: MutationCtx,
  company: Doc<"companies">,
  input: { customerId: Id<"customers">; service: string; change: PlanChange; timezone: string; planRef: string; revision: string; /** When the first visit it touches would have been. */ firstAt?: number | null },
  by: By,
  answered?: AlreadyAnswered,
): Promise<Obligation | null> {
  const customer = await ctx.db.get(input.customerId);
  if (!customer) return null;
  const owed = {
    company,
    rule: "plan_changed" as const,
    moment: `${input.planRef}:${input.revision}`,
    customer,
    planRef: input.planRef,
    ...(input.firstAt && input.firstAt > Date.now() ? { expiresAt: input.firstAt } : {}),
    vars: await planVars(ctx, company, customer, input.service, input.change, input.timezone),
  };
  if (answered) return owe(ctx, { ...owed, actor: by.actor, met: { owner: { kind: "care", name: answered.name, ...(answered.id ? { id: answered.id } : {}) }, why: `${answered.name} is answering them about it.` } });
  return decide(ctx, by, owed);
}

export { serviceOf };
