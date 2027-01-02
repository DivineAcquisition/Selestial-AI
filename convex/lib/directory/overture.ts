/**
 * Overture Maps places as directory records (docs/prospector/08-five-views.md, decision 22). Pure: the loader
 * (scripts/directory/load.mjs) reads the public release files, and every rule about what is kept is here, so it is tested.
 *
 *  - The places theme is published under open licenses, and each record names its own (CDLA-Permissive-2.0, Apache-2.0 or CC0).
 *    A record that names any other license, or none, is not kept.
 *  - Kept: what a business is called, what kind it is, its address and map location, its website and phone, where the record
 *    came from and when. Left out on purpose: email addresses and social profiles, which Overture also lists. Who to write to
 *    is found and verified separately, and an address nobody checked has no place here.
 *  - A business Overture marks closed is not kept, nor one it is unsure exists.
 *  - Only kinds of business Prospector approaches (SEGMENTS). An unknown kind is dropped, never guessed.
 */
import { domainOf, nameKeyOf, WEBMAIL } from "../prospector/fit";
import type { Segment } from "../prospector/spec";
import { cellOf, loadAreaOf } from "./cells";

/** The licenses a record may carry. Anything else is refused until someone reads it. */
export const OPEN_LICENSES: ReadonlySet<string> = new Set(["CDLA-Permissive-2.0", "Apache-2.0", "CC0-1.0"]);
/** Overture's own confidence that the place exists. Below this, the sample checked was mostly stale or not a business. */
export const MIN_CONFIDENCE = 0.6;
export const ATTRIBUTION = "Overture Maps Foundation";
/** Shown wherever the directory's sources are listed. Foursquare's part is under Apache 2.0, which asks for its notice and that changes are said. */
export const NOTICE = {
  words: "Business listings © Overture Maps Foundation and its contributors, under CDLA-Permissive-2.0, Apache-2.0 and CC0. Includes data © Foursquare Labs, Inc. Selestial keeps part of each record, drops listings it can’t use, and groups repeats.",
  links: [
    { label: "Overture’s sources and licenses", href: "https://docs.overturemaps.org/attribution/" },
    { label: "Apache License 2.0", href: "https://www.apache.org/licenses/LICENSE-2.0" },
  ],
};

export type OvertureRecord = {
  id?: string | null;
  confidence?: number | null;
  websites?: (string | null)[] | null;
  phones?: (string | null)[] | null;
  addresses?: ({ freeform?: string | null; locality?: string | null; postcode?: string | null; region?: string | null; country?: string | null } | null)[] | null;
  names?: { primary?: string | null } | null;
  sources?: ({ dataset?: string | null; license?: string | null; update_time?: string | null } | null)[] | null;
  operating_status?: string | null;
  basic_category?: string | null;
  taxonomy?: { primary?: string | null; hierarchy?: (string | null)[] | null } | null;
  bbox?: { xmin?: number | null; ymin?: number | null } | null;
};

/** Overture's finer category first, then its broader one. Only what Prospector sells to; the rest has no segment. */
const BY_PRIMARY: Record<string, Segment> = {
  property_management: "property_management",
  homeowner_association: "property_management",
  commercial_real_estate: "office",
  coworking_space: "coworking",
  shared_office_space: "coworking",
  child_care_and_day_care: "childcare",
  day_care_preschool: "childcare",
  insurance_agency: "office",
  accountant: "office",
  auto_insurance: "office",
  tax_service: "office",
  financial_advising: "office",
  investment_management_company: "office",
  employment_agency: "office",
  business_consulting: "office",
  marketing_agency: "office",
  advertising_agency: "office",
  veterinarian: "medical",
  veterinary_care: "medical",
  medical_spa: "medical",
  freight_and_cargo_service: "warehouse",
  distribution_service: "warehouse",
  warehouse: "warehouse",
  freight_forwarding_agency: "warehouse",
  service_apartment: "vacation_rental",
  vacation_rental: "vacation_rental",
  dance_studio: "fitness",
  gymnastics_center: "fitness",
  boxing_gym: "fitness",
  boxing_class: "fitness",
};

