/**
 * Meta Instant Form leads (docs/marketing/04-meta-ads.md): the Pages a person can use, a Page's forms, its lead notices, and
 * one lead's answers. Everything is a read except turning a Page's `leadgen` notices on or off for Selestial's app.
 *
 * Checked against Meta's documentation on December 27, 2026 (Graph v27.0): Lead Ads › Retrieving, Webhooks for Leads,
 * Page › subscribed_apps, Webhooks › Getting started. NOT VERIFIED against a live Page in this build. Reading other
 * businesses' leads needs App Review (Advanced Access) for each permission in GRANT_SCOPES.leads.
 */
import { graphGet, graphPages, MetaError, type Fetch, type MetaApp } from "./meta";
import { graphWrite } from "./metaWrite";

const ID = /^\d{5,25}$/;
const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

// ── Webhook deliveries ─────────────────────────────────────────────────────────────────────────────

export const MAX_DELIVERY_BYTES = 256 * 1024;
/** Meta batches at most 1,000 updates in one delivery. */
const MAX_CHANGES = 1000;

/** Whether two strings are the same, in time that depends only on their length. */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Meta's X-Hub-Signature-256 over the exact body: HMAC-SHA256 with the app secret. WebCrypto's own `verify` does the
 * comparison, in constant time. Anything malformed is refused before any of the body is read.
 */
export async function verifyMetaSignature(secret: string | null | undefined, body: string, header: string | null): Promise<boolean> {
  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header?.trim() ?? "")?.[1];
  if (!secret || !hex) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signature = new Uint8Array(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));
  return crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(body));
}

/** Meta's one-time check of the address: the challenge back, only for the token set on this deployment. */
export function verificationAnswer(params: URLSearchParams, expected: string | undefined): string | null {
  const token = expected?.trim();
  const given = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge") ?? "";
  if (!token || token.length < 16 || params.get("hub.mode") !== "subscribe" || !sameText(given, token)) return null;
  return /^[\w-]{1,200}$/.test(challenge) ? challenge : null;
}

export type LeadNotice = { leadId: string; pageId: string; formId: string; adId?: string; adSetId?: string; createdAt: number | null };

/** Every lead named in a signed delivery. Ids are kept as text: Meta sends some as numbers too long for a number to hold. */
export function parseLeadNotices(body: string): LeadNotice[] | null {
  let parsed: { object?: unknown; entry?: unknown };
  try {
    parsed = JSON.parse(body.replace(/([:[,]\s*)(\d{12,})(?=\s*[,}\]])/g, '$1"$2"')) as typeof parsed;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || parsed.object !== "page" || !Array.isArray(parsed.entry)) return [];
  const id = (value: unknown) => {
    const raw = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : typeof value === "string" ? value : "";
    return ID.test(raw) ? raw : null;
  };
  const out = new Map<string, LeadNotice>();
  for (const entry of parsed.entry as { id?: unknown; changes?: unknown }[]) {
    if (!entry || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes as { field?: unknown; value?: Record<string, unknown> }[]) {
      if (change?.field !== "leadgen" || !change.value || typeof change.value !== "object") continue;
      const value = change.value;
      const leadId = id(value.leadgen_id);
      const pageId = id(value.page_id) ?? id(entry.id);
      const formId = id(value.form_id);
      // A change that names a Page other than the one it was delivered for isn't believed.
      if (!leadId || !pageId || !formId || (id(entry.id) && id(entry.id) !== pageId)) continue;
      const at = Number(value.created_time);
      out.set(leadId, { leadId, pageId, formId, ...(id(value.ad_id) ? { adId: id(value.ad_id)! } : {}), ...(id(value.adgroup_id) ? { adSetId: id(value.adgroup_id)! } : {}), createdAt: Number.isFinite(at) && at > 0 ? at * 1000 : null });
      if (out.size >= MAX_CHANGES) return [...out.values()];
    }
  }
  return [...out.values()];
}

// ── Pages and their notices ───────────────────────────────────────────────────────────────────────

export type LeadPage = { id: string; name: string; tasks: string[]; instagram?: string };

