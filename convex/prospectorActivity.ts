/**
 * Prospector's Activity page: what it did and what people did to it, newest first, from the audit trail (`events`);
 * and its weekly report of the outcomes it is measured on (docs/prospector/02-architecture.md).
 *
 * The report counts what happened, week by week: first emails sent, replies from people, qualified positive replies,
 * handoffs to Sales and walkthroughs Sales booked. Revenue is Sales' and is not here. "Sourced by Prospector" is
 * where an account came from, never a claim that Prospector caused the sale.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { companyQuery } from "./lib/builders";
import type { EventData } from "./lib/events";
import { walkthroughsBooked } from "./lib/prospector/outcomes";
import { settingsOf } from "./lib/prospector/settings";
import { REPLY_WORDS, type ReplyCategory } from "./lib/prospector/spec";
import { OUTCOME_WORDS, type TouchOutcome } from "./lib/prospector/touches";
import { agentStage, STAGE_WORDS as SALES_STAGE_WORDS } from "./lib/sales/agentOpportunity";

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
const SCAN = 1500;
const SHOWN = 80;

type Words = (name: string | null, data: EventData) => string;
const named = (name: string | null) => name ?? "A business";
const touchWords = (outcome: EventData[string]) => (typeof outcome === "string" && outcome in OUTCOME_WORDS ? `: ${OUTCOME_WORDS[outcome as TouchOutcome].toLowerCase()}` : "");

/** Prospector's events, in words. Anything not listed here isn't shown. */
const WORDS: Record<string, Words> = {
  "prospector.onboarding_started": () => "Prospector's setup was opened.",
  "prospector.confirmed": () => "Prospector was set up: targets, outreach and the monthly limit confirmed.",
  "prospector.strategy_changed": () => "The strategy was changed.",
  "prospector.batch_requested": () => "A research batch was started.",
  "prospector.batch_finished": () => "A research batch finished.",
  "prospector.list_imported": () => "A list of businesses was uploaded.",
  "prospector.watch_on": () => "A watch was turned on.",
  "prospector.watch_off": () => "A watch was turned off.",
  "prospector.watch_found": () => "A watch found something new. It waits in Accounts, Spotted.",
  "prospector.spotted_added": (name) => `${named(name)} was added from a watch.`,
  "prospector.business_saved": (name) => `${named(name)} was saved.`,
  "prospector.business_unsaved": () => "A saved business was taken back.",
  "prospector.account_set_aside": (name) => `${named(name)} was set aside.`,
  "prospector.account_taken_up": (name) => `${named(name)} was taken up again.`,
  "prospector.lookup_requested": (name, data) => `Your team asked Prospector to find a contact at ${named(name)}${typeof data.credits === "number" ? `, for up to ${data.credits} credits` : ""}.`,
  "prospector.notice_tracked": () => "A public cleaning contract is being followed.",
  "prospector.notice_dismissed": () => "A public cleaning contract was dismissed.",
  "prospector.campaign_created": () => "A campaign was started.",
  "prospector.walkthrough_hours_saved": () => "Walkthrough hours were saved.",
  "prospector.campaign_search_started": () => "A search for a campaign was started.",
  "prospector.campaign_email_edited": () => "A campaign's email was edited.",
  "prospector.campaign_launched": () => "A campaign was approved and started.",
  "prospector.campaign_paused": () => "A campaign was paused.",
  "prospector.campaign_resumed": () => "A campaign was resumed.",
  "prospector.campaign_archived": () => "A campaign was archived.",
  "prospector.quote_requested": () => "A business asked for a quote from Prospector's email.",
  "prospector.walkthrough_booked": () => "A business booked a walkthrough from Prospector's email.",
  "prospector.walkthrough_requested": () => "A business asked for a walkthrough from Prospector's email.",
  "prospector.walkthrough_cancelled": () => "A walkthrough booked from Prospector's email was cancelled.",
  "prospector.walkthrough_rescheduled": () => "A walkthrough booked from Prospector's email was moved.",
  "prospector.request_needs_attention": () => "A request from Prospector's email needs a person.",
  "prospector.provider_connect_started": () => "Connecting a data source was started.",
  "prospector.provider_connected": () => "A data source was connected.",
  "prospector.provider_disconnected": () => "A data source was disconnected.",
  "prospector.outreach_paused": () => "New outreach was paused.",
  "prospector.outreach_resumed": () => "New outreach was resumed.",
  "prospector.first_email_approved": (name) => `The first email to ${named(name)} was approved.`,
  "prospector.follow_up_approved": (name) => `A follow-up to ${named(name)} was approved.`,
  "prospector.first_email_declined": (name) => `A first email to ${named(name)} was declined.`,
  "prospector.first_email_edited": (name) => `The Owner edited the first email to ${named(name)} while reviewing it.`,
  "prospector.first_email_reviewed": () => "The Owner approved Prospector's first email; the rest go within your limits.",
  "prospector.email_sent": (name, data) => (Number(data.step ?? 1) > 1 ? `Follow-up sent to ${named(name)}.` : `First email sent to ${named(name)}.`),
  "prospector.email_failed": (name) => `An email to ${named(name)} couldn't be sent.`,
  "prospector.email_unconfirmed": (name) => `An email to ${named(name)} may not have gone; Prospector won't send it again.`,
  "prospector.email_bounced": (name) => `The email to ${named(name)} bounced.`,
  "prospector.reply_received": (name, data) => `${named(name)} replied${typeof data.category === "string" && data.category in REPLY_WORDS ? `: ${REPLY_WORDS[data.category as ReplyCategory].toLowerCase()}` : ""}.`,
  "prospector.qualified_reply": (name) => `${named(name)}: a qualified positive reply.`,
  "prospector.answer_prepared": (name) => `An answer to ${named(name)} was written.`,
  "prospector.answer_approved": (name) => `The answer to ${named(name)} was approved.`,
  "prospector.answer_declined": (name) => `The answer to ${named(name)} was declined.`,
  "prospector.answer_sent": (name) => `Answered ${named(name)}.`,
  "prospector.called": (name, data) => `Your team called ${named(name)}${touchWords(data.outcome)}.`,
  "prospector.visited": (name, data) => `Your team visited ${named(name)}${touchWords(data.outcome)}.`,
  "prospector.trip_planned": () => "Your team chose the stops for a trip.",
  "prospector.handed_off": (name) => `${named(name)} was handed to Sales.`,
  "prospector.needs_person": (name) => `${named(name)}: a reply needs a person to decide what happens next.`,
  "prospector.thread_stopped": (name) => `Outreach to ${named(name)} ended.`,
  "prospector.opted_out": (name) => `${named(name)} asked not to be contacted.`,
  "prospector.account_paused": (name) => `Prospector was paused for ${named(name)}.`,
  "prospector.account_resumed": (name) => `Prospector was resumed for ${named(name)}.`,
  "prospector.account_excluded": (name) => `${named(name)} was put on the do-not-contact list.`,
  "prospector.referral_accepted": (name) => `Prospector was asked to write to the person ${named(name)} pointed to.`,
};

