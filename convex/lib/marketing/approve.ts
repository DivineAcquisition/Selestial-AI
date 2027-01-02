/** Approving a campaign's version: the one way it happens, from the campaign's page and from a launch across channels. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { supersedeAuthorizations } from "../../marketingSpend";
import { recordEvent, type Actor } from "../events";
import { versionOf } from "./campaigns";

/** Freezes a version as the approved one. The caller has checked who approves it and that nothing blocks it. It authorizes no spending. */
export async function approveVersion(ctx: MutationCtx, campaign: Doc<"marketingCampaigns">, version: Doc<"marketingCampaignVersions">, memberId: Id<"members">) {
  const now = Date.now();
  const by: Actor = { kind: "member", memberId };
  const previous = await versionOf(ctx, campaign, campaign.approvedVersionId);
  if (previous && previous._id !== version._id) await ctx.db.patch(previous._id, { state: "superseded", updatedAt: now });
  await ctx.db.patch(version._id, { state: "approved", approvedBy: memberId, approvedAt: now, updatedAt: now });
  const live = campaign.state === "launched" || campaign.state === "ended";
  await ctx.db.patch(campaign._id, { approvedVersionId: version._id, approvedBy: memberId, approvedAt: now, ...(live ? {} : { state: "approved" as const }), updatedAt: now });
  // A new version is a material change: spending authorized for the old one covers nothing now.
  await supersedeAuthorizations(ctx, campaign._id, version._id, by);
  await recordEvent(ctx, { companyId: campaign.companyId, type: "marketing.campaign_approved", actor: by, subject: { table: "marketingCampaigns", id: campaign._id }, data: { version: version.number, channel: version.stages.channel.channel ?? null } });
}