/** Pages this person can use, with what they may do on each. Leads need the Advertise task. */
export async function leadPages(app: MetaApp, token: string, fetcher?: Fetch): Promise<LeadPage[]> {
  const { rows } = await graphPages<{ id?: string; name?: string; tasks?: unknown[]; instagram_business_account?: { username?: string } }>(app, "/me/accounts", { fields: "id,name,tasks,instagram_business_account{username}", limit: "50" }, token, { maxPages: 4, fetcher });
  return rows
    .filter((row) => row.id && ID.test(row.id))
    .map((row) => ({ id: row.id!, name: text(row.name, 120), tasks: (row.tasks ?? []).filter((t): t is string => typeof t === "string").slice(0, 12), ...(row.instagram_business_account?.username ? { instagram: text(row.instagram_business_account.username, 80) } : {}) }));
}

export const canUseLeads = (page: Pick<LeadPage, "tasks">): boolean => page.tasks.includes("ADVERTISE") || page.tasks.includes("MANAGE");

/** The Page's own long-lived token, made from the person's long-lived one. It outlives the person's 60 days, until access is removed. */
export async function pageAccess(app: MetaApp, userToken: string, pageId: string, fetcher?: Fetch): Promise<string> {
  if (!ID.test(pageId)) throw new MetaError("invalid", "That is not a Facebook Page.");
  const body = await graphGet<{ id?: string; access_token?: string }>(app, `/${pageId}`, { fields: "id,access_token" }, userToken, fetcher);
  if (body.id !== pageId || !body.access_token) throw new MetaError("forbidden", "Meta didn't give Selestial access to this Page's leads.");
  return body.access_token;
}

/** Which of this Page's notices Selestial's app gets. Null when the app isn't installed on the Page. */
export async function subscribedFields(app: MetaApp, pageToken: string, pageId: string, fetcher?: Fetch): Promise<string[] | null> {
  const { rows } = await graphPages<{ id?: string; subscribed_fields?: string[] }>(app, `/${pageId}/subscribed_apps`, { limit: "50" }, pageToken, { maxPages: 2, fetcher });
  const mine = rows.find((row) => row.id === app.appId);
  return mine ? (mine.subscribed_fields ?? []) : null;
}

/** Asks for the Page's lead notices, keeping any the app already gets. Meta's answer is not proof: read it back. */
export async function subscribeToLeads(app: MetaApp, pageToken: string, pageId: string, keep: readonly string[], fetcher?: Fetch): Promise<void> {
  await graphWrite(app, "POST", `/${pageId}/subscribed_apps`, { subscribed_fields: [...new Set([...keep, "leadgen"])].join(",") }, pageToken, { fetcher });
}

/** Stops the Page's lead notices. Other notices the app had before stay; with none, the app comes off the Page. */
export async function unsubscribeFromLeads(app: MetaApp, pageToken: string, pageId: string, keep: readonly string[], fetcher?: Fetch): Promise<void> {
  const others = keep.filter((field) => field !== "leadgen");
  if (others.length) await graphWrite(app, "POST", `/${pageId}/subscribed_apps`, { subscribed_fields: others.join(",") }, pageToken, { fetcher });
  else await graphWrite(app, "DELETE", `/${pageId}/subscribed_apps`, {}, pageToken, { fetcher });
}

/** The app's own half: whether the app is set to get the Page object's `leadgen` field, and where it sends it. Read with the app's token. */
export async function appLeadSubscription(app: MetaApp, fetcher?: Fetch): Promise<{ callback: string; leadgen: boolean; active: boolean } | null> {
  const body = await graphGet<{ data?: { object?: string; callback_url?: string; active?: boolean; fields?: { name?: string }[] }[] }>(app, `/${app.appId}/subscriptions`, {}, `${app.appId}|${app.appSecret}`, fetcher);
  const page = (body.data ?? []).find((row) => row.object === "page");
  return page ? { callback: page.callback_url ?? "", leadgen: (page.fields ?? []).some((field) => field.name === "leadgen"), active: page.active === true } : null;
}

