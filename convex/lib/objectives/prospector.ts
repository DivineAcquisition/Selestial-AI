/**
 * Prospector objective: "book N walkthroughs with new commercial accounts by a date" (a target). Counted, from the
 * records Prospector already keeps (lib/prospector/outcomes.ts): a business Prospector handed to Sales whose first
 * walkthrough (an assessment saved on the calendar with a time) was made after the handoff and after the start. Each
 * business counts once, however many walkthroughs it books. A request, a sent link or a reply is progress, never a
 * walkthrough. A walkthrough cancelled before it happens stops counting, and says so.
 *
 * Outreach stays gated exactly as the Owner set it up: nothing is sent until Prospector's setup is confirmed, its
 * first email approved and its sender details are in place, and the objective never raises the monthly credit limit
 * or the outreach level the Owner chose.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const PROSPECTOR_KIND = "prospector.walkthroughs";
export const PROSPECTOR_METRIC = { key: "walkthroughs_booked", version: "walkthroughs-booked-2026-12-14", unit: "walkthroughs" } as const;
export const PROSPECTOR_ACTIONS = ["prospector.research_accounts", "prospector.find_contacts", "prospector.send_outreach", "prospector.send_follow_up", "prospector.reply_and_qualify", "prospector.hand_off"] as const;
export const PROSPECTOR_WITH_YOU = ["Prospector's targets, monthly credit limit and outreach level: the objective never changes them.", "Pricing, proposals and the walkthrough itself: Sales and your team."];

type Ctx = QueryCtx | MutationCtx;

/** Why outreach can't run yet, in words, or null when it can. Mirrors Prospector's own gate; it never loosens it. */
export function outreachGate(settings: Pick<Doc<"prospectorSettings">, "status" | "confirmedAt" | "firstEmailApprovedAt" | "senderName" | "postalAddress" | "outreachPausedUntil"> | null, now: number): string | null {
  if (!settings || settings.status !== "active" || settings.confirmedAt === undefined) return "Finish Prospector's setup and confirm its strategy first: who it looks for, its monthly credit limit and how outreach is approved.";
  if (!settings.senderName || !settings.postalAddress) return "Add the sender name and postal address every prospecting email carries, in Prospector's setup.";
  if (settings.firstEmailApprovedAt === undefined) return "Approve one of Prospector's first emails: nothing goes out until you have.";
  if (settings.outreachPausedUntil !== undefined && settings.outreachPausedUntil > now) return "New outreach is paused in Prospector. Research, replies and handoffs continue.";
  return null;
}

export type Walkthrough = { key: string; organizationId: Id<"prospectorOrganizations">; assessmentId: Id<"assessments">; name: string; at: number; counted: boolean; words: string };

/**
 * Businesses handed to Sales whose first walkthrough after the handoff was saved after `since`. A cancelled one is
 * returned uncounted, so an earlier count is corrected rather than silently dropped.
 */
export async function walkthroughsSince(ctx: Ctx, companyId: Id<"companies">, since: number): Promise<{ rows: Walkthrough[]; handedOff: number; partial: boolean }> {
  const handed = (
    await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_stage", (q) => q.eq("companyId", companyId))
      .take(2001)
  ).filter((org) => org.opportunityId && org.handedOffAt !== undefined);
  const partial = handed.length > 2000;
  const byCustomer = new Map<Id<"customers">, Doc<"prospectorOrganizations">>();
  for (const org of handed.slice(0, 2000)) {
    const opportunity = await ctx.db.get(org.opportunityId!);
    if (opportunity && opportunity.companyId === companyId && opportunity.customerId) byCustomer.set(opportunity.customerId, org);
  }
  const first = new Map<Id<"prospectorOrganizations">, Walkthrough>();
  for (const status of ["scheduled", "completed", "cancelled"] as const) {
    const rows = await ctx.db
      .query("assessments")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status).gte("updatedAt", since))
      .take(500);
    for (const row of rows) {
      const org = byCustomer.get(row.customerId);
      if (!org || row.scheduledAt === undefined || row.createdAt < since || row.createdAt < (org.handedOffAt ?? Infinity)) continue;
      const counted = status !== "cancelled";
      // A business counts once: its earliest walkthrough that still stands, or, if every one was cancelled, the first.
      const held = first.get(org._id);
      const better = !held || (counted && !held.counted) || (counted === held.counted && row.createdAt < held.at);
      if (!better) continue;
      first.set(org._id, {
        key: `organization:${org._id}`,
        organizationId: org._id,
        assessmentId: row._id,
        name: org.name,
        at: row.createdAt,
        counted,
        words: counted ? `${org.name}: walkthrough booked.` : `${org.name}: walkthrough cancelled, so it no longer counts.`,
      });
    }
  }
  return { rows: [...first.values()], handedOff: handed.length, partial };
}
