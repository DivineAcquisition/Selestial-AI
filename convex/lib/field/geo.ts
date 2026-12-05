/**
 * Where a property is on the Live Jobs map, and why it may not be.
 *
 * Two sources, kept apart:
 *  - `properties.geo`: found by the US Census Bureau's public geocoder (lib/geocode.ts). US government data,
 *    so it may be kept; it holds only for the exact address it was found for.
 *  - `properties.address.lat/lng`: set with the address, when a person picked it from Google address search
 *    (it then has a place id) or when coverage located it (lib/locate.ts, the same Census geocoder).
 *
 * A property with neither stays in every list and appears under "Address needs attention" with the reason.
 * Nothing is placed at a ZIP centroid or a city center: an approximate pin would look like a precise one.
 */
import type { Doc } from "../../_generated/dataModel";

type Address = Doc<"properties">["address"];

/** The address as one normalized string. A location found for another string no longer holds. */
export function addressKey(address: Pick<Address, "line1" | "city" | "region" | "postalCode">): string {
  return [address.line1, address.city, address.region, address.postalCode].map((part) => part.trim().toLowerCase().replace(/\s+/g, " ")).join("|");
}

export type MapPoint = { lat: number; lng: number; source: "census" | "address_search" };
export type Unmapped = { why: "not_located_yet" | "no_match" | "lookup_unavailable" | "address_incomplete" | "address_changed"; words: string };

const WORDS: Record<Unmapped["why"], string> = {
  not_located_yet: "Not looked up yet. Locating runs in the background, or choose Locate.",
  no_match: "The address could not be found. Check the street and ZIP on the property.",
  lookup_unavailable: "The address lookup did not answer. It is tried again later.",
  address_incomplete: "The address is missing a street or a ZIP code.",
  address_changed: "The address changed since it was located. It is looked up again.",
};

function valid(lat: unknown, lng: unknown): lat is number {
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

/** The property's point on the map, or why there is none. */
export function mapPoint(property: Pick<Doc<"properties">, "address" | "geo" | "geoMiss">): { point: MapPoint } | { unmapped: Unmapped } {
  const key = addressKey(property.address);
  if (property.geo && property.geo.forAddress === key && valid(property.geo.lat, property.geo.lng)) return { point: { lat: property.geo.lat, lng: property.geo.lng, source: "census" } };
  // Set with the address: from address search (it has a place id), or from the coverage lookup (lib/locate.ts).
  if (valid(property.address.lat, property.address.lng)) return { point: { lat: property.address.lat!, lng: property.address.lng!, source: property.address.placeId ? "address_search" : "census" } };
  const why: Unmapped["why"] = !property.address.line1.trim() || !(property.address.postalCode.trim() || property.address.city.trim())
    ? "address_incomplete"
    : property.geoMiss?.forAddress === key
      ? property.geoMiss.why === "no_match"
        ? "no_match"
        : "lookup_unavailable"
      : property.geo && property.geo.forAddress !== key
        ? "address_changed"
        : "not_located_yet";
  return { unmapped: { why, words: WORDS[why] } };
}

/** Whether a lookup should be tried now: never for an incomplete address, and a miss waits before it is retried. */
export function needsLookup(property: Pick<Doc<"properties">, "address" | "geo" | "geoMiss">, now: number): boolean {
  const found = mapPoint(property);
  if ("point" in found && found.point.source === "census") return false;
  if ("unmapped" in found && found.unmapped.why === "address_incomplete") return false;
  const key = addressKey(property.address);
  if (property.geoMiss?.forAddress === key) {
    const wait = property.geoMiss.why === "no_match" ? 7 * 24 * 3_600_000 : 3_600_000;
    if (now - property.geoMiss.at < wait) return false;
  }
  return true;
}
