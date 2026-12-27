/**
 * Pure mapping from a Selestial product event onto the GoHighLevel "Selestial Trial" pipeline.
 * Stage names and contact field names are the ones already created in that location.
 */
import type { Touch } from "../attribution/model";
import type { GhlTrackingEvent } from "./schema";

export const PIPELINE_NAME = "Selestial Trial";

export const STAGES = [
  { key: "new_lead", name: "New Lead" },
  { key: "trial_started", name: "Trial Started" },
  { key: "demo_booked", name: "Demo Booked" },
  { key: "customer", name: "Customer" },
  { key: "lost", name: "Lost" },
] as const;
export type StageKey = (typeof STAGES)[number]["key"];

const STAGE_RANK: Record<StageKey, number> = { new_lead: 1, trial_started: 2, demo_booked: 3, customer: 4, lost: 5 };

/** Contact fields already in the location. Last-touch fields are updated; first-touch fields are written only when empty. */
export const TRACKING_FIELDS = [
  { key: "utm_source", name: "UTM Source", touch: "last", part: "source" },
  { key: "utm_medium", name: "UTM Medium", touch: "last", part: "medium" },
  { key: "utm_campaign", name: "UTM Campaign", touch: "last", part: "campaign" },
  { key: "utm_id", name: "UTM ID", touch: "last", part: "campaignId" },
  { key: "utm_term", name: "UTM Term", touch: "last", part: "term" },
  { key: "utm_content", name: "UTM Content", touch: "last", part: "content" },
  { key: "placement", name: "Placement", touch: "last", part: "placement" },
  { key: "fbclid", name: "FBCLID", touch: "last", part: "fbclid" },
  { key: "landing_page", name: "Landing Page", touch: "last", part: "landing" },
  { key: "first_utm_source", name: "First UTM Source", touch: "first", part: "source" },
  { key: "first_utm_medium", name: "First UTM Medium", touch: "first", part: "medium" },
  { key: "first_utm_campaign", name: "First UTM Campaign", touch: "first", part: "campaign" },
  { key: "first_utm_id", name: "First UTM ID", touch: "first", part: "campaignId" },
  { key: "first_utm_term", name: "First UTM Term", touch: "first", part: "term" },
  { key: "first_utm_content", name: "First UTM Content", touch: "first", part: "content" },
  { key: "first_fbclid", name: "First FBCLID", touch: "first", part: "fbclid" },
  { key: "first_landing_page", name: "First Landing Page", touch: "first", part: "landing" },
  { key: "trial_started_date", name: "Trial Started Date", touch: null, part: null },
  { key: "customer_date", name: "Customer Date", touch: null, part: null },
  { key: "lost_date", name: "Lost Date", touch: null, part: null },
] as const;
export type TrackingFieldKey = (typeof TRACKING_FIELDS)[number]["key"];

export const EVENT_STAGE: Partial<Record<GhlTrackingEvent, StageKey>> = {
  signup: "new_lead",
  trial_started: "trial_started",
  demo_booked: "demo_booked",
  customer: "customer",
  lost: "lost",
};

export const EVENT_TAGS: Record<GhlTrackingEvent, readonly string[]> = {
  signup: ["selestial-saas"],
  trial_started: ["selestial-saas", "trial-started"],
  demo_booked: ["selestial-saas", "demo-booked"],
  customer: ["selestial-saas", "customer"],
  lost: ["selestial-saas", "lost"],
  demo_cancelled: ["selestial-saas", "demo-cancelled"],
  demo_no_show: ["selestial-saas", "demo-no-show"],
};

const fold = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

export function matchTrackingFields(existing: readonly { id: string; name?: string; fieldKey?: string }[]): { ids: Partial<Record<TrackingFieldKey, string>>; missing: TrackingFieldKey[] } {
  const ids: Partial<Record<TrackingFieldKey, string>> = {};
  for (const field of TRACKING_FIELDS) {
    const found = existing.find((row) => (row.name && fold(row.name) === fold(field.name)) || (row.fieldKey && fold(row.fieldKey) === fold(field.name)));
    if (found) ids[field.key] = found.id;
  }
  return { ids, missing: TRACKING_FIELDS.map((field) => field.key).filter((key) => !ids[key]) };
}

