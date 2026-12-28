/**
 * A campaign's measurement, from ad to revenue, in two columns that are never added together:
 *
 *  - reported: what Meta or Google (or a person, or a file) said about spend, impressions, clicks and the
 *    leads the platform counted. One row per campaign and day: a platform's own row wins over an imported one,
 *    and an imported one over a hand-entered one, so the same day's spend is never counted twice.
 *  - matched: what Selestial's own records show for bookings and inquiries whose attribution names the
 *    campaign's tracking code: booking pages opened, inquiries, qualified (reached a quote), booked (a job or a
 *    booking, each counted once even if it came through both a booking page and an inquiry), completed, revenue
 *    from completed jobs, and recurring plans started.
 *
 * The calculation is pure (`measure`); `readFunnel` gathers the records for it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { ResultSource } from "./schema";

const DAY = 24 * 60 * 60 * 1000;

/** A campaign is judged only after this long, and with this much reported spend or clicks. Bookings lag clicks. */
export const JUDGE = { minDays: 7, minSpendCents: 100_00, minClicks: 100, bookingLagDays: 14 } as const;

const PRIORITY: Record<ResultSource, number> = { google: 3, meta: 3, import: 2, manual: 1 };

export type ResultRow = { source: ResultSource; day: string; spendCents: number; impressions: number; clicks: number; platformLeads: number };
export type MatchedRecords = {
  touches: { kind: "booking_session" | "inquiry"; recordId: string; /** The code of the creative its link carried (utm_content). */ content?: string; at?: number }[];
  sessions: Map<string, { status: string; jobId?: string }>;
  opportunities: Map<string, { stage: string; qualified: boolean; bookingId?: string }>;
  bookings: Map<string, { status: string; jobId?: string; planId?: string }>;
  jobs: Map<string, { status: string; priceCents?: number; planId?: string }>;
};

export type Reported = { spendCents: number; impressions: number; clicks: number; platformLeads: number; days: number; sources: ResultSource[]; firstDay: string | null; lastDay: string | null };
export type Matched = { visits: number; inquiries: number; qualified: number; booked: number; completed: number; revenueCents: number; recurring: number };
export type Measure = {
  reported: Reported;
  matched: Matched;
  costPerBookedCents: number | null;
  costPerQualifiedCents: number | null;
  /** Why a figure is not shown, in words, when it isn't. */
  notes: string[];
  readiness: { judged: boolean; bookingsJudged: boolean; why: string | null; daysRunning: number | null };
};