// ── Forms ─────────────────────────────────────────────────────────────────────────────────────────

export type FormQuestion = { key: string; label: string; type: string };
export type FormCheckbox = { key: string; wording: string };
export type LeadForm = { id: string; name: string; status: string; locale: string; questions: FormQuestion[]; checkboxes: FormCheckbox[] };

type RawForm = { id?: string; name?: string; status?: string; locale?: string; questions?: { key?: string; label?: string; type?: string }[]; legal_content?: { custom_disclaimer?: { checkboxes?: { key?: string; text?: string }[] } } };

export async function leadForms(app: MetaApp, pageToken: string, pageId: string, fetcher?: Fetch): Promise<LeadForm[]> {
  const list = (fields: string) => graphPages<RawForm>(app, `/${pageId}/leadgen_forms`, { fields, limit: "50" }, pageToken, { maxPages: 6, fetcher });
  let rows: RawForm[];
  try {
    rows = (await list("id,name,status,locale,questions{key,label,type},legal_content{custom_disclaimer}")).rows;
  } catch (error) {
    // The consent wording is a convenience: without it the Owner types the words on the form.
    if (!(error instanceof MetaError) || error.kind !== "invalid") throw error;
    rows = (await list("id,name,status,locale,questions{key,label,type}")).rows;
  }
  return rows
    .filter((row) => row.id && ID.test(row.id))
    .map((row) => ({
      id: row.id!,
      name: text(row.name, 160) || `Form ${row.id}`,
      status: text(row.status, 30),
      locale: text(row.locale, 12),
      questions: (row.questions ?? []).flatMap((q) => (q.key ? [{ key: text(q.key, 120), label: text(q.label, 200) || text(q.key, 120), type: text(q.type, 40) }] : [])).slice(0, 60),
      checkboxes: (row.legal_content?.custom_disclaimer?.checkboxes ?? []).flatMap((c) => (c.key ? [{ key: text(c.key, 120), wording: text(c.text, 1000) }] : [])).slice(0, 10),
    }));
}

// ── One lead ──────────────────────────────────────────────────────────────────────────────────────

export type RawLead = { id: string; formId: string; createdAt: number | null; answers: { name: string; values: string[] }[]; checked: string[] };
type LeadBody = { id?: string; form_id?: string; created_time?: string; field_data?: { name?: string; values?: unknown[] }[]; custom_disclaimer_responses?: { checkbox_key?: string; is_checked?: unknown }[] };

const FIELDS = "id,form_id,created_time,field_data,custom_disclaimer_responses";
function shape(body: LeadBody): RawLead {
  return {
    id: body.id ?? "",
    formId: body.form_id ?? "",
    createdAt: body.created_time && Number.isFinite(Date.parse(body.created_time)) ? Date.parse(body.created_time) : null,
    answers: (body.field_data ?? []).flatMap((f) => (f.name ? [{ name: text(f.name, 120), values: (f.values ?? []).filter((x): x is string => typeof x === "string").map((x) => text(x, 600)).slice(0, 10) }] : [])).slice(0, 60),
    // Only an explicit yes counts. Meta sends "1" and "", or true and false.
    checked: (body.custom_disclaimer_responses ?? []).filter((r) => r.checkbox_key && (r.is_checked === "1" || r.is_checked === true || r.is_checked === "true")).map((r) => text(r.checkbox_key, 120)),
  };
}

export async function readLead(app: MetaApp, pageToken: string, leadId: string, fetcher?: Fetch): Promise<RawLead> {
  if (!ID.test(leadId)) throw new MetaError("invalid", "That is not a Meta lead.");
  return shape(await graphGet<LeadBody>(app, `/${leadId}`, { fields: FIELDS }, pageToken, fetcher));
}

export type LeadSource = { organic: boolean | null; platform: string | null; adId: string | null; adSetId: string | null; campaignId: string | null; campaignName: string | null };

/**
 * Where Meta says the lead came from. Meta may refuse these fields to someone without a role on the ad account; the lead is
 * still taken, and what isn't known is said to be unknown rather than guessed.
 */
