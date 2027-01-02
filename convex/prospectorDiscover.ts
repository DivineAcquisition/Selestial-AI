/**
 * Prospector's five views: Discover, Opportunities, Accounts, Campaigns and Replies (docs/prospector/08-five-views.md). The rules are
 * in lib/prospector (discover, business, lookup, opportunities, shell), which Chat calls too.
 *
 * Every function here is closed until the views are switched on for the company (lib/prospector/release.ts), whoever asks. Looking is
 * free and writes nothing. Saving, following and setting aside are an Owner's or a manager's and free. Only `findContact` can
 * use credits, and only at the price the person was shown.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { memberMayChange } from "./lib/areas";
import { entitledBuilders } from "./lib/builders";
import { NOTICE } from "./lib/directory/overture";
import { samStatus } from "./lib/directory/samGov";
import { userError } from "./lib/errors";
import { prospectingArea } from "./lib/prospector/area";
import { accountNext, placeRecord, savePlaceAs, setAsideAs, setSavedAs, takeUpAs } from "./lib/prospector/business";
import { CONTACT_FILTERS, coverageOf, DISCOVER_VIEWS, kindsToFilter, listBusinesses } from "./lib/prospector/discover";
import { cancelLookupAs, requestLookupAs } from "./lib/prospector/lookup";
import { listOpportunities, markNoticeAs, OPPORTUNITY_SHOWS, OPPORTUNITY_VIEWS, opportunityRecord, reopenSpottedAs } from "./lib/prospector/opportunities";
import { providerViews } from "./lib/prospector/providers/index";
import { isOn, isStopped } from "./lib/prospector/release";
import { settingsOf } from "./lib/prospector/settings";
import { campaignRows, shellOf } from "./lib/prospector/shell";
import { balanceOf } from "./lib/prospector/wallet/ledger";
import { USEFUL, type Product } from "./lib/prospector/wallet/policy";
import { accountsPage, markRepliesReadAs, repliesPage, VIEWS, type View } from "./lib/prospector/workspace";
import type { Role } from "./lib/roles";
import { literals } from "./lib/statuses";
import { chooseAs, createCampaignAs } from "./prospectorCampaigns";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "prospector" });

/** Closed unless the views are on for this company. */
function open(company: Doc<"companies">): void {
  if (!isOn("views", company._id)) throw userError("This part of Prospector isn't on for your company yet.", "not_allowed");
}

/** Whether this person may change Prospector's work, as `managerMutation` decides it: what the screens offer. */
const manages = (ctx: { role: Role; member: Doc<"members"> }) => (ctx.role === "owner" || ctx.role === "manager") && !ctx.member.scope && memberMayChange(ctx.member, ctx.role, undefined);

// ── The frame ─────────────────────────────────────────────────────────────────────────────────────────

export const shell = companyQuery({
  args: {},
  handler: async (ctx) => {
    open(ctx.company);
    return { ...(await shellOf(ctx, ctx.company, Date.now(), ctx.member.scope === undefined)), isOwner: ctx.role === "owner", canManage: manages(ctx) };
  },
});

// ── Discover ──────────────────────────────────────────────────────────────────────────────────────────

export const businesses = companyQuery({
  args: { view: v.optional(literals(DISCOVER_VIEWS)), search: v.optional(v.string()), segments: v.optional(v.array(v.string())), miles: v.optional(v.number()), contact: v.optional(literals(CONTACT_FILTERS)), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    open(ctx.company);
    return listBusinesses(ctx, ctx.company, { ...args, segments: args.segments?.slice(0, 20) }, Date.now());
  },
});

export const filters = companyQuery({
  args: {},
  handler: async (ctx) => {
    open(ctx.company);
    return { kinds: kindsToFilter(await settingsOf(ctx, ctx.companyId)) };
  },
});

/**
 * What a record's address opens: a place in the directory, one of the company's accounts, or something a watch or the bid feed found.
 * An address is only an id, so a link still opens the right thing after a place was saved. Null: not here, or not this company's.
 */
