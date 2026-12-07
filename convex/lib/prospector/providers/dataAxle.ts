/**
 * Data Axle Places (decision 10): Selestial's own licensed account, platform-funded. Discovery only: physical
 * business locations with their own address and map location, which is what lets Prospector find a local branch
 * whose headquarters is elsewhere (decision 8, "target the local branch").
 *
 * NOT YET VERIFIED. Data Axle's technical documentation (platform.data-axle.com/api-docs) answered every request
 * with 403 on December 7, 2026; only its public API page could be read (Search, Match, Scan and other APIs; records
 * priced per thousand). The request and the field names below are Selestial's understanding of the Places Search
 * API and are isolated in `searchBody` and `placeOf`. Before DATA_AXLE_PLATFORM_USE is set to "approved", the
 * licensed account's own documentation must be checked against them and one low-volume search run by hand
 * (docs/prospector/04-launch.md). Until then the state is "Awaiting access" and nothing is ever called.
 *
 *  - POST {DATA_AXLE_BASE}/v1/places/search with the X-AUTH-TOKEN header (DATA_AXLE_API_TOKEN, server side only).
 *  - Only the attributes Prospector uses are asked for (`fields`), and at most `limit` records, never more.
 *  - Each returned record is billed by Data Axle. Its cost is recorded in micros when DATA_AXLE_RECORD_COST_MICROS
 *    says what one record costs Selestial; otherwise it is recorded as unknown, never as zero.
 *  - No contacts, emails or contact packages are requested.
 */
import { providerFetch } from "./transport";
import type { DiscoverAnswer, DiscoverInput, Failure, FoundCompany } from "./types";
import type { ProviderState } from "../spec";

const DEFAULT_BASE = "https://api.data-axle.com";

/** The attributes asked for, and nothing more. */
export const DATA_AXLE_FIELDS = ["infogroup_id", "name", "street", "city", "state", "postal_code", "latitude", "longitude", "phone", "website", "location_employee_count", "parent_infogroup_id"] as const;

export function dataAxleStatus(): { state: ProviderState; words: string } {
  if (!process.env.DATA_AXLE_API_TOKEN?.trim()) return { state: "not_configured", words: "Data Axle needs a licensing agreement before Selestial can offer it. Nothing is called until then." };
  if (process.env.DATA_AXLE_PLATFORM_USE?.trim() !== "approved") return { state: "awaiting_access", words: "Waiting for Selestial's Data Axle licence to be confirmed. Nothing is called until then." };
  return { state: "available", words: "Local business locations through Selestial's Data Axle licence, inside your Prospector limit." };
}

function base(): string {
  const configured = process.env.DATA_AXLE_BASE?.trim().replace(/\/+$/, "");
  return configured && /^https:\/\//.test(configured) ? configured : DEFAULT_BASE;
}

function micros(records: number): number | undefined {
  const per = Number(process.env.DATA_AXLE_RECORD_COST_MICROS);
  return Number.isFinite(per) && per > 0 ? Math.round(per * records) : undefined;
}

function failureFor(status: number): Failure {
  if (status === 401 || status === 403) return { kind: "failure", state: "missing_permission", words: "Data Axle refused Selestial's licence key. Selestial has been told; your other sources still work.", retry: false };
  if (status === 402 || status === 429) return { kind: "failure", state: "quota_exhausted", words: "Selestial's Data Axle allowance is used up for now. Prospector waits and uses your other sources meanwhile.", retry: true };
  if (status >= 500 || status === 0) return { kind: "failure", state: "temporarily_unavailable", words: "Data Axle isn't answering right now. Prospector tries again later.", retry: true };
  return { kind: "failure", state: "temporarily_unavailable", words: "Data Axle couldn't answer this request.", retry: false };
}

/** The search: in-business places in the given towns or states matching the industry words. */
export function searchBody(input: DiscoverInput): Record<string, unknown> {
  const places = input.places.slice(0, 10);
  const propositions = places.map((place) =>
    place.city
      ? { connective: "and", propositions: [{ relation: "equals", attribute: "state", value: place.state.toUpperCase() }, { relation: "equals", attribute: "city", value: place.city }] }
      : { relation: "equals", attribute: "state", value: place.state.toUpperCase() },
  );
  return {
    query: input.keywords.slice(0, 3).join(" "),
    filter: propositions.length === 1 ? propositions[0] : { connective: "or", propositions },
    fields: [...DATA_AXLE_FIELDS],
    limit: Math.max(1, Math.min(100, input.limit)),
  };
}

const text = (value: unknown, max = 200): string | undefined => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined);
const domainOf = (value: string | undefined) => value?.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];

/** One returned record as a place Prospector can check. A record with no town or ZIP is useless and dropped. */
export function placeOf(row: Record<string, unknown>): FoundCompany | null {
  const name = text(row.name, 160);
  const city = text(row.city, 80);
  const postalCode = text(row.postal_code, 10)?.slice(0, 5);
  if (!name || (!city && !postalCode)) return null;
  const domain = domainOf(text(row.website, 200)) ?? "";
  const lat = num(row.latitude);
  const lng = num(row.longitude);
  const id = num(row.infogroup_id);
  const ref = text(row.infogroup_id, 40) ?? (id !== undefined ? String(id) : undefined);
  return {
    name,
    domain: /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : "",
    ...(ref ? { ref } : {}),
    address: {
      ...(text(row.street, 160) ? { line1: text(row.street, 160) } : {}),
      ...(city ? { city } : {}),
      ...(text(row.state, 2) ? { state: text(row.state, 2)!.toUpperCase() } : {}),
      ...(postalCode ? { postalCode } : {}),
      country: "US",
      ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}),
    },
    ...(text(row.phone, 40) ? { phone: text(row.phone, 40) } : {}),
    ...(num(row.location_employee_count) !== undefined ? { employees: Math.round(num(row.location_employee_count)!) } : {}),
  };
}

export async function dataAxleDiscover(input: DiscoverInput): Promise<DiscoverAnswer> {
  const status = dataAxleStatus();
  if (status.state !== "available") return { kind: "failure", state: status.state as Failure["state"], words: status.words, retry: false };
  let response: Response;
  try {
    response = await providerFetch(`${base()}/v1/places/search`, {
      method: "POST",
      headers: { "X-AUTH-TOKEN": process.env.DATA_AXLE_API_TOKEN!.trim(), Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(searchBody(input)),
    });
  } catch {
    return failureFor(0);
  }
  if (!response.ok) return failureFor(response.status);
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const rows = Array.isArray(json.documents) ? (json.documents as Record<string, unknown>[]) : [];
  const companies = rows.map(placeOf).filter((row): row is FoundCompany => row !== null);
  return { kind: "ok", companies, providerUnits: rows.length, costMicros: micros(rows.length) };
}