const BY_BASIC: Record<string, Segment> = {
  dental_clinic: "dental",
  attorney_or_law_firm: "office",
  corporate_or_business_office: "office",
  b2b_office_and_professional_service: "office",
  primary_care_or_general_clinic: "medical",
  pediatric_clinic: "medical",
  outpatient_care_facility: "medical",
  physical_medicine_and_rehabilitation: "medical",
  specialized_health_care: "medical",
  specialized_medical_facility: "medical",
  vision_or_eye_care_clinic: "medical",
  behavioral_or_mental_health_clinic: "medical",
  reproductive_perinatal_and_womens_care: "medical",
  diagnostics_imaging_or_lab_service: "medical",
  surgery: "medical",
  gym: "fitness",
  fitness_studio: "fitness",
  sport_or_fitness_facility: "fitness",
  restaurant: "restaurant",
  casual_eatery: "restaurant",
  fast_food_restaurant: "restaurant",
  cafe: "restaurant",
  coffee_shop: "restaurant",
  bar: "restaurant",
  apartment: "multifamily",
  condominium: "multifamily",
  hotel: "hospitality",
  lodging: "hospitality",
  event_venue: "hospitality",
  preschool: "childcare",
  elementary_school: "education",
  middle_school: "education",
  high_school: "education",
  college_university: "education",
  specialty_school: "education",
  place_of_learning: "education",
  tutoring_service: "education",
  community_center: "education",
  auto_dealer: "dealership",
  vehicle_dealer: "dealership",
  manufacturer: "industrial",
  industrial_facility_or_service: "industrial",
  b2b_industrial_and_machine_service: "industrial",
  wholesaler: "warehouse",
  b2b_transportation_and_storage_service: "warehouse",
  shopping_mall: "retail",
  religious_organization: "worship",
  place_of_worship: "worship",
};
const STORE = /(_|^)(store|shop|market)$/;
const WORSHIP = /_place_of_worship$/;

export function segmentOf(record: Pick<OvertureRecord, "basic_category" | "taxonomy">): Segment | null {
  const primary = record.taxonomy?.primary ?? "";
  const basic = record.basic_category ?? "";
  if (BY_PRIMARY[primary]) return BY_PRIMARY[primary]!;
  if (BY_BASIC[basic]) return BY_BASIC[basic]!;
  if (WORSHIP.test(basic)) return "worship";
  if (STORE.test(basic)) return "retail";
  return null;
}

/** Kinds of place often listed once per person working there. */
const PRACTICES: ReadonlySet<Segment> = new Set(["medical", "dental", "office"]);
const CREDENTIAL = /(,|\s)\s*(m\.?d|d\.?d\.?s|d\.?m\.?d|d\.?o|d\.?c|d\.?p\.?m|o\.?d|ph\.?d|psy\.?d|n\.?p|p\.?a(-c)?|r\.?n|l\.?c\.?s\.?w(-c)?|l\.?p\.?c|lmft|esq|cpa|cfp)\.?(\s*,.*)?$/i;
const PRACTICE = /\b(llc|pllc|p\.?c\.?|inc|corp|ltd|llp|pa|associates?|group|center|centre|clinic|practice|office|offices|dental|dentistry|medical|health|care|law|firm|partners|services?|studio|institute|hospital|agency|company|co)\b/i;

/** A listing that is one named professional ("Jane Roe, MD") rather than the practice they work at. */
export function isPersonListing(name: string, segment: Segment): boolean {
  if (!PRACTICES.has(segment)) return false;
  if (/^dr\.?\s/i.test(name) && !PRACTICE.test(name.replace(/^dr\.?\s/i, ""))) return true;
  return CREDENTIAL.test(name) && !PRACTICE.test(name.replace(CREDENTIAL, ""));
}

export type DirectoryPlace = {
  sourceId: string;
  name: string;
  nameKey: string;
  /** Sorts by name, and is never shared by two places, so a page never repeats or skips one. */
  sortKey: string;
  segment: Segment;
  category: string;
  line1?: string;
  city?: string;
  region: string;
  postalCode?: string;
  lat: number;
  lng: number;
  cell: string;
  area: string;
  website?: string;
  domain?: string;
  phone?: string;
  confidence: number;
  datasets: string[];
  licenses: string[];
  sourceUpdatedAt?: number;
};

export type Rejection = "no_name" | "closed" | "unsure" | "license" | "kind" | "person" | "abroad" | "unplaced" | "duplicate";

