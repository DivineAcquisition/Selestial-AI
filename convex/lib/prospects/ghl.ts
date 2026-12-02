/**
 * Selestial's own GoHighLevel sub-account: the acquisition pipeline and sales follow-up (docs/sales/acquisition.md,
 * "GoHighLevel"). This is NOT the tenant HighLevel app in convex/lib/quality/comms/highlevel.ts: no customer's
 * account is ever touched here.
 *
 * Auth: a Private Integration token for Selestial's sub-account (GHL_PRIVATE_INTEGRATION_TOKEN) and its location id
 * (GHL_LOCATION_ID), sent as `Authorization: Bearer …` with `Version: 2021-07-28` to services.leadconnectorhq.com.
 * Endpoints (HighLevel API v2 docs, read December 2, 2026; NOT exercised against the live account from this work):
 *   POST /contacts/upsert                                   contact by email/phone, with customFields [{ id, field_value }]
 *   GET  /locations/{locationId}/customFields?model=contact  field ids and fieldKeys
 *   POST /locations/{locationId}/customFields                create one field (only from the explicit staff action)
 *   GET  /opportunities/pipelines?locationId=                 pipelines and stage ids
 *   GET  /opportunities/search?location_id=&pipeline_id=&contact_id=
 *   POST /opportunities/   PUT /opportunities/{id}           create once, then update
 * Scopes the token needs: contacts.write, contacts.readonly, locations/customFields.readonly (+ .write to create
 * fields), opportunities.readonly, opportunities.write.
 */
import { PIPELINE_NAME, STAGES, type StageKey } from "./pipeline";

export const GHL_BASE = "https://services.leadconnectorhq.com";
export const GHL_VERSION = "2021-07-28";

export type GhlConfig = { token: string; locationId: string };

export function ghlConfig(): GhlConfig | null {
  const token = process.env.GHL_PRIVATE_INTEGRATION_TOKEN?.trim();
  const locationId = process.env.GHL_LOCATION_ID?.trim();
  if (!token || token.length < 20 || !locationId || !/^[A-Za-z0-9]{8,64}$/.test(locationId)) return null;
  return { token, locationId };
}

export type GhlResult<T> = { kind: "ok"; data: T } | { kind: "unauthorized" | "not_found" | "invalid" | "unavailable"; message: string } | { kind: "rate_limited"; message: string };

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});

export async function ghlRequest<T = Obj>(config: GhlConfig, method: "GET" | "POST" | "PUT", path: string, input: { query?: Record<string, string>; body?: unknown } = {}, fetcher: typeof fetch = fetch): Promise<GhlResult<T>> {
  const url = new URL(path, GHL_BASE);
  for (const [key, value] of Object.entries(input.query ?? {})) url.searchParams.set(key, value);
  let response: Response;
  try {
    response = await fetcher(url.toString(), {
      method,
      headers: { Authorization: `Bearer ${config.token}`, Version: GHL_VERSION, Accept: "application/json", ...(input.body ? { "Content-Type": "application/json" } : {}) },
      ...(input.body ? { body: JSON.stringify(input.body) } : {}),
    });
  } catch {
    return { kind: "unavailable", message: "GoHighLevel could not be reached." };
  }
  let body: Obj = {};
  try {
    body = obj(await response.json());
  } catch {
    body = {};
  }
  if (response.ok) return { kind: "ok", data: body as T };
  const said = typeof body.message === "string" ? ` ${body.message.slice(0, 160)}` : "";
  if (response.status === 401 || response.status === 403) return { kind: "unauthorized", message: `GoHighLevel refused the token (${response.status}).${said}` };
  if (response.status === 404) return { kind: "not_found", message: `GoHighLevel has no such record.${said}` };
  if (response.status === 429) return { kind: "rate_limited", message: "GoHighLevel's rate limit was reached." };
  if (response.status >= 500) return { kind: "unavailable", message: `GoHighLevel answered ${response.status}.` };
  return { kind: "invalid", message: `GoHighLevel answered ${response.status}.${said}` };
}

/**
 * The custom contact fields Selestial keeps in GHL. Each is matched to an existing field first (same fieldKey, or the
 * same name), so nothing is duplicated; only an explicit staff action creates the ones still missing.
 */
