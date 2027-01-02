/**
 * Opportunities (docs/prospector/08-five-views.md): who has a reason to buy. Three kinds of evidence, never mixed up:
 *
 *   open bid   an agency has asked for cleaning bids, and its source says when they are due. The only thing called a bid.
 *   planned    an agency announced work, and isn't taking bids yet.
 *   signal     something happened at a business (it opened, it is growing, someone asked). A reason to look, not a request.
 *
 * Bids come from the shared public feed (publicNotices), and from the company's own bid watch. A copy of the same request is
 * shown once. One whose deadline isn't stated in full is for a person to check, and is never under Open bids. What a company
 * follows or dismisses is its own. Nothing here contacts anyone, and nothing is bid on.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { coverageAnswer, evaluateCoverage, type CoverageConfig } from "../coverage";
import { solicitationKey } from "../directory/samGov";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import { prospectingArea } from "./area";
import { regionsIn } from "./discover";
import { isOn, isStopped } from "./release";
import { stateCode } from "./schedule";
import { settingsOf } from "./settings";
import { addressIn, WATCHES } from "./watches";
import type { Who } from "./workspace";

type Ctx = QueryCtx | MutationCtx;
type NoticeDoc = Doc<"publicNotices">;
type Spotted = Doc<"prospectorSpotted">;

const DAY = 24 * 60 * 60 * 1000;
export const CLOSING_SOON_DAYS = 3;
export const OPPORTUNITY_VIEWS = ["all", "bids", "signals"] as const;
export type OpportunityView = (typeof OPPORTUNITY_VIEWS)[number];
export const OPPORTUNITY_SHOWS = ["current", "tracked", "dismissed"] as const;
export type OpportunityShow = (typeof OPPORTUNITY_SHOWS)[number];

export type Evidence = "open_bid" | "check_deadline" | "planned" | "signal" | "over";
export type OpportunityRow = {
  id: Id<"publicNotices"> | Id<"prospectorSpotted">;
  from: "notice" | "watch";
  evidence: Evidence;
  label: string;
  title: string;
  who: string;
  place: string | null;
  /** About how far, from the middle of its ZIP code. Never exact. */
  aboutMiles: number | null;
  deadlineAt: number | null;
  /** The source's own words for the deadline, or the day alone when that is all it gave. */
  deadlineText: string | null;
  at: number;
  tracked: boolean;
  dismissed: boolean;
  /** What changed since a person last looked. */
  changed: string | null;
  source: string;
};

const LABELS: Record<Evidence, string> = { open_bid: "Open bid", check_deadline: "Check the deadline", planned: "Planned", signal: "Signal", over: "Over" };

/** Where a notice's work is, set against the company's area: in, out, or not known. */
type Where = { inside: boolean | null; miles: number | null };
/** The same, asked once for each ZIP code however many notices are in it. */
function placing(ctx: Ctx, area: CoverageConfig): (notice: Pick<NoticeDoc, "postalCode">) => Promise<Where> {
  const known = new Map<string, Promise<Where>>();
  return (notice) => {
    const key = notice.postalCode ?? "";
    if (!known.has(key)) known.set(key, placeOf(ctx, area, notice));
    return known.get(key)!;
  };
}

async function placeOf(ctx: Ctx, area: CoverageConfig, notice: Pick<NoticeDoc, "postalCode">): Promise<Where> {
  if (!notice.postalCode) return { inside: null, miles: null };
  const byZip = evaluateCoverage(area, { postalCode: notice.postalCode });
  if (byZip.state === "in" || byZip.state === "out") return { inside: byZip.state === "in", miles: null };
  // A ZIP code alone has no point on the map. The middle of a few directory places in it says about where it is.
  const near = await ctx.db.query("directoryPlaces").withIndex("by_postal", (q) => q.eq("postalCode", notice.postalCode)).take(25);
  if (!near.length) return { inside: null, miles: null };
  const middle = (key: "lat" | "lng") => near.reduce((sum, place) => sum + place[key], 0) / near.length;
  const coverage = evaluateCoverage(area, { postalCode: notice.postalCode, lat: middle("lat"), lng: middle("lng") });
  return { inside: coverageAnswer(coverage), miles: (coverage.state === "in" && coverage.by === "radius") || (coverage.state === "out" && coverage.why === "beyond_radius") ? Math.round(coverage.miles) : null };
}