export const record = companyQuery({
  args: { id: v.string() },
  handler: async (ctx, args) => {
    open(ctx.company);
    const organizationId = ctx.db.normalizeId("prospectorOrganizations", args.id);
    if (organizationId) return (await ctx.db.get(organizationId))?.companyId === ctx.companyId ? { type: "account" as const, organizationId } : null;
    const placeId = isOn("directory", ctx.companyId) && !isStopped("directory", ctx.companyId) ? ctx.db.normalizeId("directoryPlaces", args.id) : null;
    if (placeId) return placeRecord(ctx, ctx.company, placeId, Date.now());
    const found = await opportunityRecord(ctx, ctx.company, args.id, Date.now());
    return found ? { type: "opportunity" as const } : null;
  },
});

/** An account's next step, what it would cost, and its last lookup. The account itself is prospectorAccounts.account. */
export const next = companyQuery({
  args: { organizationId: v.string() },
  handler: async (ctx, args) => {
    open(ctx.company);
    const id = ctx.db.normalizeId("prospectorOrganizations", args.organizationId);
    return id ? accountNext(ctx, ctx.company, id, ctx.role, Date.now()) : null;
  },
});

export const save = managerMutation({
  args: { placeId: v.id("directoryPlaces") },
  handler: async (ctx, args) => {
    open(ctx.company);
    return savePlaceAs(ctx, args);
  },
});

/** The bookmark on an account, on or off. Off takes nothing else off, unless the save itself is all there ever was. */
export const setSaved = managerMutation({
  args: { organizationId: v.id("prospectorOrganizations"), saved: v.boolean() },
  handler: async (ctx, args) => {
    open(ctx.company);
    return setSavedAs(ctx, args);
  },
});

export const setAside = managerMutation({
  windDown: true,
  args: { organizationId: v.id("prospectorOrganizations"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    open(ctx.company);
    return setAsideAs(ctx, args);
  },
});

export const takeUp = managerMutation({
  args: { organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args) => {
    open(ctx.company);
    return takeUpAs(ctx, args);
  },
});

/** Finds who buys cleaning at one business. `credits` is the price the person was shown, and the most it can use. */
export const findContact = managerMutation({
  args: { organizationId: v.id("prospectorOrganizations"), credits: v.number(), requestId: v.string() },
  handler: async (ctx, args) => {
    open(ctx.company);
    return requestLookupAs(ctx, args);
  },
});

export const cancelFind = managerMutation({
  windDown: true,
  args: { organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args) => {
    open(ctx.company);
    return cancelLookupAs(ctx, args);
  },
});

/** Puts a business with a verified address in a draft campaign: the newest draft for its kind, or a new one. Nothing is sent or approved. */
export const draftFor = managerMutation({
  args: { organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args) => {
    open(ctx.company);
    const org = await ctx.db.get(args.organizationId);
    if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this company.", "not_found");
    const held = await ctx.db.query("prospectorEnrollments").withIndex("by_company_org", (q) => q.eq("companyId", ctx.companyId).eq("organizationId", org._id)).take(10);
    for (const row of held) {
      const campaign = row.state === "selected" || row.state === "enrolled" ? await ctx.db.get(row.campaignId) : null;
      if (campaign && campaign.status !== "archived") return { campaignId: campaign._id, name: campaign.name };
    }
    const drafts = await ctx.db.query("prospectorCampaigns").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "draft")).order("desc").take(20);
    const draft = drafts.find((row) => org.target === undefined || row.targets.includes(org.target));
    const campaignId = draft?._id ?? (await createCampaignAs(ctx, { source: "find", ...(org.target ? { targets: [org.target] } : {}) }));
    const { added, skipped } = await chooseAs(ctx, { id: campaignId, organizationIds: [org._id] });
    // Refused: the new draft goes with it, because the whole press is one transaction.
    if (!added) throw userError(skipped[0]?.replace(`${org.name}: `, "") ?? "This business can't be written to now.");
    return { campaignId, name: (await ctx.db.get(campaignId))!.name };
  },
});

// ── Opportunities ─────────────────────────────────────────────────────────────────────────────────────

