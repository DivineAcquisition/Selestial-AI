/**
 * A visit's checklist as areas: grouping, counting and limits (docs/field/01-checklists.md). Pure, so the cleaner's page,
 * the office, the customer's page, the public resource and the server all count and group the same records the same way.
 *
 * Grouping keeps each row object whole. A row's identity and state come from the row itself, never from its words or
 * its place on the screen.
 */

/** What an area without a name is called. */
export const GENERAL = "General";

export type Area<T> = {
  /** Tells this area from every other on the visit, two with the same name included. Never shown. */
  key: string;
  /** The issued area's own id, when the checklist has one. */
  id: string | null;
  name: string;
  /** The rows themselves, in the order they were given, with where each one was. */
  rows: { row: T; index: number }[];
};

/**
 * Rows as areas, in the order each area is first seen. An area with an id is matched by it alone, so two "Restroom"
 * zones stay two areas. Rows from before areas had ids are matched by their trimmed name.
 */
export function groupAreas<T extends { section?: string | null; areaKey?: string | null }>(rows: readonly T[], unnamed: string = GENERAL): Area<T>[] {
  const areas = new Map<string, Area<T>>();
  rows.forEach((row, index) => {
    const name = (row.section ?? "").trim() || unnamed;
    const id = row.areaKey || null;
    const key = id ? `id:${id}` : `name:${name}`;
    let area = areas.get(key);
    if (!area) areas.set(key, (area = { key, id, name, rows: [] }));
    area.rows.push({ row, index });
  });
  return [...areas.values()];
}

/** Tells apart areas that share a name, by where each comes among them: "Restroom (2 of 3)". By area key; other areas are left out. */
export function repeatedNames(areas: readonly Pick<Area<unknown>, "key" | "name">[]): Map<string, string> {
  const same = (name: string) => areas.filter((area) => area.name.toLowerCase() === name.toLowerCase());
  return new Map(areas.flatMap((area) => (same(area.name).length > 1 ? [[area.key, `${area.name} (${same(area.name).indexOf(area) + 1} of ${same(area.name).length})`] as const] : [])));
}

export type Totals = { total: number; done: number; skipped: number; left: number; /** Done and skipped with a reason. Never "done". */ reviewed: number };
type Answered = { state: "pending" | "done" | "skipped"; skipReason?: string | null };

/** A skip counts as an answer only with a reason someone can read. */
export const MIN_REASON = 3;
export const validReason = (reason: string | null | undefined): boolean => (reason ?? "").trim().length >= MIN_REASON;

export function totalsOf(items: readonly Answered[]): Totals {
  let done = 0;
  let skipped = 0;
  for (const item of items) {
    if (item.state === "done") done += 1;
    else if (item.state === "skipped" && validReason(item.skipReason)) skipped += 1;
  }
  return { total: items.length, done, skipped, left: items.length - done - skipped, reviewed: done + skipped };
}

/** "3 done · 1 skipped · 0 left". */
export const totalsWords = (t: Totals): string => `${t.done} done · ${t.skipped} skipped · ${t.left} left`;
/** The label a full bar needs: "4 of 4 reviewed". */
export const reviewedWords = (t: Totals): string => `${t.reviewed} of ${t.total} reviewed`;

// ── Limits ──────────────────────────────────────────────────────────────────────────────────────────

/** Tasks one saved checklist may have. A visit can hold more once property and contract tasks are on it. */
export const TEMPLATE_TASKS = 200;
/** Areas on one checklist that can carry a rule of their own. */
export const AREA_RULES = 40;
/** Read this many so a visit issued before these limits, or grown since, is read whole. */
export const CHECKLIST_READ = 1000;
export const EVIDENCE_READ = 1000;

/** Photos of one kind for the whole visit (before, after, an issue), as it has always been. */
export const KIND_PHOTOS = 30;
/** Photos of one task, and of one area before or after. */
export const TASK_PHOTOS = 10;
export const AREA_PHOTOS = 10;
/** Photos on one visit. Room for every required photo is kept free inside it, so an optional one never takes it. */
export const VISIT_PHOTOS = 600;

export type AreaRule = { key: string; name: string; photos: boolean; confirm: boolean };
export type PhotoTarget = { kind: "before" | "after" | "item" | "issue"; itemId?: string; areaKey?: string };
type Photo = { kind: PhotoTarget["kind"]; checklistItemId?: string; areaKey?: string };

const needsPair = (area: AreaRule) => area.photos || area.confirm;

/**
 * Why one more photo is refused, or null. A photo that fills something still required is always taken. Any other is
 * taken only while the visit keeps room for everything still required.
 */
export function photoRefusal(target: PhotoTarget, visit: { photos: readonly Photo[]; /** This cleaner's own, where before and after photos are asked of each cleaner. */ own?: readonly Photo[]; items: readonly { _id: string; requiresPhoto: boolean }[]; areas: readonly AreaRule[]; before: number; after: number }): string | null {
  const { photos } = visit;
  const counted = visit.own ?? photos;
  const ofItem = (id: string) => photos.filter((p) => p.kind === "item" && p.checklistItemId === id).length;
  const ofArea = (key: string, kind: "before" | "after") => photos.filter((p) => p.kind === kind && p.areaKey === key).length;
  const ofKind = (kind: PhotoTarget["kind"]) => counted.filter((p) => p.kind === kind).length;
  const general = (kind: "before" | "after" | "issue") => counted.filter((p) => p.kind === kind && !p.areaKey).length;

  let fills = false;
  if (target.kind === "item") {
    const has = ofItem(target.itemId ?? "");
    if (has >= TASK_PHOTOS) return `This task already has ${TASK_PHOTOS} photos.`;
    fills = has === 0 && visit.items.some((item) => item._id === target.itemId && item.requiresPhoto);
  } else if (target.areaKey) {
    const kind = target.kind as "before" | "after";
    const has = ofArea(target.areaKey, kind);
    if (has >= AREA_PHOTOS) return `This area already has ${AREA_PHOTOS} ${kind} photos.`;
    fills = has === 0 && visit.areas.some((area) => area.key === target.areaKey && needsPair(area));
  } else {
    if (general(target.kind) >= KIND_PHOTOS) return `This job already has ${KIND_PHOTOS} photos of this kind.`;
    if (target.kind !== "issue") fills = ofKind(target.kind) < visit[target.kind];
  }
  if (fills) return null;

  const reserved =
    visit.items.filter((item) => item.requiresPhoto && ofItem(item._id) === 0).length +
    visit.areas.filter(needsPair).reduce((sum, area) => sum + (ofArea(area.key, "before") ? 0 : 1) + (ofArea(area.key, "after") ? 0 : 1), 0) +
    Math.max(0, visit.before - ofKind("before")) +
    Math.max(0, visit.after - ofKind("after"));
  return photos.length + reserved >= VISIT_PHOTOS ? "This visit has as many photos as it can hold with room for the required ones. Remove one you don't need, or add the required photos first." : null;
}

// ── An area's own rule ──────────────────────────────────────────────────────────────────────────────

export const AREA_OUTCOMES = ["complete", "partial", "not_done"] as const;
export type AreaOutcome = (typeof AREA_OUTCOMES)[number];
export const OUTCOME_WORDS: Record<AreaOutcome, string> = { complete: "Complete", partial: "Partial", not_done: "Not done" };

/** The photos an area is still missing, in words, or null. */
export function missingPair(before: number, after: number): string | null {
  if (before > 0 && after > 0) return null;
  return before === 0 && after === 0 ? "before and after photos" : before === 0 ? "a before photo" : "an after photo";
}
