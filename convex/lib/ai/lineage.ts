/**
 * Why a file in Creative Studio can't be put in an ad, in words, for ad creative sets (docs/marketing/11-ad-creative-sets.md).
 * What it was made from is followed by lib/creative/rights.ts, the one place that answers it; this adds the words, the
 * files at the bottom of the chain, and `strict`.
 *
 * `strict` is for something being made or approved now: it also refuses a source that was archived or kept out of ads.
 * A finished composition already in use keeps working when a source is only archived.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { rightsOf } from "../creative/rights";

type Asset = Doc<"mediaAssets">;
export type Lineage = {
  /** Shows real work somewhere: a real job photo, footage, or an upload that isn't a logo. */
  real: boolean;
  /** Contains something a model made, wherever it was made. */
  generated: boolean;
  /** Everything it rests on may be used in marketing. */
  permitted: boolean;
  problems: string[];
  /** The files at the bottom of the chain, once each. */
  roots: Asset[];
};

export async function lineageOf(ctx: QueryCtx | MutationCtx, asset: Asset, options: { strict?: boolean } = {}): Promise<Lineage> {
  const rights = await rightsOf(ctx, asset);
  const problems = new Set<string>();
  if (rights.broken) problems.add(`Something "${asset.label}" was made from is gone or can't be followed.`);
  for (const row of rights.rows) {
    if (options.strict && row.archivedAt !== undefined) problems.add(`"${row.label}" is archived. Restore it or choose another.`);
    if (options.strict && row.adApproval?.state === "not_for_ads") problems.add(`"${row.label}" was kept out of ads.`);
    // A picture drawn only from words has nothing under it, and says so in its record. Anything else composed lost its record.
    if (row.origin === "composed" && !row.sources?.length && row.creative === undefined && row.ad === undefined) problems.add(`What "${row.label}" was made from isn't recorded.`);
  }
  for (const { label } of rights.missing) problems.add(`"${label}" is real work without permission to use it in marketing.`);
  return { real: rights.real, generated: rights.generated, permitted: problems.size === 0, problems: [...problems], roots: rights.rows.filter((row) => row.origin === "original" || !row.sources?.length) };
}