/** The states a company works in: its own address's, and those its loaded area reaches. */
async function statesOf(ctx: Ctx, company: Doc<"companies">, area: CoverageConfig): Promise<string[]> {
  const out = new Set<string>();
  const home = stateCode((await readProfile(ctx as QueryCtx, company._id)).identity.address?.region);
  if (home) out.add(home);
  for (const region of await regionsIn(ctx, area)) out.add(region);
  return [...out];
}

/** What a notice is right now. Its own state was true when it was last read; the clock has moved since. */
export function evidenceOf(notice: Pick<NoticeDoc, "state" | "deadlineAt">, now: number): Evidence {
  if (notice.state === "open") return notice.deadlineAt !== undefined && notice.deadlineAt > now ? "open_bid" : "over";
  if (notice.state === "review") return "check_deadline";
  if (notice.state === "planned") return "planned";
  return "over";
}

/** A bid the company's watch found: it gives a day, never an hour or a time zone, so it is open only before that day is over anywhere in the US. */
function spottedEvidence(row: Spotted, now: number): Evidence {
  if (row.kind !== "bids") return "signal";
  if (!row.deadline) return "check_deadline";
  const day = Date.parse(`${row.deadline}T00:00:00Z`);
  return Number.isFinite(day) && day + DAY > now ? "check_deadline" : "over";
}

const markOf = (ctx: Ctx, companyId: Id<"companies">, noticeId: Id<"publicNotices">) => ctx.db.query("prospectorNoticeMarks").withIndex("by_company_notice", (q) => q.eq("companyId", companyId).eq("noticeId", noticeId)).unique();

function noticeRow(notice: NoticeDoc, mark: Doc<"prospectorNoticeMarks"> | null, place: { miles: number | null }, now: number): OpportunityRow {
  const evidence = evidenceOf(notice, now);
  const change = mark && notice.revision > mark.seenRevision ? (notice.changes.at(-1)?.words ?? "It changed.") : null;
  return {
    id: notice._id,
    from: "notice",
    evidence,
    label: evidence === "over" && notice.state === "cancelled" ? "Cancelled" : evidence === "over" && notice.state === "awarded" ? "Awarded" : evidence === "over" ? "Closed" : LABELS[evidence],
    title: notice.title,
    who: notice.issuer,
    place: [notice.city, notice.region].filter(Boolean).join(", ") || null,
    aboutMiles: place.miles,
    deadlineAt: notice.deadlineAt ?? null,
    deadlineText: notice.deadlineText ?? null,
    at: notice.postedAt ?? notice.firstSeenAt,
    tracked: mark?.status === "tracked",
    dismissed: mark?.status === "dismissed",
    changed: change,
    source: "SAM.gov",
  };
}

function spottedRow(row: Spotted, now: number): OpportunityRow {
  const evidence = spottedEvidence(row, now);
  const opened = Date.parse(row.openedOn ?? row.publishedOn ?? "");
  return {
    id: row._id,
    from: "watch",
    evidence,
    label: evidence === "signal" ? WATCHES[row.kind].label : LABELS[evidence],
    title: row.kind === "bids" ? row.fact : row.name,
    who: row.kind === "bids" ? row.name : row.fact,
    place: row.place || null,
    aboutMiles: null,
    deadlineAt: null,
    deadlineText: row.deadline ?? null,
    at: Number.isFinite(opened) ? opened : row.at,
    tracked: false,
    dismissed: row.status === "dismissed",
    changed: null,
    source: row.sourceName,
  };
}

/** Whether a watch's bid is a copy of a request the public feed already has: the same page, or its number in the words. */
export function sameRequest(row: Pick<Spotted, "sourceUrl" | "fact" | "name">, notice: Pick<NoticeDoc, "url" | "noticeId" | "solicitation">): boolean {
  if (row.sourceUrl === notice.url || row.sourceUrl.includes(notice.noticeId)) return true;
  const number = notice.solicitation ? solicitationKey(notice.solicitation) : "";
  return number.length >= 6 && solicitationKey(`${row.name} ${row.fact} ${row.sourceUrl}`).includes(number);
}

