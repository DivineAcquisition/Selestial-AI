/**
 * A visit's checklist records: its tasks, its photos and the areas with a rule of their own. The one place they are
 * read and issued, so no screen or check sees a shorter list than another.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { CHECKLIST_READ, EVIDENCE_READ, groupAreas, repeatedNames } from "./areas";

type Ctx = QueryCtx | MutationCtx;
type Visit = Pick<Doc<"jobs">, "_id" | "companyId">;

export async function jobChecklist(ctx: Ctx, job: Visit): Promise<Doc<"checklistItems">[]> {
  return ctx.db
    .query("checklistItems")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(CHECKLIST_READ);
}

export async function jobEvidence(ctx: Ctx, job: Visit): Promise<Doc<"evidence">[]> {
  return ctx.db
    .query("evidence")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(EVIDENCE_READ);
}

/** The visit's areas that ask for photos or the lead's confirmation. Empty on every ordinary visit. */
export async function jobAreas(ctx: Ctx, job: Visit): Promise<Doc<"checklistAreas">[]> {
  return ctx.db
    .query("checklistAreas")
    .withIndex("by_company_job", (q) => q.eq("companyId", job.companyId).eq("jobId", job._id))
    .take(100);
}

export type TemplateArea = { id: string; name: string; photos: boolean; confirm: boolean };
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Puts a checklist's area rules on a visit as they are now. A later change to the checklist doesn't reach it. */
export async function issueAreas(ctx: MutationCtx, job: Visit, areas: readonly TemplateArea[]): Promise<void> {
  const there = new Set((await jobAreas(ctx, job)).map((row) => row.key));
  let order = there.size;
  for (const area of areas) {
    if ((!area.photos && !area.confirm) || there.has(area.id)) continue;
    await ctx.db.insert("checklistAreas", { companyId: job.companyId, jobId: job._id, key: area.id, order: order++, name: area.name, photos: area.photos, confirm: area.confirm });
  }
}

/** What to call each issued area where its name alone could mean two: by the area's id, "Restroom (2 of 3)". */
export function areaNames(items: readonly Doc<"checklistItems">[], areas: readonly Doc<"checklistAreas">[]): (area: Pick<Doc<"checklistAreas">, "key" | "name">) => string {
  const shown = groupAreas([...items].sort((a, b) => a.order - b.order));
  const bare = areas.filter((area) => !shown.some((row) => row.id === area.key)).map((area) => ({ key: `id:${area.key}`, name: area.name }));
  const repeated = repeatedNames([...shown, ...bare]);
  return (area) => repeated.get(`id:${area.key}`) ?? area.name;
}

/**
 * The lead said an area was complete, and one of its tasks was opened again since: it isn't confirmed any more. Partial and
 * not done stand, since they still describe it.
 */
export async function reopenArea(ctx: MutationCtx, job: Visit, areaKey: string | undefined): Promise<void> {
  const area = areaKey ? (await jobAreas(ctx, job)).find((row) => row.key === areaKey) : undefined;
  if (area?.outcome?.status === "complete") await ctx.db.patch(area._id, { outcome: undefined, revision: (area.revision ?? 0) + 1 });
}

/** The one issued area a task's words name. Two areas with that name, or none, and the task keeps only its words. */
export function areaNamed(areas: readonly Pick<Doc<"checklistAreas">, "key" | "name">[], section: string | undefined): string | undefined {
  const named = section ? areas.filter((area) => same(area.name, section)) : [];
  return named.length === 1 ? named[0].key : undefined;
}

/** A contract's visit takes the rules the service's checklist sets for the zones that are on it. */
export function rulesFor(areas: readonly TemplateArea[] | undefined, sections: readonly (string | undefined)[]): TemplateArea[] {
  return (areas ?? []).filter((area) => (areas ?? []).filter((other) => same(other.name, area.name)).length === 1 && sections.some((section) => section !== undefined && same(section, area.name)));
}

export type AreaId = Id<"checklistAreas">;