export const opportunities = companyQuery({
  args: { view: v.optional(literals(OPPORTUNITY_VIEWS)), show: v.optional(literals(OPPORTUNITY_SHOWS)), search: v.optional(v.string()) },
  handler: async (ctx, args) => {
    open(ctx.company);
    return listOpportunities(ctx, ctx.company, args, Date.now());
  },
});

export const opportunity = companyQuery({
  args: { id: v.string() },
  handler: async (ctx, args) => {
    open(ctx.company);
    return opportunityRecord(ctx, ctx.company, args.id, Date.now());
  },
});

export const markNotice = managerMutation({
  windDown: true,
  args: { noticeId: v.id("publicNotices"), status: v.union(v.literal("tracked"), v.literal("dismissed"), v.literal("new"), v.literal("seen")) },
  handler: async (ctx, args) => {
    open(ctx.company);
    return markNoticeAs(ctx, args);
  },
});

export const reopenSpotted = managerMutation({
  windDown: true,
  args: { spottedId: v.id("prospectorSpotted") },
  handler: async (ctx, args) => {
    open(ctx.company);
    return reopenSpottedAs(ctx, args);
  },
});

// ── Campaigns and replies ─────────────────────────────────────────────────────────────────────────────

export const campaigns = companyQuery({
  args: {},
  handler: async (ctx) => {
    open(ctx.company);
    return { rows: await campaignRows(ctx, ctx.companyId, Date.now()), isOwner: ctx.role === "owner", canManage: manages(ctx) };
  },
});

/** Someone who can act on a reply opened it. Office staff looking leaves it new for the person who will answer. */
export const markRead = managerMutation({
  windDown: true,
  args: { organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args) => {
    open(ctx.company);
    return markRepliesReadAs(ctx, args);
  },
});

// ── Sources, and what was charged ─────────────────────────────────────────────────────────────────────

const SET_ASIDE_WORDS: Record<string, string> = { area: "outside your service area", unplaced: "no address to place them by", customer: "already customers", opportunity: "already in Sales", excluded: "on your do-not-contact list", target: "not a kind you chose", size: "not a size you chose", recent: "written to recently", country: "outside the US" };

/** Where businesses, bids and contacts come from, how much of the company's area is covered, and what became of its last searches. */
export const sources = companyQuery({
  args: {},
  handler: async (ctx) => {
    open(ctx.company);
    const settings = await settingsOf(ctx, ctx.companyId);
    const area = prospectingArea(ctx.company, { excludedPostalCodes: settings?.excludedPostalCodes ?? [] });
    const bids = await ctx.db.query("directoryLoads").withIndex("by_source_started", (q) => q.eq("source", "sam_gov")).order("desc").first();
    const runs = (await ctx.db.query("prospectorRuns").withIndex("by_company_queued", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(60)).filter((run) => run.trace).slice(0, 5);
    return {
      directory: { ...(await coverageOf(ctx, ctx.company, area)), notice: NOTICE },
      bids: { state: !isOn("bids", ctx.companyId) ? ("off" as const) : isStopped("bids", ctx.companyId) ? ("stopped" as const) : samStatus().state === "available" ? ("on" as const) : ("waiting" as const), words: samStatus().words, last: bids ? { at: bids.finishedAt ?? bids.startedAt, ok: bids.state === "done", kept: bids.kept, problem: bids.problem ?? null } : null },
      contacts: (await providerViews(ctx, ctx.companyId, settings?.sources ?? null)).map((view) => ({ key: view.provider, name: view.name, state: view.state, stateWords: view.enabled ? view.stateWords : "Turned off", words: view.words, usable: view.usable })),
      searches: runs.map((run) => ({
        id: run._id,
        at: run.queuedAt,
        places: run.trace!.places,
        problem: run.trace!.problem ?? null,
        // Each step says what was left. Names and addresses are nowhere in it.
        steps: [
          { words: "Sent back by the source", count: run.trace!.received },
          { words: "No website and no address", count: -run.trace!.unplaceable },
          { words: "Already here", count: -run.trace!.known },
          ...Object.entries(run.trace!.setAside).map(([key, count]) => ({ words: SET_ASIDE_WORDS[key]?.replace(/^./, (letter) => letter.toUpperCase()) ?? "Set aside", count: -count })),
          { words: "Suitable", count: run.trace!.suitable },
        ],
      })),
      /** To tell Selestial which search is meant, without saying anything about the company. */
      reference: runs[0]?._id ?? null,
    };
  },
});

/** Accounts as a list: every one the company has, by view, with what the next page needs. `limit` grows as a person asks for more. */
export const accounts = companyQuery({
  args: { view: v.optional(v.union(...(Object.keys(VIEWS) as View[]).map((key) => v.literal(key)))), search: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    open(ctx.company);
    return accountsPage(ctx, ctx.companyId, args);
  },
});

/** Replies from people, newest first, and whatever its age every one that waits for somebody. */
export const replies = companyQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    open(ctx.company);
    return repliesPage(ctx, ctx.companyId, args);
  },
});

