/**
 * The Sales pipeline: opportunities, each in one stage (new, qualifying, quoting, won, lost), with a
 * milestone inside the stage (assessment needed, proposal sent, agreement pending…), a responsible
 * person, the next action and when it is due. Prerequisites are milestones, never stages of their own.
 * People see finer stages, one set for homes and one for commercial work, read from those and from what
 * has happened to the deal (lib/sales/board.ts). Only the five are stored.
 *
 * Follow-ups here are reminders to people, never messages to customers. They stop when the customer
 * declines, accepts or asks for changes (convex/proposals.ts), and pause when a person takes the deal
 * over. A customer who asked not to be contacted is never followed up.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { companyMutation, companyQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { readOnce } from "./lib/readOnce";
import { literals } from "./lib/statuses";
import { openTask } from "./lib/taskState";
import { quiet } from "./lib/sales/quiet";
import { entryProblem, handBackConversation, setStage, takeOverConversation, view } from "./lib/sales/agentOpportunity";
import { boardOf, BOARDS, onBoard, placedAt, sinceMilestone, STAGE_OF, standing, type DealFacts, type Offer } from "./lib/sales/board";
import { MILESTONES, placeValidator, segmentValidator, STAGES, type Place } from "./lib/sales/schema";
import { cents, optionalText, text } from "./lib/text";

export const MILESTONE_WORDS: Record<(typeof MILESTONES)[number], string> = {
  assessment_needed: "Walkthrough needed",
  pricing_pending: "Pricing pending",
  quote_saved: "Quote saved",
  quote_sent: "Quote sent",
  proposal_ready: "Proposal ready",
  proposal_sent: "Proposal sent",
  changes_requested: "Changes requested",
  proposal_accepted: "Proposal accepted",
  agreement_pending: "Agreement pending",
  billing_pending: "Billing setup pending",
  ready_to_schedule: "Ready to schedule",
  booking_requested: "Booking requested",
  service_activated: "Service started",
  declined: "Declined",
  expired: "Expired",
  deferred: "Deferred",
};

type Reader = { db: QueryCtx["db"] };
type Walkthroughs = { open: Doc<"assessments">[]; done: Doc<"assessments">[] };

/** The company's walkthroughs, read once for the whole board. */
async function walkthroughsOf(ctx: Reader, companyId: Id<"companies">): Promise<Walkthroughs> {
  const inStatus = (status: "requested" | "scheduled" | "completed", most: number) =>
    ctx.db
      .query("assessments")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .order("desc")
      .take(most);
  const [requested, scheduled, done] = await Promise.all([inStatus("requested", 150), inStatus("scheduled", 150), inStatus("completed", 150)]);
  return { open: [...scheduled, ...requested], done };
}

const OFFER: Partial<Record<Doc<"proposals">["status"], Offer>> = { sent: "sent", changes_requested: "changes", accepted: "accepted", withdrawn: "withdrawn" };

/** What has happened to a deal that its stage on the board follows, and what its card says about it. */
async function factsOf(ctx: Reader, row: Doc<"salesOpportunities">, draft: Doc<"salesDrafts"> | null, walkthroughs: Walkthroughs): Promise<{ facts: DealFacts; walkthroughAt: number | null; stillNeeded: string[] }> {
  const facts: DealFacts = { segment: row.segment, stage: row.stage, milestone: row.milestone, placed: row.placed, quotedAt: row.quotedAt, acceptedAt: row.acceptedAt };
  if (row.stage === "won" || row.stage === "lost") return { facts, walkthroughAt: null, stillNeeded: [] };
  const booking = draft?.bookingId ? await ctx.db.get(draft.bookingId) : null;
  if (booking) facts.booking = booking.status === "cancelled" ? "cancelled" : "live";
  const proposal = draft?.proposalId ? await ctx.db.get(draft.proposalId) : null;
  if (proposal) facts.offer = OFFER[proposal.status];
  const setup = proposal?.setupId ? await ctx.db.get(proposal.setupId) : null;
  const agreement = setup?.agreementId ? await ctx.db.get(setup.agreementId) : null;
  facts.signed = agreement?.workflow === "signed";
  const waiting = setup ? setup.sites.filter((site) => !site.activatedAt && site.schedule !== "not_needed") : [];
  // One a prospect booked from an email has no workspace yet: it is known by its client.
  const theirs = (visit: Doc<"assessments">) => (visit.draftId ? visit.draftId === draft?._id : visit.customerId === row.customerId && visit.createdAt >= row.createdAt);
  const open = walkthroughs.open.filter(theirs);
  if (open.length || walkthroughs.done.some(theirs)) facts.walkthrough = open.length ? "open" : "done";
  const times = open.map((visit) => visit.scheduledAt).filter((at) => at !== undefined);
  return {
    facts,
    walkthroughAt: times.length ? Math.min(...times) : null,
    /** Signed, and what still stands between them and the first shift. */
    stillNeeded: facts.signed && setup ? [setup.billing === "done" ? null : "billing", waiting.some((site) => site.access !== "done" && site.access !== "not_needed") ? "access" : null, waiting.length ? "a first day" : null].filter((need) => need !== null) : [],
  };
}

