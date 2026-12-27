/**
 * What a person could ask first on a new chat (docs/chat/03-one-chat.md, "First questions"). Every one is written from
 * the company's records as they are now: the quote that went out six days ago, the visit nobody has, the invoice that is
 * late. When a record is settled its question goes away by itself. An agent with nothing on is asked about the company's
 * own services, or how it would begin.
 *
 * They read only what this person may already open, name at most one record each, and are only words: choosing one fills
 * the message box and sends nothing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { mayUse } from "../../agents/chat/start";
import { visitsBetween } from "../../overview";
import { memberMayUse } from "../areas";
import type { MemberAccess } from "../builders";
import { invoiceState } from "../finance/invoiceState";
import { maySee } from "../quality/cases";
import { isManager } from "../roles";
import type { Agent } from "../statuses";
import { addLocalDays, startOfLocalDay, when } from "../time";
import { SELESTIAL, type Recipient } from "./links";

type Ctx = QueryCtx & MemberAccess;

export const OPENERS_MAX = 4;
const DAY = 24 * 60 * 60 * 1000;
const AHEAD_DAYS = 7;
/** Enough to find the most pressing record. A count that reaches it is written "100+". */
const CAP = 100;

/** The parts of the business a page can put first. */
export const TOPICS = ["approvals", "dispatch", "finance", "customer-care", "sales", "quality", "retention", "recruiter", "marketing", "prospector", "services"] as const;
export type Topic = (typeof TOPICS)[number];

const many = (count: number) => (count >= CAP ? `${CAP}+` : String(count));
const clip = (words: string, max = 48) => {
  const flat = words.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};
const possessive = (name: string) => `${name}${/s$/i.test(name) ? "'" : "'s"}`;
/** "yesterday", "6 days ago", or nothing for today: how long someone has waited. */
const ago = (at: number, asOf: number) => {
  const days = Math.floor((asOf - at) / DAY);
  return days < 1 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

async function clientName(ctx: Ctx, id: Id<"customers"> | undefined): Promise<string | null> {
  const row = id ? await ctx.db.get(id) : null;
  return row && row.companyId === ctx.companyId ? clip(row.name, 32) : null;
}

async function activeServices(ctx: Ctx) {
  return ctx.db.query("services").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).take(20);
}

// ── What each part of the business has on now, most pressing first ───────────────────────────────

async function approvals(ctx: Ctx, _asOf: number, agent?: Agent): Promise<string[]> {
  // The queue is Owners' and Managers'.
  if (!isManager(ctx.role)) return [];
  const rows = await ctx.db.query("approvals").withIndex("by_company_status_decideBy", (q) => q.eq("companyId", ctx.companyId).eq("status", "pending")).take(CAP);
  const waiting = rows.filter((row) => mayUse(ctx, row.agent) && (!agent || row.agent === agent));
  if (!waiting.length) return [];
  const whose = agent ? "you need from me" : "waiting on me";
  return [waiting.length === 1 ? `Explain the approval ${whose}.` : `Walk me through the ${many(waiting.length)} approvals ${whose}.`];
}

async function dispatch(ctx: Ctx, asOf: number): Promise<string[]> {
  const zone = ctx.company.timezone;
  const visits = (await visitsBetween(ctx, asOf, asOf + AHEAD_DAYS * DAY)).filter((visit) => visit.state !== "cancelled" && visit.state !== "completed");
  const uncovered = visits.filter((visit) => visit.state === "needs_coverage" || visit.state === "partly_staffed");
  const unanswered = visits.filter((visit) => visit.state === "awaiting_acceptance");
  const out: string[] = [];
  if (uncovered.length) out.push(`Who can cover ${possessive(clip(uncovered[0].customer, 32))} visit ${when(uncovered[0].startsAt, asOf, zone)}?`);
  if (uncovered.length > 1) out.push(`Which of the ${uncovered.length} visits without a full crew should we fill first?`);
  if (unanswered.length) out.push(unanswered.length === 1 ? `Has anyone answered the offer for ${possessive(clip(unanswered[0].customer, 32))} visit?` : `Who hasn't answered yet for the ${unanswered.length} visits we offered?`);
  const tomorrow = addLocalDays(startOfLocalDay(asOf, zone), 1, zone);
  const next = visits.filter((visit) => visit.startsAt >= tomorrow && visit.startsAt < addLocalDays(tomorrow, 1, zone));
  if (next.length) out.push(next.length === 1 ? `Is everything ready for ${possessive(clip(next[0].customer, 32))} visit tomorrow?` : `Walk me through tomorrow's ${next.length} visits.`);
  return out;
}

