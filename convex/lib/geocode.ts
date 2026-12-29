/**
 * Finding the map location of a typed US address, for coverage circles (lib/coverage.ts), when no
 * address-search suggestion was picked. It uses the US Census Bureau's public geocoder, which needs no
 * key and keeps no account: only the address text is sent. It runs only when the company has a circle
 * that needs the location, never for every address.
 *
 * A match is a location, not a verification that anyone lives there or that the company serves it.
 */

export const CENSUS_URL = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";

export type GeocodeAddress = { line1: string; city: string; region: string; postalCode: string };

export type GeocodeResult = { lat: number; lng: number; matched: string } | null;

export function oneLine(address: GeocodeAddress): string {
  return [address.line1, address.city, [address.region, address.postalCode].filter(Boolean).join(" ")].map((part) => part.trim()).filter(Boolean).join(", ");
}

export function censusUrl(address: GeocodeAddress): string {
  const params = new URLSearchParams({ address: oneLine(address), benchmark: "Public_AR_Current", format: "json" });
  return `${CENSUS_URL}?${params.toString()}`;
}

/** The first match in the Census geocoder's answer. Pure, so it is tested against its real shape. */
export function parseCensus(body: unknown): GeocodeResult {
  const match = (body as { result?: { addressMatches?: { matchedAddress?: string; coordinates?: { x?: number; y?: number } }[] } } | null)?.result?.addressMatches?.[0];
  const lng = match?.coordinates?.x;
  const lat = match?.coordinates?.y;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, matched: match?.matchedAddress ?? "" };
}

/** Looks the address up. Null when there is no match or the service does not answer in time. */
export async function geocodeUS(address: GeocodeAddress, fetcher: typeof fetch = fetch): Promise<GeocodeResult> {
  if (!address.line1.trim() || !(address.postalCode.trim() || (address.city.trim() && address.region.trim()))) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetcher(censusUrl(address), { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    return parseCensus(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const ZIP_URL = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1/query";

/** The middle of a ZIP code in the Census map service's answer ("+39.2681230"). Pure, like parseCensus. */
export function parseZip(body: unknown): { lat: number; lng: number } | null {
  const row = (body as { features?: { attributes?: { INTPTLAT?: unknown; INTPTLON?: unknown } }[] } | null)?.features?.[0]?.attributes;
  if (typeof row?.INTPTLAT !== "string" || typeof row.INTPTLON !== "string") return null;
  const [lat, lng] = [Number(row.INTPTLAT), Number(row.INTPTLON)];
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** Roughly where a US ZIP code is, for an address the map doesn't know. Only the five digits are sent. Null when it can't be told. */
export async function locateZip(postalCode: string, fetcher: typeof fetch = fetch): Promise<{ lat: number; lng: number } | null> {
  const zip = postalCode.trim().slice(0, 5);
  if (!/^\d{5}$/.test(zip)) return null;
  const params = new URLSearchParams({ where: `ZCTA5='${zip}'`, outFields: "INTPTLAT,INTPTLON", returnGeometry: "false", f: "json" });
  try {
    const response = await fetcher(`${ZIP_URL}?${params.toString()}`, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
    return response.ok ? parseZip(await response.json()) : null;
  } catch {
    return null;
  }
}