export async function readLeadSource(app: MetaApp, pageToken: string, leadId: string, fetcher?: Fetch): Promise<LeadSource | null> {
  try {
    const body = await graphGet<{ is_organic?: boolean; platform?: string; ad_id?: string; adset_id?: string; campaign_id?: string; campaign_name?: string }>(app, `/${leadId}`, { fields: "is_organic,platform,ad_id,adset_id,campaign_id,campaign_name" }, pageToken, fetcher);
    const id = (value: string | undefined) => (value && ID.test(value) ? value : null);
    return { organic: typeof body.is_organic === "boolean" ? body.is_organic : null, platform: body.platform ? text(body.platform, 20) : null, adId: id(body.ad_id), adSetId: id(body.adset_id), campaignId: id(body.campaign_id), campaignName: body.campaign_name ? text(body.campaign_name, 120) : null };
  } catch (error) {
    if (error instanceof MetaError && !error.retryable && error.kind !== "auth") return null;
    throw error;
  }
}

/** Whether Meta lists this lead as the form's test lead (the Lead Ads Testing Tool makes one per form). */
export async function isTestLead(app: MetaApp, pageToken: string, formId: string, leadId: string, fetcher?: Fetch): Promise<boolean> {
  const { rows } = await graphPages<{ id?: string }>(app, `/${formId}/test_leads`, { fields: "id", limit: "10" }, pageToken, { maxPages: 1, fetcher });
  return rows.some((row) => row.id === leadId);
}

/** The form's leads between two moments, for a backfill the Owner asked for and for finding a missed one. */
export async function leadsBetween(app: MetaApp, pageToken: string, formId: string, since: number, until: number, maxPages: number, fetcher?: Fetch): Promise<{ leads: (RawLead & { adId?: string })[]; complete: boolean }> {
  if (!ID.test(formId)) throw new MetaError("invalid", "That is not a Meta form.");
  const seconds = (at: number) => Math.floor(at / 1000);
  const filtering = JSON.stringify([{ field: "time_created", operator: "GREATER_THAN_OR_EQUAL", value: seconds(since) }, { field: "time_created", operator: "LESS_THAN", value: seconds(until) }]);
  const { rows, complete } = await graphPages<LeadBody>(app, `/${formId}/leads`, { fields: FIELDS, filtering, limit: "100" }, pageToken, { maxPages, fetcher });
  return { leads: rows.filter((row) => row.id && ID.test(row.id)).map((row) => ({ ...shape(row), formId: row.form_id ?? formId })), complete };
}

// ── A person leaving, told by Meta ────────────────────────────────────────────────────────────────

const base64Url = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Meta's `signed_request` (deauthorize and data deletion): who, once the signature over it is right. Null for anything else. */
export async function parseSignedRequest(secret: string | null | undefined, value: string | null): Promise<{ userId: string } | null> {
  const [signature, payload, rest] = (value ?? "").split(".");
  if (!secret || !signature || !payload || rest !== undefined || value!.length > 4000) return null;
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("HMAC", key, base64Url(signature), new TextEncoder().encode(payload)))) return null;
    const data = JSON.parse(new TextDecoder().decode(base64Url(payload))) as { algorithm?: unknown; user_id?: unknown };
    if (typeof data.algorithm !== "string" || data.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
    const userId = typeof data.user_id === "number" ? String(data.user_id) : data.user_id;
    return typeof userId === "string" && /^\d{3,25}$/.test(userId) ? { userId } : null;
  } catch {
    return null;
  }
}

/** A code for a finished deletion that says when, provably, and nothing about whom. */
export async function deletionCode(secret: string, at: number): Promise<string> {
  const day = Math.floor(at / 1000).toString(36);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`meta-deletion:${day}`)));
  return `${day}x${[...signed.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
export async function deletionTime(secret: string, code: string | null): Promise<number | null> {
  const day = /^([0-9a-z]{4,9})x[0-9a-f]{16}$/.exec(code ?? "")?.[1];
  if (!day) return null;
  const at = parseInt(day, 36) * 1000;
  return sameText(await deletionCode(secret, at), code!) ? at : null;
}