async function finance(ctx: Ctx, asOf: number): Promise<string[]> {
  // What customers owe is read in chat by the Owner alone (financeTools.ts).
  if (ctx.role !== "owner" || !memberMayUse(ctx.member, ctx.role, "finance")) return [];
  const due = await ctx.db.query("invoices").withIndex("by_company_due", (q) => q.eq("companyId", ctx.companyId).eq("status", "open").gt("dueAt", 0).lt("dueAt", asOf)).take(CAP);
  const late = due.filter((invoice) => invoice.totals.balanceCents > 0 && invoiceState(invoice, asOf) === "overdue");
  if (!late.length) return [];
  const name = await clientName(ctx, late[0].customerId);
  const first = name ? [`What's happening with ${possessive(name)} overdue invoice?`] : [];
  return late.length === 1 ? first : [`Which of the ${many(late.length)} overdue invoices should I chase first?`, ...first];
}

async function care(ctx: Ctx, asOf: number): Promise<string[]> {
  const read = (status: "waiting_owner" | "new" | "in_progress" | "waiting_team") => ctx.db.query("careRequests").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(CAP);
  const [mine, fresh, going, team] = await Promise.all([read("waiting_owner"), read("new"), read("in_progress"), read("waiting_team")]);
  const open = [...mine, ...fresh, ...going, ...team];
  const out: string[] = [];
  const first = mine.find((row) => row.urgency === "urgent") ?? mine[0];
  const name = first ? await clientName(ctx, first.customerId) : null;
  if (name) out.push(`What does ${possessive(name)} request need from me?`);
  const promised = open.filter((row) => row.promised && row.promised.by < asOf).length;
  if (promised) out.push(promised === 1 ? "Which client is still waiting on an update we promised?" : `Which ${promised} clients are waiting on updates we promised?`);
  if (open.length > 1) out.push(`Which of the ${many(open.length)} open client requests comes first?`);
  else if (open.length === 1 && !name) {
    const only = await clientName(ctx, open[0].customerId);
    if (only) out.push(`Where does ${possessive(only)} request stand?`);
  }
  return out;
}

async function sales(ctx: Ctx, asOf: number): Promise<string[]> {
  const out: string[] = [];
  const quotes = await ctx.db.query("salesQuotes").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(CAP);
  const unanswered = quotes.filter((quote) => quote.status === "sent" && quote.expiresAt > asOf && quote.sentAt !== undefined && quote.sentAt < asOf - DAY).sort((a, b) => a.sentAt! - b.sentAt!);
  const name = unanswered.length ? await clientName(ctx, unanswered[0].customerId) : null;
  if (name) out.push(`Draft a follow-up to ${name} on the quote we sent ${ago(unanswered[0].sentAt!, asOf)}.`);
  const fresh = await ctx.db.query("salesOpportunities").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", "new")).take(CAP);
  if (fresh.length) out.push(fresh.length === 1 ? `What's the next step with ${clip(fresh[0].title)}?` : `Which of the ${many(fresh.length)} new inquiries should I answer first?`);
  if (unanswered.length > 1) out.push(`Which of the ${unanswered.length} quotes without an answer is most likely to book?`);
  const talking = await ctx.db.query("salesOpportunities").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", "qualifying")).take(CAP);
  if (talking.length) out.push(talking.length === 1 ? `What do we still need to know about ${clip(talking[0].title)}?` : `What's missing on the ${many(talking.length)} inquiries we're still working?`);
  return out;
}