export const GHL_CUSTOM_FIELDS = [
  { key: "operational_constraint", name: "Selestial: Operational constraint" },
  { key: "cleaner_count", name: "Selestial: Cleaner count" },
  { key: "current_platform", name: "Selestial: Current platform" },
  { key: "qualification_status", name: "Selestial: Qualification status" },
  { key: "qualification_score", name: "Selestial: Qualification score" },
  { key: "qualification_category", name: "Selestial: Qualification category" },
  { key: "scoring_version", name: "Selestial: Scoring version" },
  { key: "hiring_focused", name: "Selestial: Hiring focused" },
  { key: "large_team", name: "Selestial: 31+ cleaners" },
  { key: "recommended_agents", name: "Selestial: Recommended initial agents" },
  { key: "scheduling_provider", name: "Selestial: Scheduling provider" },
  { key: "provider_contact_id", name: "Selestial: Scheduling provider contact ID" },
  { key: "appointment_id", name: "Selestial: Appointment ID" },
  { key: "appointment_time", name: "Selestial: Appointment time" },
  { key: "appointment_status", name: "Selestial: Appointment status" },
  { key: "appointment_host", name: "Selestial: Appointment host" },
  { key: "booked_at", name: "Selestial: Booking timestamp" },
  { key: "first_touch", name: "Selestial: First-touch attribution" },
  { key: "last_touch", name: "Selestial: Last-touch attribution" },
  { key: "landing_page", name: "Selestial: Landing page" },
  { key: "utm_campaign", name: "Selestial: Campaign" },
  { key: "utm_adset", name: "Selestial: Ad set" },
  { key: "utm_ad", name: "Selestial: Ad" },
  { key: "call_outcome", name: "Selestial: Call outcome" },
  { key: "objections", name: "Selestial: Objections" },
  { key: "next_action", name: "Selestial: Next action" },
  { key: "next_action_owner", name: "Selestial: Next action owner" },
  { key: "next_action_due", name: "Selestial: Next action due" },
  { key: "checkout_reference", name: "Selestial: Checkout reference" },
  { key: "subscription_status", name: "Selestial: Subscription status" },
  { key: "selestial_account", name: "Selestial: Account" },
  { key: "last_sync", name: "Selestial: Last synchronized" },
] as const;
export type GhlFieldKey = (typeof GHL_CUSTOM_FIELDS)[number]["key"];

const fold = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Matches our fields to the account's existing fields. Returns ids found and the keys still missing. */
export function matchFields(existing: readonly { id: string; name?: string; fieldKey?: string }[]): { ids: Partial<Record<GhlFieldKey, string>>; missing: GhlFieldKey[] } {
  const ids: Partial<Record<GhlFieldKey, string>> = {};
  for (const field of GHL_CUSTOM_FIELDS) {
    const found = existing.find((row) => (row.fieldKey && fold(row.fieldKey) === fold(`contact.selestial_${field.key}`)) || (row.name && fold(row.name) === fold(field.name)));
    if (found) ids[field.key] = found.id;
  }
  return { ids, missing: GHL_CUSTOM_FIELDS.map((f) => f.key).filter((key) => !ids[key]) };
}

/** Finds the pipeline by its exact name and every stage by its exact name. Missing ones are listed, never invented. */
export function matchPipeline(pipelines: readonly { id: string; name: string; stages?: readonly { id: string; name: string }[] }[]): { pipelineId: string | null; stageIds: Partial<Record<StageKey, string>>; missing: string[] } {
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

/** Values that are empty are left out, so a sync never blanks a value GHL already has. */
export function customFieldPayload(values: Partial<Record<GhlFieldKey, string | number | null | undefined>>, ids: Partial<Record<GhlFieldKey, string>>): { id: string; field_value: string }[] {
  const out: { id: string; field_value: string }[] = [];
  for (const [key, value] of Object.entries(values) as [GhlFieldKey, string | number | null | undefined][]) {
    const id = ids[key];
    if (!id || value === null || value === undefined || value === "") continue;
    out.push({ id, field_value: String(value).slice(0, 1000) });
  }
  return out;
}

export function splitName(name: string | null | undefined): { firstName?: string; lastName?: string } {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return {};
  return { firstName: parts[0], ...(parts.length > 1 ? { lastName: parts.slice(1).join(" ") } : {}) };
}
