/**
 * Bids for commercial and office sites: priced from people and hours, or task by task (lib/commercial/bid.ts).
 *
 * Owners and Managers only: a bid holds wages, costs and margins. The numbers are worked out here, whatever the browser
 * showed. Saving keeps a revision; choosing a price puts it on the proposal as the site's rate, so it goes through the
 * same approval as any rate that isn't the calculated one, and the client's copy never carries the bid.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders, type MemberAccess } from "./lib/builders";
import { bidProblems, computeBid, perVisitRate, projected, type BidInput } from "./lib/commercial/bid";
import { bidInputValidator, priceBasisValidator } from "./lib/commercial/schema";
import { commercialVerdict } from "./lib/commercial/access";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { visitsPerWeek, type Cadence } from "./lib/sales/cadence";
import type { DraftBody } from "./lib/sales/draft";
import { canonical } from "./lib/services/store";
import { formatCents } from "./lib/services/words";
import { cents, optionalText, text } from "./lib/text";

const { managerMutation, managerQuery } = entitledBuilders({ feature: "commercial_estimating" });

async function siteOf(ctx: (QueryCtx | MutationCtx) & MemberAccess, draftId: Id<"salesDrafts">, siteKey: string) {
  const draft = await owned(ctx, draftId);
  if (draft.mode !== "proposal" || (draft.segment !== "commercial" && draft.segment !== "office")) throw userError("Bids are for commercial and office proposals.");
  const site = (draft.body as DraftBody).proposal?.sites.find((s) => s.key === siteKey);
  if (!site) throw userError("That site is no longer on the proposal.");
  return { draft, site };
}

const estimates = (ctx: (QueryCtx | MutationCtx) & MemberAccess, draftId: Id<"salesDrafts">, siteKey: string) =>
  ctx.db
    .query("bidEstimates")
    .withIndex("by_company_draft", (q) => q.eq("companyId", ctx.companyId).eq("draftId", draftId).eq("siteKey", siteKey))
    .order("desc")
    .take(50);

/** A site's saved bids, newest first, worked out from their own saved numbers. */
export const list = managerQuery({
  args: { draftId: v.id("salesDrafts"), siteKey: v.string() },
  handler: async (ctx, args) => {
    const draft = await owned(ctx, args.draftId);
    const site = (draft.body as DraftBody).proposal?.sites.find((s) => s.key === args.siteKey);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_estimating");
    const rows = await estimates(ctx, draft._id, args.siteKey);
    return {
      allowed: verdict.ok,
      why: verdict.ok ? null : verdict.words,
      appliedId: site?.bidId ?? null,
      visitsPerWeek: site?.cadence ? visitsPerWeek(site.cadence as Cadence) : null,
      walkthrough: site?.walkthrough ?? null,
      bids: rows.map((row) => ({ _id: row._id, name: row.name, revision: row.revision, input: row.input, rateSource: row.rateSource ?? null, decision: row.decision ?? null, createdAt: row.createdAt, result: computeBid(row.input as BidInput) })),
    };
  },
});

/** Keeps the numbers as a new revision. Saving the same numbers and name again returns the revision already there. */
export const save = managerMutation({
  fullPlan: true,
  args: { draftId: v.id("salesDrafts"), siteKey: v.string(), name: v.string(), input: bidInputValidator, rateSource: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { draft, site } = await siteOf(ctx, args.draftId, args.siteKey);
    const problems = bidProblems(args.input as BidInput);
    if (problems.length) throw userError(problems.join(" "));
    computed(args.input as BidInput);
    const name = text(args.name, "The bid's name", 80);
    const rateSource = optionalText(args.rateSource, "Where the rates come from", 300);
    const [latest] = await estimates(ctx, draft._id, site.key);
    if (latest && latest.name === name && latest.rateSource === rateSource && canonical(latest.input) === canonical(args.input)) return { bidId: latest._id, revision: latest.revision };
    const revision = (latest?.revision ?? 0) + 1;
    const bidId = await ctx.db.insert("bidEstimates", { companyId: ctx.companyId, draftId: draft._id, siteKey: site.key, name, revision, input: args.input, ...(rateSource ? { rateSource } : {}), createdBy: ctx.member._id, createdAt: Date.now() });
    return { bidId, revision };
  },
});