async function quality(ctx: Ctx): Promise<string[]> {
  const out: string[] = [];
  const viewer = { role: ctx.role, memberId: ctx.member._id };
  // A restricted case is never hinted at, by a name or by a count.
  const cases = (await ctx.db.query("qualityCases").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", "needs_decision")).take(CAP)).filter((row) => maySee(row, viewer));
  if (cases.length) out.push(cases.length === 1 ? "Explain the quality case that needs my decision." : `Walk me through the ${many(cases.length)} quality cases that need my decision.`);
  const read = (status: "needs_decision" | "waiting_on_evidence") => ctx.db.query("qualityReviews").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(CAP);
  const [decide, missing] = await Promise.all([read("needs_decision"), read("waiting_on_evidence")]);
  if (decide.length) out.push(decide.length === 1 ? "What did you find on the visit waiting for my review?" : `Which of the ${many(decide.length)} visits waiting for my review comes first?`);
  if (missing.length) out.push(missing.length === 1 ? "What's still missing from the visit you're checking?" : `What's still missing from the ${many(missing.length)} visits you're checking?`);
  return out;
}

async function retention(ctx: Ctx): Promise<string[]> {
  const read = (status: "needs_attention" | "needs_context" | "waiting_on_customer") => ctx.db.query("retentionCases").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(CAP);
  const [attention, context, waiting] = await Promise.all([read("needs_attention"), read("needs_context"), read("waiting_on_customer")]);
  const mine = [...attention, ...context].sort((a, b) => a.dueAt - b.dueAt);
  const out: string[] = [];
  const name = mine.length ? await clientName(ctx, mine[0].customerId) : null;
  if (name) out.push(`What does ${name} need from us?`);
  if (mine.length > 1) out.push(`Which of the ${many(mine.length)} clients who need attention should I call first?`);
  if (waiting.length) out.push(waiting.length === 1 ? "Which client haven't we heard back from?" : `Which of the ${many(waiting.length)} clients we wrote to should we try again?`);
  return out;
}

async function recruiter(ctx: Ctx): Promise<string[]> {
  if (!mayUse(ctx, "recruiter")) return [];
  const read = (stage: Doc<"applications">["stage"]) => ctx.db.query("applications").withIndex("by_company_stage", (q) => q.eq("companyId", ctx.companyId).eq("stage", stage)).take(CAP);
  const [submitted, screening, interview, deciding, invited, started] = await Promise.all((["application_submitted", "screening", "interview", "decision_pending", "invited", "application_started"] as const).map(read));
  const out: string[] = [];
  const nameOf = async (row: Doc<"applications">) => {
    const applicant = await ctx.db.get(row.applicantId);
    return applicant?.name && applicant.companyId === ctx.companyId ? clip(applicant.name, 32) : null;
  };
  if (deciding.length) {
    const name = await nameOf(deciding[0]);
    out.push(deciding.length === 1 && name ? `Should we make ${name} an offer?` : `Compare the ${many(deciding.length)} applicants waiting on a decision.`);
  }
  if (interview.length) {
    const name = await nameOf(interview[0]);
    if (name) out.push(`Prepare interview questions for ${name}.`);
  }
  const unread = [...submitted, ...screening];
  if (unread.length) out.push(unread.length === 1 ? "What do you think of the newest application?" : `Which of the ${many(unread.length)} new applications looks strongest?`);
  const owing = invited.length + started.length;
  if (owing) out.push(owing === 1 ? "Who hasn't finished their application?" : `Which of the ${many(owing)} people we invited still owe us an application?`);
  return out;
}

async function marketing(ctx: Ctx): Promise<string[]> {
  const read = (state: "launched" | "approved" | "draft" | "in_review") => ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state)).order("desc").take(20);
  const [running, approved, draft, review] = await Promise.all([read("launched"), read("approved"), read("draft"), read("in_review")]);
  const out: string[] = [];
  if (running.length) out.push(`How is “${clip(running[0].name)}” doing?`);
  if (approved.length) out.push(`What's left before “${clip(approved[0].name)}” can launch?`);
  const unfinished = review[0] ?? draft[0];
  if (unfinished) out.push(`What's missing from “${clip(unfinished.name)}”?`);
  if (running.length > 1) out.push(`Which of our ${running.length} running campaigns brings in the most bookings?`);
  return out;
}