const draftOf = (ctx: Reader, row: Doc<"salesOpportunities">) =>
  ctx.db
    .query("salesDrafts")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", row.companyId).eq("opportunityId", row._id))
    .order("desc")
    .first();

async function describe(ctx: Reader, row: Doc<"salesOpportunities">, walkthroughs: Walkthroughs) {
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const owner = row.ownerMemberId ? await ctx.db.get(row.ownerMemberId) : null;
  const draft = await draftOf(ctx, row);
  const { facts, walkthroughAt, stillNeeded } = await factsOf(ctx, row, draft, walkthroughs);
  const stands = standing(facts);
  return {
    _id: row._id,
    title: row.title,
    segment: row.segment,
    stage: row.stage,
    /** Where it stands on its board, why a person can't move it (null: they can), and whether a person put it there. */
    place: stands.place,
    held: stands.held,
    byHand: stands.byHand,
    walkthroughAt,
    stillNeeded,
    milestone: row.milestone ?? null,
    milestoneWords: sinceMilestone(facts) ?? (row.milestone ? MILESTONE_WORDS[row.milestone] : null),
    customer: customer?.name ?? null,
    owner: owner?.name ?? null,
    nextAction: row.nextAction ?? null,
    nextActionAt: row.nextActionAt ?? null,
    estimateCents: row.estimateCents ?? null,
    followUps: row.followUps,
    source: row.source ?? null,
    draftId: draft?._id ?? null,
    /** The Sales agent works this deal: it came in as an inquiry. */
    agent: row.intake !== undefined,
    /** Who owes the next step on a deal the agent works. */
    nextBy: row.nextBy ?? null,
    updatedAt: row.updatedAt,
  };
}

/** The most deals under way, and finished ones, the board shows. What each costs to read is bounded by what one call may look up. */
const UNDER_WAY = 500;
const FINISHED = 300;

/**
 * Every deal under way, however long since it last changed, and the newest finished ones. Read together by when they
 * changed, a deal waiting on a client left the board as soon as enough others were won, lost or came in.
 */
async function boardRows(ctx: Reader, companyId: Id<"companies">) {
  const inStages = async (stages: readonly Doc<"salesOpportunities">["stage"][], most: number) => {
    const found = await Promise.all(
      stages.map((stage) =>
        ctx.db
          .query("salesOpportunities")
          .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
          .order("desc")
          .take(most + 1),
      ),
    );
    const rows = found.flat().sort((a, b) => b.updatedAt - a.updatedAt);
    return { rows: rows.slice(0, most), more: rows.length > most };
  };
  const [underWay, finished] = await Promise.all([inStages(["new", "qualifying", "quoting"], UNDER_WAY), inStages(["won", "lost"], FINISHED)]);
  return { rows: [...underWay.rows, ...finished.rows].sort((a, b) => b.updatedAt - a.updatedAt), more: underWay.more };
}

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const { rows, more } = await boardRows(ctx, ctx.companyId);
    const once = readOnce(ctx);
    const walkthroughs = await walkthroughsOf(ctx, ctx.companyId);
    const out = await Promise.all(rows.map((row) => describe(once, row, walkthroughs)));
    const since = Date.now() - 30 * 86_400_000;
    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId).gte("updatedAt", since))
      .take(300);
    const quotes = await ctx.db
      .query("salesQuotes")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", since))
      .take(300);
    const bookings = await ctx.db
      .query("bookings")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId).gte("createdAt", since))
      .take(300);
    return {
      opportunities: out,
      /** More deals are under way than the board shows: the ones that changed longest ago are left out. */
      more: more ? UNDER_WAY : null,
      last30: {
        quotes: quotes.length,
        proposalsSent: proposals.filter((p) => p.sentVersion > 0).length,
        proposalsAccepted: proposals.filter((p) => p.status === "accepted").length,
        bookingsConfirmed: bookings.filter((b) => b.status === "confirmed").length,
        bookingsWaiting: bookings.filter((b) => b.status === "requested" || b.status === "awaiting").length,
      },
    };
  },
});

