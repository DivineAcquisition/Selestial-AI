/**
 * Marketing objective: "get N bookings from your campaigns by a date" (a target). Marketing prepares campaigns; the
 * Owner launches them on Meta or Google. Nothing here publishes, spends or posts. Three things are kept apart:
 *
 *   - Ready: a campaign approved and waiting for the Owner to launch it. Never counted.
 *   - Live: a campaign the Owner says they launched. Never counted either: a launch isn't a customer.
 *   - Booked: a visit or a confirmed booking whose own attribution names a campaign's tracking code
 *     (marketingTouches), first touched after the start. Each booked record counts once, even when it came through a
 *     booking page and an inquiry, or two campaigns. A cancellation stops it counting and says why.
 *
 * Booked through a campaign is not caused by it: the evidence says which campaign's link it came through, nothing more.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const MARKETING_KIND = "marketing.campaign_bookings";
export const MARKETING_METRIC = { key: "campaign_bookings", version: "campaign-bookings-2026-12-14", unit: "bookings" } as const;
export const MARKETING_ACTIONS = ["marketing.draft_campaign", "marketing.read_results", "marketing.review_results", "marketing.gather_research", "marketing.hand_off"] as const;
/**
 * What a Marketing step may also carry out since the agent autonomy work (Dec 18, 2026): publishing approved posts,
 * creating an approved Google Search campaign paused, and pausing one. Each still goes through Marketing's step queue
 * (lib/marketing/execution.ts prepareStep) under its own Agent Controls level, so Ask me first still asks. Spending
 * (activate, resume, budget) is never part of a plan step: it needs the campaign's own ad-spend authorization. A plan
 * version saved before this keeps its original actions and stays draft-only until a person revises it.
 */
export const MARKETING_EXECUTION_ACTIONS = ["marketing.publish_post", "marketing.schedule_post", "marketing.create_paused_campaign", "marketing.pause_paid_campaign"] as const;
export const MARKETING_STEP_ACTIONS = [...MARKETING_ACTIONS, ...MARKETING_EXECUTION_ACTIONS] as const;
/** Whether a step's version may carry out approved work, or is an older draft-only one. */
export const executesApproved = (allowedActions: readonly string[]) => allowedActions.includes("marketing.publish_post") || allowedActions.includes("marketing.create_paused_campaign");
export const MARKETING_WITH_YOU = ["Turning a campaign on, its budget and every dollar of ad spend (each under the campaign's own ad-spend authorization), and launching anything on Meta.", "Approving each campaign before it's ready to launch, and any claim about your company."];

type Ctx = QueryCtx | MutationCtx;

export type Booked = { key: string; source: { table: "jobs" | "bookings"; id: string }; counted: boolean; campaign: string; at: number; words: string };

export type CampaignStages = { ready: number; live: number; readyNames: string[] };

/** Campaigns by stage: approved and waiting for the Owner, and launched. Drafts and ended ones aren't either. */
export function stagesOf(campaigns: Pick<Doc<"marketingCampaigns">, "state" | "launch" | "name" | "archivedAt">[]): CampaignStages {
  const ready = campaigns.filter((row) => row.state === "approved" && !row.launch && !row.archivedAt);
  return { ready: ready.length, live: campaigns.filter((row) => row.state === "launched").length, readyNames: ready.map((row) => row.name) };
}

/**
 * Booked records whose attribution names one of the company's launched campaigns, touched at or after `since`.
 * One per record: a visit is keyed by its job, a booking without a visit yet by the booking.
 */
export async function campaignBookings(ctx: Ctx, companyId: Id<"companies">, since: number): Promise<{ booked: Booked[]; stages: CampaignStages; partial: boolean }> {
  const campaigns = await ctx.db
    .query("marketingCampaigns")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(201);
  const found = new Map<string, Booked>();
  let partial = campaigns.length > 200;
  for (const campaign of campaigns.slice(0, 200)) {
    if (!campaign.launch) continue;
    const touches = await ctx.db
      .query("marketingTouches")
      .withIndex("by_campaign", (q) => q.eq("companyId", companyId).eq("campaignId", campaign._id).gte("at", since))
      .take(501);
    if (touches.length > 500) partial = true;
    for (const touch of touches.slice(0, 500)) {
      const row = await bookedFrom(ctx, companyId, touch);
      if (!row) continue;
      const held = found.get(row.key);
      // Two touches for one record: counted once, under the earliest touch.
      if (held && held.at <= touch.at) continue;
      found.set(row.key, {
        ...row,
        campaign: campaign.name,
        at: touch.at,
        words: row.counted ? `Booked through "${campaign.name}".` : `Booked through "${campaign.name}", then cancelled: no longer counts.`,
      });
    }
  }
  return { booked: [...found.values()], stages: stagesOf(campaigns.slice(0, 200)), partial };
}

async function bookedFrom(ctx: Ctx, companyId: Id<"companies">, touch: Doc<"marketingTouches">): Promise<Omit<Booked, "campaign" | "at" | "words"> | null> {
  if (touch.kind === "booking_session") {
    const id = ctx.db.normalizeId("bookingSessions", touch.recordId);
    const session = id ? await ctx.db.get(id) : null;
    if (!session || session.companyId !== companyId || !session.jobId) return null;
    const job = await ctx.db.get(session.jobId);
    if (!job || job.companyId !== companyId) return null;
    return { key: `job:${job._id}`, source: { table: "jobs", id: job._id }, counted: job.status !== "cancelled" };
  }
  const id = ctx.db.normalizeId("salesOpportunities", touch.recordId);
  const opportunity = id ? await ctx.db.get(id) : null;
  if (!opportunity || opportunity.companyId !== companyId || !opportunity.bookingId) return null;
  const booking = await ctx.db.get(opportunity.bookingId);
  if (!booking || booking.companyId !== companyId) return null;
  // Requested or awaiting: not booked yet, not shown. Confirmed counts; cancelled is shown and not counted.
  if (booking.status !== "confirmed" && booking.status !== "cancelled") return null;
  const job = booking.jobId ? await ctx.db.get(booking.jobId) : null;
  const cancelled = booking.status === "cancelled" || job?.status === "cancelled";
  return job ? { key: `job:${job._id}`, source: { table: "jobs", id: job._id }, counted: !cancelled } : { key: `booking:${booking._id}`, source: { table: "bookings", id: booking._id }, counted: !cancelled };
}
