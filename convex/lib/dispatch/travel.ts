/**
 * How far apart two properties are, and about how long the drive takes: the drive time Google last gave for the two
 * where one is on file (convex/googleRoutes.ts), and otherwise an estimate from the straight line between them. Every
 * place that shows it says "about". A property that is not on the map (lib/field/geo.ts) has no distance: nothing here
 * is ever zero because something is missing.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { milesBetween } from "../coverage";
import { mapPoint } from "../field/geo";

export type Point = { lat: number; lng: number };

/** Roads are longer than a straight line, and a town is driven at about this speed. Rounded up to five minutes. */
export const ROAD_FACTOR = 1.3;
export const TOWN_MPH = 25;

export function pointOf(property: Pick<Doc<"properties">, "address" | "geo" | "geoMiss"> | null | undefined): Point | null {
  const found = property ? mapPoint(property) : null;
  return found && "point" in found ? { lat: found.point.lat, lng: found.point.lng } : null;
}

/** Miles between two places, straight line, to one decimal. Null when either is not on the map. */
export function milesApart(a: Point | null, b: Point | null): number | null {
  return a && b ? Math.round(milesBetween(a, b) * 10) / 10 : null;
}

/** Estimated minutes to drive between two places, or null when either is not on the map. */
export function driveMinutes(a: Point | null, b: Point | null): number | null {
  if (!a || !b) return null;
  return Math.ceil(((milesBetween(a, b) * ROAD_FACTOR) / TOWN_MPH) * 12) * 5;
}

const about100m = (value: number) => Math.round(value * 1000) / 1000;
/** A pair of points, rounded to about 100 m, so nearby addresses share one answer. */
export const pairKey = (a: Point, b: Point) => `${about100m(a.lat)},${about100m(a.lng)}>${about100m(b.lat)},${about100m(b.lng)}`;
const FRESH = 7 * 24 * 3_600_000;

/** Minutes to drive between two places, either way round: Google's recent answer when there is one, or the estimate. */
export async function driveBetween(ctx: Pick<QueryCtx | MutationCtx, "db">, companyId: Id<"companies">, a: Point | null, b: Point | null): Promise<number | null> {
  if (!a || !b) return null;
  for (const key of [pairKey(a, b), pairKey(b, a)]) {
    const leg = await ctx.db
      .query("googleTravel")
      .withIndex("by_company_pair", (q) => q.eq("companyId", companyId).eq("pairKey", key))
      .first();
    if (leg?.ok && leg.seconds !== undefined && leg.fetchedAt > Date.now() - FRESH) return Math.ceil(leg.seconds / 300) * 5;
  }
  return driveMinutes(a, b);
}