/** One row per day, the most trustworthy source first. */
export function dailyRows(rows: readonly ResultRow[]): ResultRow[] {
  const byDay = new Map<string, ResultRow>();
  for (const row of rows) {
    const held = byDay.get(row.day);
    if (!held || PRIORITY[row.source] > PRIORITY[held.source]) byDay.set(row.day, row);
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export function reportedFrom(rows: readonly ResultRow[]): Reported {
  const days = dailyRows(rows);
  return {
    spendCents: days.reduce((sum, row) => sum + row.spendCents, 0),
    impressions: days.reduce((sum, row) => sum + row.impressions, 0),
    clicks: days.reduce((sum, row) => sum + row.clicks, 0),
    platformLeads: days.reduce((sum, row) => sum + row.platformLeads, 0),
    days: days.length,
    sources: [...new Set(days.map((row) => row.source))],
    firstDay: days[0]?.day ?? null,
    lastDay: days.at(-1)?.day ?? null,
  };
}

export function matchedFrom(records: MatchedRecords): Matched {
  const seenTouch = new Set<string>();
  const booked = new Map<string, { jobId?: string; planId?: string }>();
  let visits = 0;
  let inquiries = 0;
  let qualified = 0;
  for (const touch of records.touches) {
    if (seenTouch.has(touch.recordId)) continue;
    seenTouch.add(touch.recordId);
    if (touch.kind === "booking_session") {
      visits += 1;
      const session = records.sessions.get(touch.recordId);
      if (session?.status === "confirmed" && session.jobId) booked.set(`job:${session.jobId}`, { jobId: session.jobId, planId: records.jobs.get(session.jobId)?.planId });
    } else {
      inquiries += 1;
      const opportunity = records.opportunities.get(touch.recordId);
      if (opportunity?.qualified) qualified += 1;
      const booking = opportunity?.bookingId ? records.bookings.get(opportunity.bookingId) : undefined;
      if (booking && booking.status !== "cancelled") {
        if (booking.jobId) booked.set(`job:${booking.jobId}`, { jobId: booking.jobId, planId: booking.planId ?? records.jobs.get(booking.jobId)?.planId });
        else booked.set(`booking:${opportunity!.bookingId}`, { planId: booking.planId });
      }
    }
  }
  let completed = 0;
  let revenueCents = 0;
  const plans = new Set<string>();
  for (const entry of booked.values()) {
    if (entry.planId) plans.add(entry.planId);
    const job = entry.jobId ? records.jobs.get(entry.jobId) : undefined;
    if (job?.status === "completed") {
      completed += 1;
      revenueCents += job.priceCents ?? 0;
    }
  }
  return { visits, inquiries, qualified, booked: booked.size, completed, revenueCents, recurring: plans.size };
}

export function measure(input: { rows: readonly ResultRow[]; records: MatchedRecords; launchedAt: number | null; now: number }): Measure {
  const reported = reportedFrom(input.rows);
  const matched = matchedFrom(input.records);
  const notes: string[] = [];
  const daysRunning = input.launchedAt ? Math.floor((input.now - input.launchedAt) / DAY) : null;
  let why: string | null = null;
  if (daysRunning === null) why = "Not launched yet.";
  else if (daysRunning < JUDGE.minDays) why = `It has run ${daysRunning} day${daysRunning === 1 ? "" : "s"}. Wait for at least ${JUDGE.minDays}.`;
  else if (reported.spendCents < JUDGE.minSpendCents && reported.clicks < JUDGE.minClicks) why = reported.days === 0 ? "No results reported yet. Connect the ad account or enter results." : `Too little to judge: $${(reported.spendCents / 100).toFixed(0)} spent and ${reported.clicks} clicks reported. Wait for $${JUDGE.minSpendCents / 100} or ${JUDGE.minClicks} clicks.`;
  const judged = why === null;
  const bookingsJudged = judged && daysRunning !== null && daysRunning >= JUDGE.minDays + JUDGE.bookingLagDays;
  const costPerBookedCents = reported.spendCents > 0 && matched.booked > 0 ? Math.round(reported.spendCents / matched.booked) : null;
  const costPerQualifiedCents = reported.spendCents > 0 && matched.qualified > 0 ? Math.round(reported.spendCents / matched.qualified) : null;
  if (reported.days === 0) notes.push("No spend reported, so costs can't be worked out.");
  else if (matched.booked === 0) notes.push("No bookings matched yet, so there is no cost per booked job.");
  if (judged && !bookingsJudged && matched.booked > 0) notes.push(`Bookings lag clicks: the cost per booked job settles after ${JUDGE.minDays + JUDGE.bookingLagDays} days.`);
  if (reported.clicks > 20 && matched.visits === 0 && matched.inquiries === 0) notes.push("Clicks were reported but nothing reached Selestial with this campaign's code. Check that the ad's link still has its utm_campaign parameter.");
  return { reported, matched, costPerBookedCents, costPerQualifiedCents, notes, readiness: { judged, bookingsJudged, why, daysRunning } };
}

/** Whether an opportunity reached a quote (or a person qualified it). */
export function qualifiedOpportunity(row: Pick<Doc<"salesOpportunities">, "stage" | "qualifiedAt" | "quotedAt" | "wonAt" | "bookingId">): boolean {
  return row.qualifiedAt !== undefined || row.quotedAt !== undefined || row.wonAt !== undefined || row.bookingId !== undefined || row.stage === "quoting" || row.stage === "won";
}

/** Reads one campaign's results and the records its touches point at. Bounded: the newest 2,000 touches. */
export async function readFunnel(ctx: QueryCtx, companyId: Id<"companies">, campaignId: Id<"marketingCampaigns">, since?: string): Promise<{ rows: ResultRow[]; records: MatchedRecords }> {
  const resultRows = await ctx.db
    .query("marketingResults")
    .withIndex("by_campaign_day", (q) => (since ? q.eq("companyId", companyId).eq("campaignId", campaignId).gte("day", since) : q.eq("companyId", companyId).eq("campaignId", campaignId)))
    .take(2000);
  const touches = await ctx.db
    .query("marketingTouches")
    .withIndex("by_campaign", (q) => q.eq("companyId", companyId).eq("campaignId", campaignId))
    .order("desc")
    .take(2000);
  const records: MatchedRecords = { touches: touches.map((t) => ({ kind: t.kind, recordId: t.recordId, ...(t.content ? { content: t.content } : {}), at: t.at })), sessions: new Map(), opportunities: new Map(), bookings: new Map(), jobs: new Map() };
  const job = async (id: Id<"jobs"> | undefined) => {
    if (!id || records.jobs.has(id)) return;
    const row = await ctx.db.get(id);
    if (row && row.companyId === companyId) records.jobs.set(id, { status: row.status, priceCents: row.priceCents, planId: row.planId });
  };
  for (const touch of touches) {
    if (touch.kind === "booking_session") {
      const id = ctx.db.normalizeId("bookingSessions", touch.recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.companyId !== companyId) continue;
      records.sessions.set(touch.recordId, { status: row.status, jobId: row.jobId });
      await job(row.jobId);
    } else {
      const id = ctx.db.normalizeId("salesOpportunities", touch.recordId);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.companyId !== companyId) continue;
      records.opportunities.set(touch.recordId, { stage: row.stage, qualified: qualifiedOpportunity(row), bookingId: row.bookingId });
      if (row.bookingId && !records.bookings.has(row.bookingId)) {
        const booking = await ctx.db.get(row.bookingId);
        if (booking && booking.companyId === companyId) {
          records.bookings.set(row.bookingId, { status: booking.status, jobId: booking.jobId, planId: booking.planId });
          await job(booking.jobId);
        }
      }
    }
  }
  return { rows: resultRows.map((r) => ({ source: r.source, day: r.day, spendCents: r.spendCents, impressions: r.impressions, clicks: r.clicks, platformLeads: r.platformLeads })), records };
}