export function matchTrialPipeline(pipelines: readonly { id: string; name: string; stages?: readonly { id: string; name: string }[] }[]): { pipelineId: string | null; stageIds: Partial<Record<StageKey, string>>; missing: string[] } {
  const pipeline = pipelines.find((row) => row.name.trim() === PIPELINE_NAME) ?? pipelines.find((row) => fold(row.name) === fold(PIPELINE_NAME));
  if (!pipeline) return { pipelineId: null, stageIds: {}, missing: [`pipeline "${PIPELINE_NAME}"`] };
  const stageIds: Partial<Record<StageKey, string>> = {};
  const missing: string[] = [];
  for (const stage of STAGES) {
    const found = (pipeline.stages ?? []).find((row) => row.name.trim() === stage.name) ?? (pipeline.stages ?? []).find((row) => fold(row.name) === fold(stage.name));
    if (found) stageIds[stage.key] = found.id;
    else missing.push(`stage "${stage.name}"`);
  }
  return { pipelineId: pipeline.id, stageIds, missing };
}

export function stageKeyOf(stageId: string | undefined, stageIds: Partial<Record<StageKey, string>>): StageKey | null {
  if (!stageId) return null;
  for (const stage of STAGES) if (stageIds[stage.key] === stageId) return stage.key;
  return null;
}

/**
 * The stage this event should leave the opportunity on. Customer and Lost stay put except Lost after a
 * cancel. An earlier event never moves a later stage backwards, so a demo booked before a trial keeps
 * Demo Booked while the trial still tags the contact and sets Trial Started Date.
 */
export function nextStage(current: StageKey | null, event: GhlTrackingEvent): StageKey | null {
  const wanted = EVENT_STAGE[event];
  if (!wanted) return current;
  if (wanted === "lost") return "lost";
  if (current === "customer" || current === "lost") return current;
  if (!current) return wanted;
  return STAGE_RANK[wanted] > STAGE_RANK[current] ? wanted : current;
}

export function opportunityStatus(stage: StageKey | null): "open" | "won" | "lost" {
  if (stage === "customer") return "won";
  if (stage === "lost") return "lost";
  return "open";
}

export function dayStamp(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

type TouchPart = "source" | "medium" | "campaign" | "campaignId" | "term" | "content" | "placement" | "fbclid" | "landing";

function touchValue(touch: Touch | undefined, part: TouchPart): string | undefined {
  const value = touch?.[part];
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : undefined;
}

/** Values already stored on the GoHighLevel contact, keyed by custom field id. */
export function existingFieldValues(customFields: readonly { id?: string; value?: unknown; fieldValue?: unknown; field_value?: unknown }[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of customFields ?? []) {
    if (!row.id) continue;
    const raw = row.value ?? row.fieldValue ?? row.field_value;
    if (typeof raw === "string" && raw.trim()) out[row.id] = raw.trim();
    else if (typeof raw === "number") out[row.id] = String(raw);
  }
  return out;
}

/**
 * Custom fields to send. Last-touch values replace what is there when Selestial has a newer campaign
 * visit. First-touch values are sent only when that field is still empty on the contact. Date fields
 * are set from the event and never cleared.
 */
export function trackingFieldPayload(input: {
  event: GhlTrackingEvent;
  occurredAt: number;
  first?: Touch;
  last?: Touch;
  ids: Partial<Record<TrackingFieldKey, string>>;
  existing: Record<string, string>;
}): { id: string; field_value: string; fieldValue: string }[] {
  const values: Partial<Record<TrackingFieldKey, string>> = {};
  const last = input.last ?? input.first;
  const first = input.first ?? input.last;
  for (const field of TRACKING_FIELDS) {
    if (!field.touch || !field.part) continue;
    const value = touchValue(field.touch === "first" ? first : last, field.part);
    if (!value) continue;
    const id = input.ids[field.key];
    if (field.touch === "first" && id && input.existing[id]) continue;
    values[field.key] = value;
  }
  if (input.event === "trial_started") values.trial_started_date = dayStamp(input.occurredAt);
  if (input.event === "customer") values.customer_date = dayStamp(input.occurredAt);
  if (input.event === "lost") values.lost_date = dayStamp(input.occurredAt);

  const out: { id: string; field_value: string; fieldValue: string }[] = [];
  for (const [key, value] of Object.entries(values) as [TrackingFieldKey, string][]) {
    const id = input.ids[key];
    if (!id || !value) continue;
    out.push({ id, field_value: value, fieldValue: value });
  }
  return out;
}

export function normalTrackingEmail(value: string | null | undefined): string | null {
  const text = value?.trim().toLowerCase() ?? "";
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(text) ? text : null;
}
