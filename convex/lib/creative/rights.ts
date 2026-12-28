/**
 * What an asset is made of and whether it may be used, answered from everything it was made from. One place for the
 * question, asked again at each step that matters: pricing, approval, making, delivery, ad approval and the campaign.
 *
 * Permission is recorded on an original. Anything composed from it, however many layers up, depends on it: withdraw it
 * and every ad made from that photo stops being usable. A source that can't be found, or a chain too long to follow,
 * counts as a real photo without permission, so doubt never lets one through.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

type Ctx = QueryCtx | MutationCtx;
/** More sources than any ad has. Past it the answer is no. */
const MOST = 200;

export type Rights = {
  /** Holds a real job photo or footage somewhere in it. */
  real: boolean;
  /** Holds something a model made. */
  generated: boolean;
  /** Real originals in it nobody has recorded permission for. */
  missing: { assetId: Id<"mediaAssets">; label: string }[];
  /** A source is gone, belongs elsewhere or couldn't be followed. */
  broken: boolean;
  /** Changes whenever any permission or source under it does. */
  stamp: string;
  /** It and everything it was made from, once each. */
  rows: Doc<"mediaAssets">[];
};

export async function rightsOf(ctx: Ctx, asset: Doc<"mediaAssets">): Promise<Rights> {
  const seen = new Set<string>([asset._id]);
  const queue: Doc<"mediaAssets">[] = [asset];
  const marks: string[] = [];
  const out: Rights = { real: false, generated: false, missing: [], broken: false, stamp: "", rows: [] };
  for (let row = queue.shift(); row; row = queue.shift()) {
    out.rows.push(row);
    // Made here, or made with AI elsewhere and brought in.
    if (row.origin === "generated" || row.generation !== undefined || row.imported !== undefined) out.generated = true;
    // A logo is the company's own mark and a voice is made from words. Any other original is real work.
    if (row.origin === "original" && row.kind !== "logo") {
      out.real = true;
      if (!row.marketingPermission) out.missing.push({ assetId: row._id, label: row.label });
    }
    marks.push(`${row._id}:${row.marketingPermission?.at ?? 0}:${row.archivedAt ? 1 : 0}:${row.adApproval?.state === "not_for_ads" ? "n" : ""}`);
    // A made picture's own sources are never real work (lib/ai/media.ts), but they are followed all the same.
    for (const sourceId of row.sources ?? []) {
      if (seen.has(sourceId)) continue;
      if (seen.size >= MOST) {
        out.broken = true;
        break;
      }
      seen.add(sourceId);
      const source = await ctx.db.get(sourceId);
      if (!source || source.companyId !== asset.companyId) out.broken = true;
      else queue.push(source);
    }
  }
  // Followed from the bottom up, everything is reached. What isn't is part of a loop, and a loop has no beginning to ask about.
  const settled = new Set<string>();
  for (let size = -1; size !== settled.size; ) {
    size = settled.size;
    for (const row of out.rows) if ((row.sources ?? []).every((id) => settled.has(id))) settled.add(row._id);
  }
  if (settled.size < out.rows.length) out.broken = true;
  if (out.broken) out.real = true;
  out.stamp = marks.sort().join("|");
  return out;
}

/** Whether every real photo in it may be used in marketing. */
export const permitted = (rights: Rights): boolean => !rights.broken && rights.missing.length === 0;

/** Why it can't be used in an ad, or null. */
export async function adProblem(ctx: Ctx, asset: Doc<"mediaAssets"> | null, companyId: Id<"companies">): Promise<string | null> {
  if (!asset || asset.companyId !== companyId) return "A picture in this ad is no longer in Creative Studio.";
  if (asset.archivedAt !== undefined) return `"${asset.label}" is archived. Restore it or choose another.`;
  if (asset.adApproval?.state === "not_for_ads") return `"${asset.label}" is marked not for ads.`;
  const rights = await rightsOf(ctx, asset);
  if (rights.broken) return `"${asset.label}" was made from something that is no longer here, so it can't be used.`;
  if (rights.missing.length) return `"${rights.missing[0].label}" is a real job photo without permission to use it in marketing.`;
  return null;
}

export type Provenance = "real" | "generated" | "mixed" | "own";
/** What an asset is, for its label: real work, made by AI, both, or neither (a logo, words on a color). */
export const provenanceOf = (rights: Rights): Provenance => (rights.real && rights.generated ? "mixed" : rights.real ? "real" : rights.generated ? "generated" : "own");