async function organizationOf(ctx: QueryCtx, subject: Doc<"events">["subject"]): Promise<Doc<"prospectorOrganizations"> | null> {
  switch (subject.table) {
    case "prospectorOrganizations":
      return ctx.db.get(subject.id);
    case "prospectorSequences": {
      const sequence = await ctx.db.get(subject.id);
      return sequence ? ctx.db.get(sequence.organizationId) : null;
    }
    case "prospectorMessages": {
      const message = await ctx.db.get(subject.id);
      return message ? ctx.db.get(message.organizationId) : null;
    }
    default:
      return null;
  }
}

/** How far one account's feed reads: its own events, then its newest threads and their newest emails. */
const ACCOUNT = { own: 200, sequences: 10, perSequence: 40, messages: 15, perMessage: 5 } as const;

/**
 * One account's events. Most of what happens to an account is recorded on its thread (`prospectorSequences`:
 * approved, declined, opted out, ended) or on an email (`prospectorMessages`: sent, failed, replied), not on the
 * account itself, so those are read too, by subject. Every read is bounded; the newest threads and emails come first.
 */
async function accountEvents(ctx: QueryCtx, companyId: Id<"companies">, organizationId: Id<"prospectorOrganizations">): Promise<Doc<"events">[]> {
  const org = await ctx.db.get(organizationId);
  if (!org || org.companyId !== companyId) return [];
  const about = (subjectId: string, n: number) =>
    ctx.db
      .query("events")
      .withIndex("by_company_subject_at", (q) => q.eq("companyId", companyId).eq("subjectId", subjectId))
      .order("desc")
      .take(n);
  const found = [...(await about(org._id, ACCOUNT.own))];
  const sequences = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .order("desc")
    .take(ACCOUNT.sequences);
  for (const sequence of sequences) {
    if (sequence.companyId !== companyId) continue;
    found.push(...(await about(sequence._id, ACCOUNT.perSequence)));
    const messages = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
      .order("desc")
      .take(ACCOUNT.messages);
    for (const message of messages) {
      if (message.companyId !== companyId) continue;
      found.push(...(await about(message._id, ACCOUNT.perMessage)));
    }
  }
  return found.sort((a, b) => b.at - a.at);
}

async function actorWords(ctx: QueryCtx, actor: Doc<"events">["actor"], names: Map<string, string>): Promise<string> {
  if (actor.kind === "agent") return actor.agent === "prospector" ? "Prospector" : "Another agent";
  if (actor.kind === "member") {
    if (!names.has(actor.memberId)) names.set(actor.memberId, (await ctx.db.get(actor.memberId))?.name ?? "Your team");
    return names.get(actor.memberId)!;
  }
  if (actor.kind === "system") return "Selestial";
  return "Someone outside";
}