export const create = companyMutation({
  fullPlan: true,
  args: {
    title: v.string(),
    segment: segmentValidator,
    customerId: v.optional(v.id("customers")),
    source: v.optional(v.string()),
    estimateCents: v.optional(v.number()),
    nextAction: v.optional(v.string()),
    nextActionAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (args.customerId) await owned(ctx, args.customerId);
    const now = Date.now();
    const id = await ctx.db.insert("salesOpportunities", {
      companyId: ctx.companyId,
      title: text(args.title, "Title", 160),
      segment: args.segment,
      ...(args.customerId ? { customerId: args.customerId } : {}),
      stage: "new",
      ownerMemberId: ctx.member._id,
      nextAction: optionalText(args.nextAction, "Next action", 300) ?? "Call to qualify",
      nextActionAt: args.nextActionAt ?? now + 86_400_000,
      ...(args.source ? { source: text(args.source, "Source", 80) } : {}),
      ...(args.estimateCents !== undefined ? { estimateCents: cents(args.estimateCents, "Estimate") } : {}),
      followUps: "on",
      createdBy: ctx.member._id,
      createdAt: now,
      updatedAt: now,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "opportunity.created", actor: byMember(ctx), subject: { table: "salesOpportunities", id } });
    return id;
  },
});

/** The agent's own stage behind each place a person may ask for (lib/sales/agentOpportunity.ts checks its condition). */
const AGENT_STAGE_OF = { new: "new", details: "qualifying", walkthrough: "qualifying", ready: "quote_ready", sent: "quote_sent", agreement: "booking_pending", lost: "closed_lost" } as const;
const FOLLOWS = {
  changes: "Changes means the client asked for something different in a proposal you sent. It follows their answer.",
  startup: "Start-up means the agreement is signed. It follows the signature.",
} as const;
const placeWords = (segment: Doc<"salesOpportunities">["segment"], place: Place) => BOARDS[boardOf(segment)].find((stage) => stage.id === place)?.label ?? "Lost";

export const update = companyMutation({
  fullPlan: true,
  args: {
    opportunityId: v.id("salesOpportunities"),
    stage: v.optional(literals(STAGES)),
    /** A stage of its board (lib/sales/board.ts). Finer than `stage`, which it decides. */
    place: v.optional(placeValidator),
    ownerMemberId: v.optional(v.id("members")),
    nextAction: v.optional(v.string()),
    nextActionAt: v.optional(v.union(v.number(), v.null())),
    closedReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.opportunityId);
    if (args.ownerMemberId) await owned(ctx, args.ownerMemberId);
    // Where it stands now, and whether a person may say otherwise. Asking for the place it is at changes nothing.
    const { facts } = args.place ? await factsOf(ctx, row, await draftOf(ctx, row), await walkthroughsOf(ctx, ctx.companyId)) : { facts: null };
    const stands = facts ? standing(facts) : null;
    const place = args.place && stands && args.place !== stands.place ? args.place : null;
    const stage = args.place ? (place ? STAGE_OF[place] : undefined) : args.stage;
    if (stage === "lost" && stage !== row.stage && !args.closedReason?.trim()) throw userError("Say why the deal was lost.");
    const closing = stage === "lost" || stage === "won";
    if (place) {
      const kind = boardOf(row.segment);
      if (!onBoard(kind, place)) throw userError(`The ${kind} pipeline has no such stage.`);
      if (stands?.held && !closing) throw userError(stands.held);
    }
    // A deal the agent works: closing it by hand also ends the agent's reminders and drafts.
    const agentDeal = row.intake ? view(row) : null;
    // A deal the agent works keeps the agent's stage rules whoever moves the card: Won follows a confirmed
    // booking and nothing else, and a stage is entered only when its condition holds.
    let moved = false;
    if (agentDeal && stage && (place || stage !== row.stage)) {
      if (stage === "won") throw userError("Won means the booking is confirmed. Confirm the booking from the deal, and the stage follows.");
      if (place === "changes" || place === "startup") throw userError(FOLLOWS[place]);
      const to = place ? AGENT_STAGE_OF[place as keyof typeof AGENT_STAGE_OF] : stage === "lost" ? "closed_lost" : stage === "quoting" ? "quote_ready" : stage;
      const problem = await entryProblem(ctx, agentDeal, to);
      if (problem) throw userError(problem);
      if (closing) await quiet(ctx, agentDeal, "A person closed the deal.", byMember(ctx));
      await setStage(ctx, agentDeal, to, byMember(ctx), to === "closed_lost" ? { reason: "other", note: args.closedReason?.trim().slice(0, 300) } : {});
      moved = true;
    } else if (agentDeal && closing) await quiet(ctx, agentDeal, "A person closed the deal.", byMember(ctx));
    // Kept only while nothing on record says where it is, and apart from the milestones other parts of Selestial act on.
    const after = place && facts ? { ...facts, milestone: agentDeal ? (await ctx.db.get(row._id))?.milestone : facts.milestone } : null;
    await ctx.db.patch(row._id, {
      ...(stage && !moved ? { stage } : {}),
      ...(after && place ? { placed: closing ? undefined : placedAt(after, place) } : {}),
      ...(args.ownerMemberId ? { ownerMemberId: args.ownerMemberId } : {}),
      ...(args.nextAction !== undefined ? { nextAction: optionalText(args.nextAction, "Next action", 300) } : {}),
      ...(args.nextActionAt !== undefined ? { nextActionAt: args.nextActionAt ?? undefined } : {}),
      ...(args.closedReason ? { closedReason: text(args.closedReason, "Reason", 300) } : {}),
      ...(closing ? { followUps: "stopped" as const } : {}),
      updatedAt: Date.now(),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "opportunity.updated", actor: byMember(ctx), subject: { table: "salesOpportunities", id: row._id }, data: { stage: stage ?? row.stage, ...(place ? { place: placeWords(row.segment, place) } : {}) } });
    return null;
  },
});

