/**
 * What a booking needs to know about the place, by kind of property. Only what the price or the
 * schedule depends on blocks a booking; everything else that helps the crew is a warning, never a gate.
 *
 *   Residential:        bedrooms, bathrooms, and square feet when the service is priced by size.
 *   Commercial, office: cleanable square feet and the hours the crew may work.
 *   Short-term rental:  bedrooms, bathrooms, checkout time and the next check-in time.
 *
 * Details live on the property, so the next booking reuses them. A booking may change one for that visit
 * only (an earlier check-in, a room closed off) without changing the property.
 */
import type { QuoteInput } from "../services/engine";
import type { Spec } from "../services/spec";

export type DetailSegment = "residential" | "commercial" | "office" | "str";

export type PropertyDetails = {
  bedrooms?: number;
  bathrooms?: number;
  halfBaths?: number;
  squareFeet?: number;
  floors?: number;
  pets?: string;
  beds?: number;
  maxGuests?: number;
  laundry?: "on_site" | "off_site" | "none";
  supplies?: string;
  checkoutTime?: string;
  checkinTime?: string;
  serviceDays?: number[];
  serviceWindow?: { from: string; to: string };
  occupants?: number;
};

export type DetailKey = keyof PropertyDetails;

export const DETAIL_LABELS: Record<DetailKey, string> = {
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  halfBaths: "Half baths",
  squareFeet: "Square feet",
  floors: "Floors",
  pets: "Pets",
  beds: "Beds to make",
  maxGuests: "Guests it sleeps",
  laundry: "Laundry",
  supplies: "Supplies on site",
  checkoutTime: "Checkout time",
  checkinTime: "Next check-in time",
  serviceDays: "Days the crew may work",
  serviceWindow: "Hours the crew may work",
  occupants: "People on site",
};

/** Which booking segment a property's kind belongs to. */
export function segmentOfKind(kind: string): DetailSegment {
  if (kind === "office") return "office";
  if (kind === "commercial") return "commercial";
  if (kind === "short_term_rental" || kind === "property_manager") return "str";
  return "residential";
}

const pricedBySize = (spec: Pick<Spec, "pricing"> | null | undefined) => spec?.pricing.method === "size_bands" || spec?.pricing.method === "per_area";

/** The fields that block a booking: the price or the schedule depends on them. */
export function requiredDetails(segment: DetailSegment, spec?: Pick<Spec, "pricing"> | null): DetailKey[] {
  switch (segment) {
    case "residential":
      return ["bedrooms", "bathrooms", ...(pricedBySize(spec) ? (["squareFeet"] as const) : [])];
    case "commercial":
    case "office":
      return ["squareFeet", "serviceWindow"];
    case "str":
      return ["bedrooms", "bathrooms", "checkoutTime", "checkinTime", ...(pricedBySize(spec) ? (["squareFeet"] as const) : [])];
  }
}

/** The fields that help the crew and the estimate, shown as warnings when missing. */
export function helpfulDetails(segment: DetailSegment, spec?: Pick<Spec, "pricing"> | null): DetailKey[] {
  const required = requiredDetails(segment, spec);
  const all: DetailKey[] =
    segment === "residential" ? ["squareFeet", "halfBaths", "floors", "pets"] : segment === "str" ? ["beds", "maxGuests", "laundry", "supplies", "squareFeet", "pets"] : ["serviceDays", "occupants", "floors"];
  return all.filter((key) => !required.includes(key));
}

const has = (details: PropertyDetails, key: DetailKey): boolean => {
  const value = details[key];
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Boolean(value.from && value.to);
  return Number.isFinite(value);
};