async function prospector(ctx: Ctx): Promise<string[]> {
  const recent = await ctx.db.query("prospectorOrganizations").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(CAP);
  const on = (stage: Doc<"prospectorOrganizations">["stage"]) => recent.filter((row) => row.stage === stage);
  const [replied, contacted, ready] = [on("replied"), on("contacted"), on("ready")];
  const suitable = [...on("suitable"), ...on("researched")];
  const out: string[] = [];
  if (replied.length) out.push(`What did ${clip(replied[0].name)} say?`);
  if (ready.length) out.push(ready.length === 1 ? `Why is ${clip(ready[0].name)} a good fit?` : `Which of the ${many(ready.length)} accounts ready to contact fits us best?`);
  if (suitable.length) out.push(`What do we know about ${clip(suitable[0].name)}?`);
  if (contacted.length) out.push(contacted.length === 1 ? `Has ${clip(contacted[0].name)} answered us?` : `Which of the ${many(contacted.length)} accounts we wrote to haven't answered?`);
  return out;
}

async function services(ctx: Ctx): Promise<string[]> {
  const active = await activeServices(ctx);
  if (!active.length) return ["Draft our first service from what you know about the business."];
  const newest = [...active].sort((a, b) => (b.publishedAt ?? b.createdAt) - (a.publishedAt ?? a.createdAt));
  const out = [`What does ${clip(newest[0].name, 40)} leave us after labor and supplies?`];
  if (newest.length > 1) out.push(`Compare our prices for ${clip(newest[0].name, 28)} and ${clip(newest[1].name, 28)}.`);
  return out;
}

const READ: Record<Topic, (ctx: Ctx, asOf: number) => Promise<string[]>> = { approvals, dispatch, finance, "customer-care": care, sales, quality, retention, recruiter, marketing, prospector, services };

/** With nothing on, something worth asking that is true of an empty record, about the company's own service when it has one. */
async function quiet(ctx: Ctx, agent: Agent): Promise<string[]> {
  const service = (await activeServices(ctx))[0];
  const named = service ? clip(service.name, 40) : null;
  switch (agent) {
    case "sales":
      return ["What will you do with the next inquiry that comes in?", ...(named ? [`Help me price ${named} for a new client.`] : [])];
    case "dispatch":
      return ["What do you need from me before you can staff a visit?"];
    case "quality":
      return [named ? `Draft a quality standard for ${named}.` : "What will you check after a visit?"];
    case "retention":
      return ["How will you know a client is slipping away?"];
    case "customer-care":
      return ["What will you handle when a client writes to us?"];
    case "marketing":
      return [named ? `Draft three ad headlines for ${named}.` : "What should we promote first?"];
    case "recruiter":
      return ["Draft a job post for a cleaner.", "What do you need from me to start hiring?"];
    case "prospector":
      return ["Which businesses near us would you look at first?"];
  }
}

/** Up to four first questions for this person, to this recipient. `topic` is what the page they came from is about. */
export async function openersFor(ctx: Ctx, args: { who: Recipient; topic?: Topic; asOf: number }): Promise<string[]> {
  // Someone limited to some branches can't write to anyone here, so nothing is suggested.
  if (ctx.member.scope) return [];
  if (args.who !== SELESTIAL) {
    if (!mayUse(ctx, args.who)) return [];
    const own = [...(await approvals(ctx, args.asOf, args.who)), ...(await READ[args.who](ctx, args.asOf))];
    return (own.length > 1 ? own : [...own, ...(await quiet(ctx, args.who))]).slice(0, OPENERS_MAX);
  }
  // Two from the page they were on, then the most pressing one from each part of the business until there are enough.
  const out = args.topic ? (await READ[args.topic](ctx, args.asOf)).slice(0, 2) : [];
  for (const topic of TOPICS) {
    if (out.length >= OPENERS_MAX) break;
    if (topic === args.topic) continue;
    const [first] = await READ[topic](ctx, args.asOf);
    if (first) out.push(first);
  }
  if (out.length < 2) out.push("What should I set up next, and why?");
  return out;
}