export const activity = companyQuery({
  args: { organizationId: v.optional(v.id("prospectorOrganizations")) },
  handler: async (ctx, args) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) return { started: false as const };
    const scanned = args.organizationId
      ? await accountEvents(ctx, ctx.companyId, args.organizationId)
      : await ctx.db
          .query("events")
          .withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId))
          .order("desc")
          .take(SCAN);
    const ours = scanned.filter((event) => event.type in WORDS).slice(0, SHOWN);
    const names = new Map<string, string>();
    const rows = [];
    for (const event of ours) {
      const org = await organizationOf(ctx, event.subject);
      const usable = org && org.companyId === ctx.companyId ? org : null;
      rows.push({
        id: event._id,
        type: event.type,
        at: event.at,
        who: await actorWords(ctx, event.actor, names),
        words: WORDS[event.type]!(usable?.name ?? null, event.data ?? {}),
        organizationId: usable?._id ?? null,
      });
    }
    return { started: true as const, rows, partial: !args.organizationId && scanned.length >= SCAN };
  },
});

const PEOPLE: readonly ReplyCategory[] = ["interested", "more_info", "pricing", "walkthrough", "referral", "not_now", "not_interested", "unsubscribe", "needs_review", "has_provider", "renewal_later", "wrong_contact", "complaint"];

/** The start of the week (Monday, 00:00 UTC) that `at` falls in. */
function weekOf(at: number): number {
  const day = new Date(at);
  const monday = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) - ((day.getUTCDay() + 6) % 7) * DAY;
  return monday;
}

export const report = companyQuery({
  args: { weeks: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings || settings.status !== "active") return { started: false as const };
    const weeks = Math.min(12, Math.max(1, Math.round(args.weeks ?? 8)));
    const now = Date.now();
    const thisWeek = weekOf(now);
    const from = thisWeek - (weeks - 1) * WEEK;
    const sent = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_company_sent", (q) => q.eq("companyId", ctx.companyId).gte("sentAt", from))
      .take(5000);
    const received = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", from))
      .take(5000);
    const orgs = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(2000);
    const walkthroughs = await walkthroughsBooked(ctx, ctx.companyId, orgs);

    const rows = Array.from({ length: weeks }, (_, i) => ({ weekOf: from + i * WEEK, firstEmails: 0, followUps: 0, replies: 0, qualified: 0, handedOff: 0, walkthroughs: 0 }));
    const at = (time: number | undefined) => (time === undefined || time < from ? null : (rows[Math.floor((weekOf(time) - from) / WEEK)] ?? null));
    for (const m of sent) {
      if (m.direction !== "out" || (m.state !== "sent" && m.state !== "unconfirmed")) continue;
      const row = at(m.sentAt);
      if (!row) continue;
      if (m.kind === "first") row.firstEmails += 1;
      else if (m.kind === "follow_up") row.followUps += 1;
    }
    for (const m of received) {
      if (m.direction !== "in" || !m.category || !PEOPLE.includes(m.category)) continue;
      const row = at(m.receivedAt ?? m.createdAt);
      if (row) row.replies += 1;
    }
    for (const org of orgs) {
      const q = at(org.qualifiedAt);
      if (q) q.qualified += 1;
      const h = at(org.handedOffAt);
      if (h) h.handedOff += 1;
    }
    for (const booked of walkthroughs.booked) {
      const row = at(booked.at);
      if (row) row.walkthroughs += 1;
    }
    const total = rows.reduce((sum, row) => ({ firstEmails: sum.firstEmails + row.firstEmails, followUps: sum.followUps + row.followUps, replies: sum.replies + row.replies, qualified: sum.qualified + row.qualified, handedOff: sum.handedOff + row.handedOff, walkthroughs: sum.walkthroughs + row.walkthroughs }), { firstEmails: 0, followUps: 0, replies: 0, qualified: 0, handedOff: 0, walkthroughs: 0 });
    return {
      started: true as const,
      weeks: rows,
      total,
      // Shown with their counts, never alone: a rate over a handful of emails says little.
      rates: {
        reply: total.firstEmails ? { of: total.firstEmails, count: total.replies } : null,
        qualified: total.firstEmails ? { of: total.firstEmails, count: total.qualified } : null,
      },
      capped: sent.length >= 5000 || received.length >= 5000 || orgs.length >= 2000,
      sourcedBy: await sourcedBy(ctx, orgs),
    };
  },
});

/** Accounts Prospector sourced that Sales now has, and where each stands. Where it came from, not what caused it. */
async function sourcedBy(ctx: QueryCtx, orgs: Doc<"prospectorOrganizations">[]) {
  const out: { organizationId: Id<"prospectorOrganizations">; name: string; handedOffAt: number; opportunityId: Id<"salesOpportunities">; stage: string; stageWords: string }[] = [];
  for (const org of orgs) {
    if (!org.opportunityId || org.handedOffAt === undefined) continue;
    const opportunity = await ctx.db.get(org.opportunityId);
    if (!opportunity || opportunity.companyId !== org.companyId) continue;
    out.push({ organizationId: org._id, name: org.name, handedOffAt: org.handedOffAt, opportunityId: opportunity._id, stage: agentStage(opportunity), stageWords: SALES_STAGE_WORDS[agentStage(opportunity)] });
    if (out.length >= 50) break;
  }
  return out.sort((a, b) => b.handedOffAt - a.handedOffAt);
}