/** The property's details with the visit's own changes on top. */
export function mergedDetails(property: PropertyDetails | undefined, visit: PropertyDetails | undefined): PropertyDetails {
  const out: PropertyDetails = { ...(property ?? {}) };
  for (const [key, value] of Object.entries(visit ?? {}) as [DetailKey, unknown][]) {
    if (value !== undefined && value !== null && value !== "") (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

export type DetailCheck = { missing: DetailKey[]; warnings: DetailKey[] };

export function checkDetails(segment: DetailSegment, details: PropertyDetails, spec?: Pick<Spec, "pricing"> | null): DetailCheck {
  return {
    missing: requiredDetails(segment, spec).filter((key) => !has(details, key)),
    warnings: helpfulDetails(segment, spec).filter((key) => !has(details, key)),
  };
}

/** Words for the "still needed" list. */
export function missingWords(keys: DetailKey[]): string {
  return keys.map((key) => DETAIL_LABELS[key].toLowerCase()).join(", ");
}

/**
 * The pricing answers the property already gives. A value a person typed for this booking wins; a
 * property's detail fills only what is empty. Square feet become the service's area only when the
 * service measures in square feet.
 */
export function withDetails(input: QuoteInput, details: PropertyDetails, spec?: Pick<Spec, "pricing"> | null): QuoteInput {
  const out: QuoteInput = { ...input };
  if (out.bedrooms === undefined && details.bedrooms !== undefined) out.bedrooms = details.bedrooms;
  if (out.bathrooms === undefined && details.bathrooms !== undefined) out.bathrooms = details.bathrooms;
  if (out.halfBaths === undefined && details.halfBaths !== undefined) out.halfBaths = details.halfBaths;
  if (out.beds === undefined && details.beds !== undefined) out.beds = details.beds;
  const unit = spec && "unit" in spec.pricing ? (spec.pricing as { unit?: string }).unit : undefined;
  if (out.area === undefined && details.squareFeet !== undefined && pricedBySize(spec) && (unit === undefined || unit === "sq_ft")) out.area = details.squareFeet;
  return out;
}

/**
 * The answers the property supplies, taken out of a service's input so a sample value never stands in for
 * a real property. A service measured in square meters keeps its own area: the property is in square feet.
 */
export function withoutSampleSize(input: QuoteInput, spec?: Pick<Spec, "pricing"> | null): QuoteInput {
  const rest: QuoteInput = { ...input };
  const area = rest.area;
  for (const key of ["area", "bedrooms", "bathrooms", "halfBaths", "beds"] as const) delete rest[key];
  const unit = spec && "unit" in spec.pricing ? (spec.pricing as { unit?: string }).unit : undefined;
  return unit === "sq_m" && area !== undefined ? { ...rest, area } : rest;
}

/**
 * A short-term rental's next check-in on the visit's day, as an instant, when it is known and comes after
 * the visit starts. Never guessed: no time, or a time before the visit, gives none.
 */
export function checkinDeadline(kind: string, details: PropertyDetails, startsAt: number, timezone: string, at: (date: string, minute: number, timezone: string) => number): number | undefined {
  if (segmentOfKind(kind) !== "str" || !details.checkinTime) return undefined;
  const match = /^(\d{2}):(\d{2})$/.exec(details.checkinTime);
  if (!match) return undefined;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(startsAt));
  const deadline = at(date, Number(match[1]) * 60 + Number(match[2]), timezone);
  return deadline > startsAt ? deadline : undefined;
}

const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const WEEKDAY_WORDS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A visit's property details as short lines for the crew, Dispatch and Quality. Never access information:
 * gate codes and lockboxes stay on the property, shown only to an accepted cleaner and managers.
 */
export function placeLines(details: PropertyDetails | undefined): string[] {
  if (!details) return [];
  const out: string[] = [];
  const rooms = [details.bedrooms !== undefined ? `${details.bedrooms} bed${details.bedrooms === 1 ? "" : "s"}` : null, details.bathrooms !== undefined ? `${details.bathrooms} bath${details.bathrooms === 1 ? "" : "s"}` : null, details.halfBaths ? `${details.halfBaths} half bath${details.halfBaths === 1 ? "" : "s"}` : null].filter(Boolean);
  if (rooms.length) out.push(rooms.join(", "));
  if (details.squareFeet !== undefined) out.push(`${details.squareFeet.toLocaleString("en-US")} sq ft`);
  if (details.floors !== undefined) out.push(`${details.floors} floor${details.floors === 1 ? "" : "s"}`);
  if (details.beds !== undefined) out.push(`${details.beds} bed${details.beds === 1 ? "" : "s"} to make`);
  if (details.checkoutTime || details.checkinTime) out.push([details.checkoutTime ? `Checkout ${clock(details.checkoutTime)}` : null, details.checkinTime ? `next check-in ${clock(details.checkinTime)}` : null].filter(Boolean).join(", "));
  if (details.maxGuests !== undefined) out.push(`Sleeps ${details.maxGuests}`);
  if (details.laundry) out.push(details.laundry === "on_site" ? "Laundry on site" : details.laundry === "off_site" ? "Laundry taken off site" : "No laundry");
  if (details.supplies) out.push(`Supplies: ${details.supplies}`);
  if (details.serviceWindow) out.push(`Crew may work ${clock(details.serviceWindow.from)} to ${clock(details.serviceWindow.to)}${details.serviceDays?.length ? `, ${details.serviceDays.map((d) => WEEKDAY_WORDS[d]).join(" ")}` : ""}`);
  else if (details.serviceDays?.length) out.push(`Crew may work ${details.serviceDays.map((d) => WEEKDAY_WORDS[d]).join(" ")}`);
  if (details.occupants !== undefined) out.push(`About ${details.occupants} people on site`);
  if (details.pets) out.push(`Pets: ${details.pets}`);
  return out;
}
