/**
 * What a file in Creative Studio was made from, all the way down, read when it is about to be used. A picture made from
 * real photos rests on each of them: one whose permission was withdrawn, that is gone, or that belongs to someone else
 * stops everything made from it. Anything that can't be followed to its end is refused, never assumed to be fine.
 *
 * `strict` is for something being made or approved now (docs/marketing/11-ad-creative-sets.md): it also refuses a source that
 * was archived or kept out of ads. A finished composition already in use keeps working when a source is only archived.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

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
const DEEPEST = 8;

export async function lineageOf(ctx: QueryCtx | MutationCtx, asset: Asset, options: { strict?: boolean } = {}): Promise<Lineage> {
  const problems = new Set<string>();
  const roots = new Map<Id<"mediaAssets">, Asset>();
  let real = false;
  let generated = false;
  const walk = async (row: Asset, path: readonly string[]): Promise<void> => {
    if (row.companyId !== asset.companyId) return void problems.add("It was made from a file that isn't this company's.");
    if (options.strict && row.archivedAt !== undefined) problems.add(`"${row.label}" is archived. Restore it or choose another.`);
    if (options.strict && row.adApproval?.state === "not_for_ads") problems.add(`"${row.label}" was kept out of ads.`);
    if (row.origin === "generated" || row.generation !== undefined || row.imported !== undefined) generated = true;
    if (row.origin === "original") {
      roots.set(row._id, row);
      if (row.kind === "logo") return;
      real = true;
      if (!row.marketingPermission) problems.add(`"${row.label}" is real work without permission to use it in marketing.`);
      return;
    }
    const sources = row.sources ?? [];
    if (!sources.length) {
      roots.set(row._id, row);
      // A picture drawn only from words has nothing under it, and says so in its layout. Anything else composed lost its record.
      if (row.origin === "composed" && row.creative === undefined) problems.add(`What "${row.label}" was made from isn't recorded.`);
      return;
    }
    for (const id of sources) {
      if (path.includes(id) || path.length >= DEEPEST) {
        problems.add(`What "${row.label}" was made from can't be followed.`);
        real = true;
        continue;
      }
      const source = await ctx.db.get(id);
      if (!source) {
        problems.add(`Something "${row.label}" was made from is gone.`);
        real = true;
        continue;
      }
      await walk(source, [...path, id]);
    }
  };
  await walk(asset, [asset._id]);
  return { real, generated, permitted: problems.size === 0, problems: [...problems], roots: [...roots.values()] };
}