/** A person takes the deal over: they own it and automatic reminders pause until they hand it back. */
export const takeOver = companyMutation({
  fullPlan: true,
  args: { opportunityId: v.id("salesOpportunities"), resume: v.boolean() },
  handler: async (ctx, args) => {
    const row = await owned(ctx, args.opportunityId);
    if (row.followUps === "stopped") throw userError("This deal is closed.");
    // A deal the Sales agent works: taking it over also stops the agent's reminders and drafts, and handing it back wakes the agent.
    const agent = row.intake ? view(row) : null;
    if (agent) {
      if (args.resume) await handBackConversation(ctx, agent, ctx.member);
      else await takeOverConversation(ctx, agent, ctx.member);
      return null;
    }
    await ctx.db.patch(row._id, { ownerMemberId: ctx.member._id, followUps: args.resume ? "on" : "paused", updatedAt: Date.now() });
    return null;
  },
});

/**
 * Opens a reminder task for each deal whose next action is due. Never messages the customer.
 *
 * Platform review P5-004: the Sales agent's own deals sit in the same list and are skipped here without leaving it,
 * so the list is read a page at a time to the end (later pages as their own steps), not just its first 100. And
 * only a set due time counts: a deal whose reminder already went has none, and was reminded again on every sweep.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const page = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_followup_due", (q) => q.eq("followUps", "on").gte("nextActionAt", 0).lte("nextActionAt", now))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.pipeline.sweep, { cursor: page.continueCursor, now });
    for (const row of page.page) {
      // A deal the Sales agent works keeps its own task and its own customer reminders (convex/lib/sales/agent.ts).
      if (row.intake && row.nextBy !== "owner") continue;
      if (row.stage === "won" || row.stage === "lost") {
        await ctx.db.patch(row._id, { followUps: "stopped" });
        continue;
      }
      // A customer who asked not to be contacted is not followed up.
      const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
      const suppressed = customer?.email
        ? await ctx.db
            .query("suppressions")
            .withIndex("by_company_channel_address", (q) => q.eq("companyId", row.companyId).eq("channel", "email").eq("address", customer.email!.toLowerCase()))
            .first()
        : null;
      if (suppressed) {
        await ctx.db.patch(row._id, { followUps: "stopped", nextAction: "The customer asked not to be contacted." });
        continue;
      }
      await openTask(ctx, {
        companyId: row.companyId,
        agent: "sales",
        title: `Follow up: ${row.title}`,
        nextAction: row.nextAction ?? "Contact the customer about their quote or proposal.",
        dueAt: row.nextActionAt ?? now,
        completionCondition: "The next action is done and a new one is set, or the deal is closed.",
        ...(row.customerId ? { about: { table: "customers" as const, id: row.customerId } } : {}),
        key: `followup:${row._id}:${row.nextActionAt ?? 0}`,
        actor: { kind: "system" },
      });
      // One reminder per due time: the next comes when a person sets the next action.
      await ctx.db.patch(row._id, { nextActionAt: undefined });
    }
    return null;
  },
});
