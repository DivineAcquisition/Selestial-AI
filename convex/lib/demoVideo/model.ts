/**
 * Mapping from stored watch progress onto the GoHighLevel contact fields and tags Malik reads.
 * Field names are looked up at runtime; missing names skip field writes and still allow tags.
 */
import { marksReached, tagsForMarks, type DemoVideoMark } from "./intervals";

export const TRACKING_LOCATION_ID = "lD4QK8YDVqL9cLDI2xKI";

export const BOOKING_TAGS = ["demo-booked", "demo-rescheduled", "demo-cancelled", "demo-attended", "demo-no-show"] as const;
/** Meta lead-form leads. Tracked the same way as a booked-call contact. */
export const FB_LEAD_FORM_TAG = "fb-lead-form";
/** A contact is written only when it already has one of these tags. */
export const TRACKING_TAGS = [...BOOKING_TAGS, FB_LEAD_FORM_TAG] as const;

export const DEMO_VIDEO_FIELDS = [
  { key: "seconds", name: "Demo Video Seconds Watched" },
  { key: "percent", name: "Demo Video Max Percent" },
] as const;
export type DemoVideoFieldKey = (typeof DEMO_VIDEO_FIELDS)[number]["key"];

const fold = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

export function matchDemoVideoFields(existing: readonly { id: string; name?: string; fieldKey?: string }[]): { ids: Partial<Record<DemoVideoFieldKey, string>>; missing: string[] } {
  const ids: Partial<Record<DemoVideoFieldKey, string>> = {};
  for (const field of DEMO_VIDEO_FIELDS) {
    const found = existing.find((row) => (row.name && fold(row.name) === fold(field.name)) || (row.fieldKey && fold(row.fieldKey) === fold(field.name)));
    if (found) ids[field.key] = found.id;
  }
  return { ids, missing: DEMO_VIDEO_FIELDS.filter((field) => !ids[field.key]).map((field) => field.name) };
}

/** True when the contact already has a demo booking tag or the Meta lead-form tag. */
export function hasTrackingTag(tags: readonly string[] | undefined): boolean {
  const have = new Set((tags ?? []).map((tag) => tag.trim().toLowerCase()));
  return TRACKING_TAGS.some((tag) => have.has(tag));
}

export function tagsToAdd(percent: number, already: readonly string[] | undefined): string[] {
  const have = new Set((already ?? []).map((tag) => tag.trim().toLowerCase()));
  return tagsForMarks(marksReached(percent)).filter((tag) => !have.has(tag));
}

export function marksFromPercent(percent: number): DemoVideoMark[] {
  return marksReached(percent);
}

type ContactShape = {
  id?: string;
  locationId?: string;
  tags?: unknown;
  customFields?: { id?: string; value?: unknown; fieldValue?: unknown; field_value?: unknown }[];
};

/** GET /contacts/{id} answers either { contact } or the contact itself. */
export function readContactPayload(data: unknown): ContactShape | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const root = data as { contact?: unknown } & ContactShape;
  const contact = root.contact && typeof root.contact === "object" && !Array.isArray(root.contact) ? (root.contact as ContactShape) : root;
  return contact.id || contact.locationId || contact.tags ? contact : null;
}

export function contactTags(contact: ContactShape): string[] {
  if (!Array.isArray(contact.tags)) return [];
  return contact.tags.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0).map((tag) => tag.trim());
}

export function numericFieldValue(fields: ContactShape["customFields"], id: string | undefined): number | null {
  if (!id) return null;
  for (const row of fields ?? []) {
    if (row.id !== id) continue;
    const raw = row.value ?? row.fieldValue ?? row.field_value;
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Custom fields to write: only when the new value is strictly higher than what GHL already holds. */
export function increasedFieldPayload(input: {
  seconds: number;
  percent: number;
  ids: Partial<Record<DemoVideoFieldKey, string>>;
  existingSeconds: number | null;
  existingPercent: number | null;
}): { id: string; field_value: string; fieldValue: string }[] {
  const out: { id: string; field_value: string; fieldValue: string }[] = [];
  const secondsId = input.ids.seconds;
  if (secondsId && (input.existingSeconds === null || input.seconds > input.existingSeconds)) {
    const value = String(Math.round(input.seconds * 10) / 10);
    out.push({ id: secondsId, field_value: value, fieldValue: value });
  }
  const percentId = input.ids.percent;
  if (percentId && (input.existingPercent === null || input.percent > input.existingPercent)) {
    const value = String(input.percent);
    out.push({ id: percentId, field_value: value, fieldValue: value });
  }
  return out;
}