const text = (value: string | null | undefined, max: number) => value?.replace(/\s+/g, " ").trim().slice(0, max) || undefined;
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** One Overture record as a directory place, or why it isn't one. */
export function placeOf(record: OvertureRecord): { ok: true; place: DirectoryPlace } | { ok: false; why: Rejection } {
  const no = (why: Rejection) => ({ ok: false as const, why });
  const name = text(record.names?.primary, 160);
  const nameKey = name ? nameKeyOf(name) : "";
  if (!name || !nameKey || !record.id) return no("no_name");
  if (/closed/.test(record.operating_status ?? "")) return no("closed");
  if (!finite(record.confidence) || record.confidence < MIN_CONFIDENCE) return no("unsure");
  const sources = (record.sources ?? []).filter((row): row is NonNullable<typeof row> => Boolean(row));
  const licenses = [...new Set(sources.map((row) => row.license ?? ""))];
  if (!licenses.length || licenses.some((license) => !OPEN_LICENSES.has(license))) return no("license");
  const segment = segmentOf(record);
  // Cash and crypto machines are listed at the business that hosts them, under that business's kind.
  if (!segment || /\b(atm|bitcoin|kiosk)\b/i.test(name)) return no("kind");
  if (isPersonListing(name, segment)) return no("person");
  const address = (record.addresses ?? []).find((row) => row?.country) ?? null;
  if (address?.country !== "US") return no("abroad");
  const lat = record.bbox?.ymin;
  const lng = record.bbox?.xmin;
  const region = /^(?:US-)?([A-Z]{2})$/.exec(address.region ?? "")?.[1];
  const city = text(address.locality, 80);
  const postalCode = /^(\d{5})/.exec(address.postcode ?? "")?.[1];
  if (!finite(lat) || !finite(lng) || !region || (!city && !postalCode)) return no("unplaced");
  const website = text((record.websites ?? []).find((value) => value && /^https?:\/\//i.test(value)), 200);
  const domain = domainOf(website);
  const phone = text((record.phones ?? []).find(Boolean), 40);
  const line1 = text(address.freeform, 160);
  const updated = Math.max(0, ...sources.filter((row) => !/^Overture/.test(row.dataset ?? "")).map((row) => Date.parse(row.update_time ?? "")).filter(Number.isFinite));
  return {
    ok: true,
    place: {
      sourceId: record.id.slice(0, 64),
      name,
      nameKey,
      sortKey: `${nameKey}~${record.id.replace(/-/g, "").slice(0, 16)}`,
      segment,
      category: (record.taxonomy?.primary ?? record.basic_category ?? "").slice(0, 60),
      ...(line1 ? { line1 } : {}),
      ...(city ? { city } : {}),
      region,
      ...(postalCode ? { postalCode } : {}),
      lat,
      lng,
      cell: cellOf(lat, lng),
      area: loadAreaOf(lat, lng),
      ...(website ? { website } : {}),
      // A page on a social network or a mail provider's domain says nothing about which business it is.
      ...(domain && !WEBMAIL.has(domain) && !SHARED_HOSTS.has(domain) ? { domain } : {}),
      ...(phone ? { phone } : {}),
      confidence: Math.round(record.confidence * 100) / 100,
      datasets: [...new Set(sources.map((row) => row.dataset ?? "").filter((value) => value && !/^Overture/.test(value)))].slice(0, 6),
      licenses,
      ...(updated ? { sourceUpdatedAt: updated } : {}),
    },
  };
}

/** Sites that host many businesses' pages: never taken for a business's own domain. */
export const SHARED_HOSTS: ReadonlySet<string> = new Set(["facebook.com", "m.facebook.com", "instagram.com", "linkedin.com", "yelp.com", "google.com", "sites.google.com", "maps.google.com", "goo.gl", "linktr.ee", "twitter.com", "x.com", "youtube.com", "wixsite.com", "square.site", "business.site"]);

const street = (place: DirectoryPlace) => (place.line1 ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * One record per business at one address: two datasets often list the same one. The same name at the same street and ZIP is
 * one, and the surer record is kept. Two businesses in one building, and two branches with one website, both stay.
 */
export function withoutRepeats(places: readonly DirectoryPlace[]): { places: DirectoryPlace[]; repeats: number } {
  const kept = new Map<string, DirectoryPlace>();
  for (const place of places) {
    const key = street(place) ? `${place.nameKey}|${street(place)}|${place.postalCode ?? place.city ?? ""}` : place.sourceId;
    const other = kept.get(key);
    if (!other || place.confidence > other.confidence || (place.confidence === other.confidence && place.sourceId < other.sourceId)) kept.set(key, place);
  }
  return { places: [...kept.values()], repeats: places.length - kept.size };
}