function computed(input: BidInput) {
  try {
    return computeBid(input);
  } catch (caught) {
    throw userError(caught instanceof Error ? caught.message : "This bid can't be worked out.");
  }
}

/**
 * Puts a saved bid's price on the proposal: the price on direct costs, the one that covers overhead, or another with a
 * reason. The rate for a visit is the month's price over the average month's visits; crew and shift length come from
 * the bid too, so the shift is booked for the time that was priced.
 */
export const apply = managerMutation({
  fullPlan: true,
  args: { bidId: v.id("bidEstimates"), revision: v.number(), basis: priceBasisValidator, customCents: v.optional(v.number()), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const bid = await owned(ctx, args.bidId);
    const { draft, site } = await siteOf(ctx, bid.draftId, bid.siteKey);
    if (draft.revision !== args.revision) throw userError("The proposal changed. Reload, then choose the price again.");
    if (!site.cadence) throw userError("Choose how often the crew comes first.");
    const input = bid.input as BidInput;
    if (Math.abs(visitsPerWeek(site.cadence as Cadence) - input.visitsPerWeek) > 0.01) throw userError("This bid is for a different number of visits a week than the service plan. Match them, then choose the price.");
    const result = computed(input);
    if (!result.onDirect) throw userError(`Still to enter: ${result.missing.join(", ")}.`);
    const reason = optionalText(args.reason, "The reason", 300);
    if (args.basis === "covering_overhead" && !result.coveringOverhead) throw userError("Enter this contract's share of overhead to use that price.");
    if (args.basis === "custom" && (args.customCents === undefined || args.customCents <= 0)) throw userError("Enter the monthly price.");
    if (args.basis === "custom" && !reason) throw userError("Say why this price is different from the calculated one.");
    const monthlyCents = args.basis === "custom" ? cents(args.customCents!, "The monthly price") : args.basis === "direct" ? result.onDirect.priceCents : result.coveringOverhead!.priceCents;
    const perVisitCents = perVisitRate(monthlyCents, result.visitsPerMonth);
    const now = Date.now();
    const decision: NonNullable<Doc<"bidEstimates">["decision"]> = {
      basis: args.basis,
      monthlyCents,
      perVisitCents,
      visitsPerMonth: result.visitsPerMonth,
      people: input.labor.people,
      shiftMinutes: Math.max(15, Math.ceil((result.regularShiftHours * 60) / 5 - 1e-9) * 5),
      ...(reason ? { reason } : {}),
      by: ctx.member._id,
      at: now,
    };
    // A decided bid keeps its decision: another price for the same numbers is a new revision.
    let bidId = bid._id;
    if (bid.decision && (bid.decision.basis !== decision.basis || bid.decision.monthlyCents !== monthlyCents || bid.decision.reason !== decision.reason)) {
      const [latest] = await estimates(ctx, draft._id, site.key);
      const { _id, _creationTime, decision: _old, ...rest } = bid;
      void _id;
      void _creationTime;
      void _old;
      bidId = await ctx.db.insert("bidEstimates", { ...rest, revision: (latest?.revision ?? 0) + 1, decision, createdBy: ctx.member._id, createdAt: now });
    } else if (!bid.decision) await ctx.db.patch(bid._id, { decision });
    const body = draft.body as DraftBody;
    const customReason = `Priced from the bid "${bid.name}": ${formatCents(monthlyCents)} a month over ${Math.round(result.visitsPerMonth * 100) / 100} visits.${reason ? ` ${reason}` : ""}`;
    const sites = body.proposal!.sites.map((s) => (s.key === site.key ? { ...s, bidId, customRateCents: perVisitCents, customReason } : s));
    await ctx.db.patch(draft._id, { body: { ...body, proposal: { ...body.proposal!, sites } }, revision: draft.revision + 1, updatedAt: now, updatedBy: ctx.member._id });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "bid.price_chosen", actor: byMember(ctx), subject: { table: "salesDrafts", id: draft._id }, data: { siteKey: site.key, basis: args.basis, monthlyCents } });
    return { revision: draft.revision + 1, monthlyCents, perVisitCents, ...projected(result.directCents!, result.overheadCents, monthlyCents) };
  },
});
