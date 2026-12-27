/** A check a person did, recorded on a visit's review against the requirements it satisfies. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";

type Review = Doc<"qualityReviews">;

export async function markChecked(ctx: MutationCtx, r: Review, which: (result: Review["results"][number]) => boolean, note: string): Promise<number> {
  let marked = 0;
  const results = r.results.map((x) => {
    if (!which(x) || (x.outcome !== "unverifiable" && x.outcome !== "missing")) return x;
    marked += 1;
    return { ...x, outcome: "met" as const, detail: `Checked by a person: ${note.slice(0, 300)}` };
  });
  const required = results.filter((x) => x.level === "required" && x.outcome !== "not_applicable" && x.outcome !== "waived");
  await ctx.db.patch(r._id, { results, completeness: { ...r.completeness, met: required.filter((x) => x.outcome === "met").length, missing: required.filter((x) => x.outcome === "missing").length, unverifiable: required.filter((x) => x.outcome === "unverifiable").length }, updatedAt: Date.now() });
  return marked;
}