const TASK_WORDS: Record<string, string> = { prospector_account_research: "Business researched", prospector_email_lookup: "Contact found", prospector_email_verification: "Address checked", prospector_message_draft: "Email written by AI", prospector_reply_reading: "Reply read by AI", research_brief: "A watch's look" };
const RECEIPT_WORDS: Record<Doc<"prospectorReceipts">["status"], string> = { pending: "Being settled", charged: "Charged", free: "Not charged", failed: "Didn't run, not charged", released: "Given back" };

const ENTRY_WORDS: Record<"grant" | "purchase" | "expiry" | "reversal", string> = { grant: "Credits for the month", purchase: "Credits bought", expiry: "Ended with the month", reversal: "Taken back with a refund" };

/** Where Prospector has credits of its own (release.ts; off everywhere today): what is left, and what came in and ended. Its work is in `receipts`. */
export const wallet = companyQuery({
  args: {},
  handler: async (ctx) => {
    open(ctx.company);
    // The balance is the whole company's, which someone limited to some branches isn't shown.
    if (!isOn("wallet", ctx.companyId) || ctx.member.scope) return null;
    // Each kind by its own index: a busy month's work never pushes out the day its credits came in.
    const kinds = Object.keys(ENTRY_WORDS) as (keyof typeof ENTRY_WORDS)[];
    const entries = (await Promise.all(kinds.map((kind) => ctx.db.query("prospectorWalletEntries").withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", kind)).order("desc").take(12)))).flat();
    const rows = entries.sort((a, b) => b.at - a.at || b._creationTime - a._creationTime).slice(0, 12).map((row) => ({ id: row._id, words: row.key === "grant:trial" ? "Credits for your trial" : ENTRY_WORDS[row.kind as keyof typeof ENTRY_WORDS], change: row.change, at: row.at }));
    return { ...(await balanceOf(ctx, ctx.company, Date.now())), rows };
  },
});

/** The newest receipts: what was asked, what came of it, and what it cost. */
export const receipts = companyQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    open(ctx.company);
    // The database's own cursor, which says exactly which receipt it stopped at: several can share a moment.
    const page = await ctx.db.query("prospectorReceipts").withIndex("by_company_at", (q) => q.eq("companyId", ctx.companyId)).order("desc").paginate({ numItems: 30, cursor: args.cursor ?? null });
    const out = [];
    for (const row of page.page) {
      // Selestial's own free searches are kept as receipts for its costs. They are nobody's charge. The check that is part of finding someone is
      // on that receipt.
      if (row.units === 0 || row.partOf) continue;
      const org = row.organizationId ? await ctx.db.get(row.organizationId) : null;
      const run = row.runId ? await ctx.db.get(row.runId) : null;
      const campaign = run?.campaignId ? await ctx.db.get(run.campaignId) : null;
      out.push({ id: row._id, what: USEFUL[row.product as Product]?.words ?? TASK_WORDS[row.task] ?? "Work", business: org ? { id: org._id, name: org.name } : null, campaign: campaign?.name ?? null, status: row.status, statusWords: RECEIPT_WORDS[row.status], credits: row.credits, held: row.status === "pending" ? row.reservedCredits : 0, note: row.note ?? null, at: row.at });
    }
    return { rows: out, next: page.isDone ? null : page.continueCursor };
  },
});
