/**
 * An ad as a customer would see it, from the version being worked on: its first words, its button and its first picture. Read
 * by the lists, so a campaign can be shown as its ad. It decides and changes nothing: what may be used in an ad is
 * decided by the stage rules (stages.ts, campaigns.ts problemsFor).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { rightsOf } from "../creative/rights";
import { fileUrl } from "../files/intake";
import { META_CTA_WORDS } from "./spec";

export type AdPicture = { url: string; label: string; generated: boolean; video: boolean };
export type AdFace = { text: string; headline: string; description: string; button: string | null; keyword: string; dailyCents: number | null; host: string; picture: AdPicture | null };

/** The first chosen asset that can be shown now: this company's, not archived, and past its file check. */
export async function firstPicture(ctx: QueryCtx, companyId: Id<"companies">, ids: readonly string[]): Promise<AdPicture | null> {
  for (const raw of ids.slice(0, 6)) {
    const id = ctx.db.normalizeId("mediaAssets", raw);
    const asset = id ? await ctx.db.get(id) : null;
    if (!asset || asset.companyId !== companyId || asset.archivedAt !== undefined) continue;
    const url = await fileUrl(ctx, asset.storageId);
    if (url) return { url, label: asset.label, generated: (await rightsOf(ctx, asset)).generated, video: asset.kind === "video" };
  }
  return null;
}

const hostOf = (address: string): string => {
  try {
    return new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export async function adFace(ctx: QueryCtx, companyId: Id<"companies">, version: Doc<"marketingCampaignVersions"> | null): Promise<AdFace | null> {
  if (!version) return null;
  const { creative, offer, channel } = version.stages;
  return {
    text: creative.primaryTexts[0] ?? "",
    headline: creative.headlines[0] ?? offer.headline,
    description: creative.descriptions[0] ?? "",
    button: creative.cta ? META_CTA_WORDS[creative.cta] : null,
    keyword: creative.keywords[0] ?? "",
    dailyCents: channel.dailyBudgetCents ?? null,
    host: hostOf(channel.destinationUrl),
    picture: await firstPicture(ctx, companyId, creative.assetIds),
  };
}