const ORDER: Record<Evidence, number> = { open_bid: 0, check_deadline: 1, signal: 2, planned: 2, over: 3 };

/**
 * What to look at, most pressing first: open bids by when they close, then bids whose deadline needs checking, then planned work and
 * signals, newest first, with those in the service area ahead.
 */
export async function listOpportunities(ctx: QueryCtx, company: Doc<"companies">, args: { view?: OpportunityView; show?: OpportunityShow; search?: string }, now: number) {
  const settings = await settingsOf(ctx, company._id);
  const area = prospectingArea(company, { excludedPostalCodes: settings?.excludedPostalCodes ?? [] });
  const feed = !isOn("bids", company._id) ? ("off" as const) : isStopped("bids", company._id) ? ("stopped" as const) : ("on" as const);
  const show = args.show ?? "current";
  const where = placing(ctx, area);
  const rows: { row: OpportunityRow; inside: boolean | null }[] = [];
  const notices: NoticeDoc[] = [];
  if (feed !== "off") {
    if (show === "current") {
      for (const region of await statesOf(ctx, company, area)) {
        const read = (state: NoticeDoc["state"], from: number) => ctx.db.query("publicNotices").withIndex("by_region_state", (q) => q.eq("region", region).eq("state", state).gt("deadlineAt", from)).take(150);
        notices.push(...(await read("open", now)));
        for (const state of ["review", "planned"] as const) notices.push(...(await ctx.db.query("publicNotices").withIndex("by_region_state", (q) => q.eq("region", region).eq("state", state)).order("desc").take(60)));
      }
    } else {
      const marks = await ctx.db.query("prospectorNoticeMarks").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", show)).order("desc").take(200);
      for (const mark of marks) {
        const notice = await ctx.db.get(mark.noticeId);
        if (notice) notices.push(notice);
      }
    }
    // What the company follows or put away, read once: a busy state has hundreds of notices, and a company marks a few.
    const marked = new Map<string, Doc<"prospectorNoticeMarks">>();
    for (const status of ["tracked", "dismissed", "new"] as const) for (const mark of await ctx.db.query("prospectorNoticeMarks").withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", status)).order("desc").take(1000)) marked.set(mark.noticeId, mark);
    // One being followed stays whatever state it is in, also where the company's area no longer reaches.
    if (show === "current") {
      const here = new Set(notices.map((notice) => notice._id));
      for (const mark of marked.values()) {
        if (mark.status !== "tracked" || here.has(mark.noticeId)) continue;
        const notice = await ctx.db.get(mark.noticeId);
        if (notice && evidenceOf(notice, now) !== "over") notices.push(notice);
      }
    }
    for (const notice of notices) {
      const mark = marked.get(notice._id) ?? null;
      if (show === "current" && mark?.status === "dismissed") continue;
      const place = await where(notice);
      // Followed on purpose, it stays; otherwise work outside the area isn't this company's.
      if (place.inside === false && mark?.status !== "tracked") continue;
      const row = noticeRow(notice, mark, place, now);
      if (show === "current" && row.evidence === "over" && !row.tracked) continue;
      rows.push({ row, inside: place.inside });
    }
  }
  if (show !== "tracked") {
    const spotted = await ctx.db.query("prospectorSpotted").withIndex("by_company_status_at", (q) => q.eq("companyId", company._id).eq("status", show === "dismissed" ? "dismissed" : "new")).order("desc").take(100);
    for (const one of spotted) {
      if (one.kind === "bids" && notices.some((notice) => sameRequest(one, notice))) continue;
      const row = spottedRow(one, now);
      if (row.evidence === "over" && show === "current") continue;
      const zip = addressIn(one.place)?.postalCode;
      rows.push({ row, inside: zip ? (await where({ postalCode: zip })).inside : null });
    }
  }
  const search = (args.search ?? "").trim().toLowerCase().slice(0, 80);
  const matching = rows.filter(({ row }) => !search || `${row.title} ${row.who} ${row.place ?? ""}`.toLowerCase().includes(search));
  const counts = { all: matching.length, bids: matching.filter(({ row }) => row.evidence === "open_bid").length, signals: matching.filter(({ row }) => row.evidence === "signal" || row.evidence === "planned").length };
  const shown = matching
    .filter(({ row }) => (args.view === "bids" ? row.evidence === "open_bid" : args.view === "signals" ? row.evidence === "signal" || row.evidence === "planned" : true))
    .sort((a, b) => ORDER[a.row.evidence] - ORDER[b.row.evidence] || (a.row.evidence === "open_bid" ? a.row.deadlineAt! - b.row.deadlineAt! : Number(b.inside === true) - Number(a.inside === true) || b.row.at - a.row.at) || (a.row.id < b.row.id ? -1 : 1));
  const last = await ctx.db.query("directoryLoads").withIndex("by_source_started", (q) => q.eq("source", "sam_gov")).order("desc").first();
  return {
    feed,
    counts,
    rows: shown.slice(0, 100).map(({ row }) => row),
    more: Math.max(0, shown.length - 100),
    /** The feed's last reading: what is shown can be as old as this. */
    checked: last ? { at: last.finishedAt ?? last.startedAt, ok: last.state === "done", problem: last.problem ?? null } : null,
    empty: shown.length ? null : emptyWords({ feed, view: args.view ?? "all", show, search, any: rows.length > 0, failing: last?.state === "failed" ? (last.problem ?? null) : null, watching: await watchingAny(ctx, company._id) }),
  };
}

const watchingAny = async (ctx: Ctx, companyId: Id<"companies">) => (await ctx.db.query("prospectorWatches").withIndex("by_company_kind", (q) => q.eq("companyId", companyId)).take(10)).some((row) => row.on);

export type OpportunityRemedy = "clear_search" | "see_all" | "watches" | "sources";
function emptyWords(input: { feed: "on" | "off" | "stopped"; view: OpportunityView; show: OpportunityShow; search: string; any: boolean; failing: string | null; watching: boolean }): { title: string; words: string; remedies: OpportunityRemedy[] } {
  if (input.search && input.any) return { title: "Nothing matches", words: "No opportunity has those words.", remedies: ["clear_search"] };
  if (input.show === "tracked") return { title: "You aren’t following any", words: "Follow a public contract and it stays here, with what changed since you looked.", remedies: ["see_all"] };
  if (input.show === "dismissed") return { title: "Nothing dismissed", words: "What you dismiss goes here, and can be brought back.", remedies: ["see_all"] };
  if (input.view === "bids" && input.failing) return { title: "The bid feed didn’t answer", words: `${input.failing} This doesn’t mean there are no bids.`, remedies: ["see_all", "sources"] };
  if (input.view === "bids" && input.feed === "off" && !input.watching) return { title: "No source of bids is on", words: "The public bid feed isn’t on for your company yet. A watch can look for cleaning contracts near you meanwhile.", remedies: ["watches", "sources"] };
  if (input.view === "bids" && input.any) return { title: "No open bids right now", words: "No agency in your area is taking cleaning bids with a stated deadline. There are other things to look at.", remedies: ["see_all"] };
  if (input.feed === "stopped") return { title: "The bid feed is paused", words: "Selestial stopped the public bid feed for now. Watches still work.", remedies: ["watches", "sources"] };
  return input.watching || input.feed === "on" ? { title: "Nothing new right now", words: "No bid or signal is waiting for you. This looks again on its own.", remedies: ["watches", "sources"] } : { title: "Nothing is looking yet", words: "Turn on a watch, and businesses that open, grow or ask for cleaning bids show here with their source.", remedies: ["watches", "sources"] };
}

/** One opportunity, with every fact its source gave and what it didn't say. */
export async function opportunityRecord(ctx: QueryCtx, company: Doc<"companies">, id: string, now: number) {
  const settings = await settingsOf(ctx, company._id);
  const area = prospectingArea(company, { excludedPostalCodes: settings?.excludedPostalCodes ?? [] });
  const spottedId = ctx.db.normalizeId("prospectorSpotted", id);
  if (spottedId) {
    const row = await ctx.db.get(spottedId);
    if (!row || row.companyId !== company._id) return null;
    return {
      ...spottedRow(row, now),
      type: "spotted" as const,
      status: row.status,
      adds: WATCHES[row.kind].adds,
      organizationId: row.organizationId ?? null,
      url: row.sourceUrl,
      excerpt: row.fact,
      conflict: row.conflict ?? null,
      foundAt: row.at,
      facts: [
        { label: "Where", value: row.place || null },
        ...(row.kind === "bids" ? [{ label: "Closes", value: row.deadline ?? null }, { label: "Time and time zone", value: null }] : [{ label: "Opened", value: row.openedOn ?? null }]),
        { label: "Published", value: row.publishedOn ?? null },
      ],
      changes: [],
    };
  }
  const noticeId = isOn("bids", company._id) ? ctx.db.normalizeId("publicNotices", id) : null;
  const notice = noticeId ? await ctx.db.get(noticeId) : null;
  if (!notice) return null;
  const place = await placeOf(ctx, area, notice);
  return {
    ...noticeRow(notice, await markOf(ctx, company._id, notice._id), place, now),
    type: "notice" as const,
    url: notice.url,
    excerpt: null,
    conflict: place.inside === false ? "This is outside your service area." : place.inside === null ? "The source doesn’t say exactly where, so check how far it is." : null,
    foundAt: notice.checkedAt,
    facts: [
      { label: "Number", value: notice.solicitation ?? null },
      { label: "Kind of notice", value: notice.typeWords },
      { label: "Who may bid", value: notice.setAside ?? null },
      { label: "Where", value: [notice.city, [notice.region, notice.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null },
      // Never guessed: the feed's list doesn't carry it, so the official page is where to look.
      { label: "Walkthrough", value: null },
    ],
    changes: [...notice.changes].reverse().slice(0, 8),
  };
}

// ── What a person decides ─────────────────────────────────────────────────────────────────────────────

export async function markNoticeAs(ctx: MutationCtx & Who, args: { noticeId: Id<"publicNotices">; status: "tracked" | "dismissed" | "new" | "seen" }): Promise<null> {
  const notice = isOn("bids", ctx.companyId) ? await ctx.db.get(args.noticeId) : null;
  if (!notice) throw userError("That contract isn't here any more.", "not_found");
  const mark = await markOf(ctx, ctx.companyId, notice._id);
  const now = Date.now();
  // Opening one says it was seen. It decides nothing, and one nobody follows needs no record of it.
  if (args.status === "seen") {
    if (mark && mark.seenRevision !== notice.revision) await ctx.db.patch(mark._id, { seenRevision: notice.revision });
    return null;
  }
  if (mark?.status === args.status) return null;
  if (mark) await ctx.db.patch(mark._id, { status: args.status, seenRevision: notice.revision, by: ctx.member._id, updatedAt: now });
  else await ctx.db.insert("prospectorNoticeMarks", { companyId: ctx.companyId, noticeId: notice._id, status: args.status, seenRevision: notice.revision, by: ctx.member._id, updatedAt: now });
  if (args.status !== "new") await recordEvent(ctx, { companyId: ctx.companyId, type: args.status === "tracked" ? "prospector.notice_tracked" : "prospector.notice_dismissed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { notice: notice.key } });
  return null;
}

/** Brings back something a watch found that was dismissed. One that was added is an account, and stays one. */
export async function reopenSpottedAs(ctx: MutationCtx & Who, args: { spottedId: Id<"prospectorSpotted"> }): Promise<null> {
  const row = await ctx.db.get(args.spottedId);
  if (!row || row.companyId !== ctx.companyId) throw userError("That isn't here any more.", "not_found");
  if (row.status === "dismissed") await ctx.db.patch(row._id, { status: "new", decidedBy: ctx.member._id, decidedAt: Date.now() });
  return null;
}

/** Bids being followed that close soon, soonest first: what the strip above every view says. */
export async function closingSoon(ctx: Ctx, companyId: Id<"companies">, now: number): Promise<{ id: Id<"publicNotices">; title: string; deadlineAt: number }[]> {
  if (!isOn("bids", companyId)) return [];
  const out = [];
  for (const mark of await ctx.db.query("prospectorNoticeMarks").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "tracked")).order("desc").take(50)) {
    const notice = await ctx.db.get(mark.noticeId);
    if (notice && evidenceOf(notice, now) === "open_bid" && notice.deadlineAt! - now <= CLOSING_SOON_DAYS * DAY) out.push({ id: notice._id, title: notice.title, deadlineAt: notice.deadlineAt! });
  }
  return out.sort((a, b) => a.deadlineAt - b.deadlineAt);
}
