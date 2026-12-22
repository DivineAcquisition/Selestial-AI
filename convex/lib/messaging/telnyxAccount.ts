/**
 * The Telnyx account calls behind getting a cleaning company a texting number and registering it with the
 * carriers (A2P 10DLC): search, buy, file the company's own brand and campaign, verify a sole proprietor,
 * and put the number on the campaign. Every call is made only from an internal action, after Selestial
 * review approved the request (convex/texting.ts). Each answer is either the data needed or words for staff.
 *
 * Contracts checked against Telnyx's API reference on 2026-11-19 (docs/texting/00-audit.md §3): 10DLC
 * responses are not wrapped in `data`; lists come as `{ records, page, totalRecords }`. No idempotency header
 * is declared on these endpoints, so a call whose outcome is unknown is never simply repeated: the caller
 * looks for what it may have created first (by customer reference, campaign reference or brand name).
 */
import { isNonProduction } from "../environment";

const API = "https://api.telnyx.com/v2";

type Fetcher = typeof fetch;
export type Answer<T> = { ok: true; value: T } | { ok: false; problem: string; retryable: boolean; status?: number; code?: string };

async function call<T>(fetcher: Fetcher, method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, read: (json: unknown) => T | null): Promise<Answer<T>> {
  const key = process.env.TELNYX_API_KEY?.trim();
  if (!key) return { ok: false, problem: "Telnyx's API key is not set on the deployment.", retryable: false };
  // A backend that is not production never buys a number or files a registration (convex/lib/environment.ts).
  if (method !== "GET" && isNonProduction()) return { ok: false, problem: "Not done: this is not the production backend, so nothing is bought or filed with Telnyx.", retryable: false };
  let response: Response;
  try {
    response = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      // A call that hangs is treated like one that never answered: the caller looks for what it may have made before trying again.
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, problem: "Telnyx could not be reached.", retryable: true };
  }
  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  if (!response.ok) {
    const errors = (json as { errors?: { code?: unknown; title?: unknown; detail?: unknown }[] } | null)?.errors ?? [];
    const first = errors[0];
    const words = [first?.title, first?.detail].filter((part): part is string => typeof part === "string" && part.length > 0).join(": ");
    const retryable = response.status === 429 || response.status >= 500;
    const code = typeof first?.code === "string" ? first.code : undefined;
    return { ok: false, problem: `Telnyx refused (${code ? `code ${code}` : `status ${response.status}`})${words ? `: ${words.slice(0, 300)}` : "."}`, retryable, status: response.status, ...(code ? { code } : {}) };
  }
  const value = read(json);
  return value === null ? { ok: false, problem: "Telnyx answered in a shape Selestial did not expect.", retryable: false } : { ok: true, value };
}

const str = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);
const cents = (value: unknown): number | null => {
  const amount = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
};
/** A 10DLC object, whether Telnyx sent it bare (as documented) or wrapped in `data`. */
const unwrap = (json: unknown): Record<string, unknown> | null => {
  const row = json as Record<string, unknown> | null;
  if (!row || typeof row !== "object") return null;
  return row.data && typeof row.data === "object" && !Array.isArray(row.data) ? (row.data as Record<string, unknown>) : row;
};
const records = (json: unknown): Record<string, unknown>[] => {
  const row = json as { records?: unknown; data?: unknown } | null;
  const list = Array.isArray(row?.records) ? row.records : Array.isArray(row?.data) ? row.data : [];
  return list.filter((item): item is Record<string, unknown> => !!item && typeof item === "object");
};

/** Failure reasons as words, and the brand fields they name (for example "ein"). */
export function reasons(value: unknown): { words: string | null; fields: string[] } {
  if (typeof value === "string") return { words: value || null, fields: [] };
  if (!Array.isArray(value)) return { words: null, fields: [] };
  const fields: string[] = [];
  const words = value
    .map((entry) => {
      if (typeof entry === "string") return entry;
      const e = entry as { description?: unknown; fields?: unknown };
      if (Array.isArray(e.fields)) for (const field of e.fields) if (typeof field === "string") fields.push(field);
      return str(e.description) ?? JSON.stringify(entry);
    })
    .join("; ")
    .slice(0, 1000);
  return { words: words || null, fields };
}

// ── Numbers ──────────────────────────────────────────────────────────────────────────────────────

export type AvailableNumber = { phoneNumber: string; locality: string | null; region: string | null; upfrontCents: number | null; monthlyCents: number | null; features: string[] };

/** Telnyx answers a search that matches nothing with this error, not with an empty list. */
const NO_NUMBERS_FOUND = "10031";

/**
 * Local US numbers that can text, in an area code or, when `state` is given instead, anywhere in that state.
 * Nothing is held or bought by searching. A search that matches nothing is an empty list, as it means.
 */
export async function searchNumbers(fetcher: Fetcher, input: { areaCode?: string; state?: string; startsWith?: string; endsWith?: string; limit: number }): Promise<Answer<AvailableNumber[]>> {
  const found = await searchOnce(fetcher, input);
  return !found.ok && found.code === NO_NUMBERS_FOUND ? { ok: true, value: [] } : found;
}

function searchOnce(fetcher: Fetcher, input: { areaCode?: string; state?: string; startsWith?: string; endsWith?: string; limit: number }): Promise<Answer<AvailableNumber[]>> {
  const query = new URLSearchParams({ "filter[country_code]": "US", "filter[features][]": "sms", "filter[phone_number_type]": "local", "filter[limit]": String(input.limit) });
  if (input.areaCode) query.set("filter[national_destination_code]", input.areaCode);
  if (input.state) query.set("filter[administrative_area]", input.state);
  if (input.startsWith) query.set("filter[phone_number][starts_with]", input.startsWith);
  if (input.endsWith) query.set("filter[phone_number][ends_with]", input.endsWith);
  return call(fetcher, "GET", `/available_phone_numbers?${query}`, null, (json) => {
    const rows = (json as { data?: unknown[] } | null)?.data;
    if (!Array.isArray(rows)) return null;
    return rows.flatMap((row) => {
      const r = row as { phone_number?: unknown; region_information?: { region_type?: unknown; region_name?: unknown }[]; cost_information?: { upfront_cost?: unknown; monthly_cost?: unknown }; features?: { name?: unknown }[] };
      const phoneNumber = str(r.phone_number);
      if (!phoneNumber) return [];
      const region = (type: string) => str(r.region_information?.find((entry) => entry.region_type === type)?.region_name);
      const features = (Array.isArray(r.features) ? r.features : []).map((feature) => str(feature?.name)).filter((name): name is string => !!name);
      return [{ phoneNumber, locality: region("location") ?? region("rate_center"), region: region("state"), upfrontCents: cents(r.cost_information?.upfront_cost), monthlyCents: cents(r.cost_information?.monthly_cost), features }];
    });
  });
}

/** Whether this exact number can still be bought right now. A search never holds it. */
export async function stillAvailable(fetcher: Fetcher, phoneNumber: string): Promise<Answer<boolean>> {
  const digits = phoneNumber.replace(/\D/g, "");
  // The whole number after the area code (Telnyx matches these patterns without it when the area code is given), so
  // the answer is about this exact number. Matching only its last four digits could list 100 other numbers in the
  // area code first and leave this one out, reading an available number as taken.
  const found = await searchNumbers(fetcher, { areaCode: digits.slice(-10, -7), startsWith: digits.slice(-7), endsWith: digits.slice(-4), limit: 10 });
  return found.ok ? { ok: true, value: found.value.some((row) => row.phoneNumber === phoneNumber) } : found;
}

export type NumberOrder = { orderId: string; status: "pending" | "success" | "failure" | "cancelled" | "deleted" };

/** Buys one number onto the messaging profile, tagged with a reference the order can be found by afterwards. */
export function orderNumber(fetcher: Fetcher, input: { phoneNumber: string; messagingProfileId: string | null; reference: string }): Promise<Answer<NumberOrder>> {
  return call(fetcher, "POST", "/number_orders", { phone_numbers: [{ phone_number: input.phoneNumber }], ...(input.messagingProfileId ? { messaging_profile_id: input.messagingProfileId } : {}), customer_reference: input.reference }, (json) => readOrder((json as { data?: unknown })?.data));
}

export function getNumberOrder(fetcher: Fetcher, orderId: string): Promise<Answer<NumberOrder>> {
  return call(fetcher, "GET", `/number_orders/${encodeURIComponent(orderId)}`, null, (json) => readOrder((json as { data?: unknown })?.data));
}

/** The orders made with this reference. Used when an order call's outcome is unknown. */
export function findOrders(fetcher: Fetcher, reference: string): Promise<Answer<NumberOrder[]>> {
  const query = new URLSearchParams({ "filter[customer_reference]": reference });
  return call(fetcher, "GET", `/number_orders?${query}`, null, (json) => {
    const rows = (json as { data?: unknown[] } | null)?.data;
    if (!Array.isArray(rows)) return null;
    return rows.map(readOrder).filter((row): row is NumberOrder => row !== null);
  });
}

const ORDER_STATUSES = ["pending", "success", "failure", "cancelled", "deleted"] as const;
function readOrder(data: unknown): NumberOrder | null {
  const row = data as { id?: unknown; status?: unknown } | null;
  const orderId = str(row?.id);
  const status = row?.status;
  if (!orderId || !ORDER_STATUSES.includes(status as NumberOrder["status"])) return null;
  return { orderId, status: status as NumberOrder["status"] };
}

// ── Brand ────────────────────────────────────────────────────────────────────────────────────────

export type BrandInput = {
  entityType: string;
  displayName: string;
  companyName?: string;
  ein?: string;
  firstName?: string;
  lastName?: string;
  mobilePhone?: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  email: string;
  website?: string;
  vertical: string;
  stockSymbol?: string;
  stockExchange?: string;
  businessContactEmail?: string;
  webhookURL?: string;
  /** A Telnyx mock brand: validated and stored by Telnyx, never sent to the carriers. Only the staff Telnyx check sets it. */
  mock?: boolean;
};

export type BrandState = { brandId: string; identityStatus: string | null; status: string | null; failure: string | null; fields: string[]; displayName: string | null; email: string | null };

function brandBody(input: BrandInput) {
  const sole = input.entityType === "SOLE_PROPRIETOR";
  const body: Record<string, unknown> = { entityType: input.entityType, displayName: input.displayName, country: "US", email: input.email, vertical: input.vertical, phone: input.phone, street: input.street, city: input.city, state: input.state, postalCode: input.postalCode };
  if (input.website) body.website = input.website;
  if (sole) Object.assign(body, { firstName: input.firstName, lastName: input.lastName, mobilePhone: input.mobilePhone });
  else Object.assign(body, { companyName: input.companyName, ...(input.ein ? { ein: `${input.ein.slice(0, 2)}-${input.ein.slice(2)}` } : {}) });
  if (input.entityType === "PUBLIC_PROFIT") Object.assign(body, { stockSymbol: input.stockSymbol, stockExchange: input.stockExchange, businessContactEmail: input.businessContactEmail });
  if (input.webhookURL) body.webhookURL = input.webhookURL;
  if (input.mock) body.mock = true;
  return body;
}

export function createBrand(fetcher: Fetcher, input: BrandInput): Promise<Answer<BrandState>> {
  return call(fetcher, "POST", "/10dlc/brand", brandBody(input), readBrand);
}

/** Corrects a brand's details. A corrected brand is then revetted. */
export function updateBrand(fetcher: Fetcher, brandId: string, input: BrandInput): Promise<Answer<BrandState>> {
  return call(fetcher, "PUT", `/10dlc/brand/${encodeURIComponent(brandId)}`, brandBody(input), readBrand);
}

export function revetBrand(fetcher: Fetcher, brandId: string): Promise<Answer<BrandState>> {
  return call(fetcher, "PUT", `/10dlc/brand/${encodeURIComponent(brandId)}/revet`, null, readBrand);
}

export function getBrand(fetcher: Fetcher, brandId: string): Promise<Answer<BrandState>> {
  return call(fetcher, "GET", `/10dlc/brand/${encodeURIComponent(brandId)}`, null, readBrand);
}

/** Brands with this display name, to find one a lost answer may have created. */
export function findBrands(fetcher: Fetcher, displayName: string): Promise<Answer<BrandState[]>> {
  const query = new URLSearchParams({ displayName, recordsPerPage: "50" });
  return call(fetcher, "GET", `/10dlc/brand?${query}`, null, (json) => records(json).map((row) => readBrand(row)).filter((row): row is BrandState => row !== null));
}

function readBrand(json: unknown): BrandState | null {
  const brand = unwrap(json);
  const brandId = str(brand?.brandId);
  if (!brandId) return null;
  const why = reasons(brand?.failureReasons);
  return { brandId, identityStatus: str(brand?.identityStatus), status: str(brand?.status), failure: why.words, fields: why.fields, displayName: str(brand?.displayName), email: str(brand?.email) };
}

/** Sends a sole proprietor the carriers' one-time code. `pinSms` must contain @OTP_PIN@. */
export function sendBrandCode(fetcher: Fetcher, brandId: string, input: { pinSms: string; successSms: string }): Promise<Answer<{ referenceId: string | null }>> {
  return call(fetcher, "POST", `/10dlc/brand/${encodeURIComponent(brandId)}/smsOtp`, input, (json) => ({ referenceId: str(unwrap(json)?.referenceId) }));
}

export function verifyBrandCode(fetcher: Fetcher, brandId: string, otpPin: string): Promise<Answer<true>> {
  return call(fetcher, "PUT", `/10dlc/brand/${encodeURIComponent(brandId)}/smsOtp`, { otpPin }, () => true);
}

// ── Campaign ─────────────────────────────────────────────────────────────────────────────────────

export type CampaignInput = {
  brandId: string;
  usecase: string;
  subUsecases?: string[];
  description: string;
  messageFlow: string;
  sample1: string;
  sample2?: string;
  sample3?: string;
  sample4?: string;
  sample5?: string;
  helpMessage: string;
  optinMessage: string;
  optoutMessage: string;
  helpKeywords: string;
  optinKeywords: string;
  optoutKeywords: string;
  subscriberOptin: boolean;
  subscriberOptout: boolean;
  subscriberHelp: boolean;
  embeddedLink: boolean;
  embeddedLinkSample?: string;
  embeddedPhone: boolean;
  numberPool: boolean;
  ageGated: boolean;
  directLending: boolean;
  termsAndConditions: boolean;
  privacyPolicyLink: string;
  termsAndConditionsLink: string;
  referenceId: string;
  webhookURL?: string;
};

export type CampaignState = { campaignId: string; campaignStatus: string | null; status: string | null; failure: string | null; referenceId: string | null };

export function createCampaign(fetcher: Fetcher, input: CampaignInput): Promise<Answer<CampaignState>> {
  return call(fetcher, "POST", "/10dlc/campaignBuilder", input, readCampaign);
}

/** Corrects what Telnyx allows changing on a filed campaign: samples, message flow and HELP reply. */
export function updateCampaign(fetcher: Fetcher, campaignId: string, input: Pick<CampaignInput, "sample1" | "sample2" | "sample3" | "sample4" | "sample5" | "messageFlow" | "helpMessage" | "webhookURL">): Promise<Answer<CampaignState>> {
  return call(fetcher, "PUT", `/10dlc/campaign/${encodeURIComponent(campaignId)}`, input, readCampaign);
}

/** Asks for a campaign the carriers turned down to be reviewed again, after it was corrected. */
export function appealCampaign(fetcher: Fetcher, campaignId: string, reason: string): Promise<Answer<true>> {
  return call(fetcher, "POST", `/10dlc/campaign/${encodeURIComponent(campaignId)}/appeal`, { appeal_reason: reason.slice(0, 1000) }, () => true);
}

export function getCampaign(fetcher: Fetcher, campaignId: string): Promise<Answer<CampaignState>> {
  return call(fetcher, "GET", `/10dlc/campaign/${encodeURIComponent(campaignId)}`, null, readCampaign);
}

/** The brand's campaigns, to find one a lost answer may have created (matched by reference). */
export function findCampaigns(fetcher: Fetcher, brandId: string): Promise<Answer<CampaignState[]>> {
  const query = new URLSearchParams({ brandId, recordsPerPage: "50" });
  return call(fetcher, "GET", `/10dlc/campaign?${query}`, null, (json) => records(json).map((row) => readCampaign(row)).filter((row): row is CampaignState => row !== null));
}

function readCampaign(json: unknown): CampaignState | null {
  const campaign = unwrap(json);
  const campaignId = str(campaign?.campaignId);
  return campaignId ? { campaignId, campaignStatus: str(campaign?.campaignStatus), status: str(campaign?.status), failure: reasons(campaign?.failureReasons).words, referenceId: str(campaign?.referenceId) } : null;
}

// ── Assignment ───────────────────────────────────────────────────────────────────────────────────

export type Assignment = { assignmentStatus: string | null; failure: string | null };

export function assignNumber(fetcher: Fetcher, input: { phoneNumber: string; campaignId: string }): Promise<Answer<Assignment>> {
  return call(fetcher, "POST", "/10dlc/phone_number_campaigns", { phoneNumber: input.phoneNumber, campaignId: input.campaignId }, readAssignment);
}

export function getAssignment(fetcher: Fetcher, phoneNumber: string): Promise<Answer<Assignment>> {
  return call(fetcher, "GET", `/10dlc/phone_number_campaigns/${encodeURIComponent(phoneNumber)}`, null, readAssignment);
}

function readAssignment(json: unknown): Assignment | null {
  const row = unwrap(json);
  if (!row || (row.assignmentStatus === undefined && row.phoneNumber === undefined)) return null;
  return { assignmentStatus: str(row.assignmentStatus), failure: reasons(row.failureReasons).words };
}

// ── Account checks (the staff Telnyx check, convex/telnyxCheck.ts) ───────────────────────────────

/** How many 10DLC brands the account has: answers only if the API key is accepted. */
export function countBrands(fetcher: Fetcher): Promise<Answer<number>> {
  return call(fetcher, "GET", "/10dlc/brand?recordsPerPage=1", null, (json) => {
    const total = (json as { totalRecords?: unknown } | null)?.totalRecords;
    return typeof total === "number" ? total : records(json).length;
  });
}

/** The messaging profile numbers are ordered onto. Only its name, state and webhook address are read; its secret never is. */
export function getMessagingProfile(fetcher: Fetcher, id: string): Promise<Answer<{ name: string | null; enabled: boolean; webhookUrl: string | null }>> {
  return call(fetcher, "GET", `/messaging_profiles/${encodeURIComponent(id)}`, null, (json) => {
    const row = (json as { data?: Record<string, unknown> } | null)?.data;
    if (!row || typeof row !== "object") return null;
    return { name: str(row.name), enabled: row.enabled !== false, webhookUrl: str(row.webhook_url) };
  });
}

/**
 * A company's own messaging profile (developers.telnyx.com/api-reference/messaging-profiles). Telnyx keeps
 * opt-outs per profile, so one per company keeps one company's STOP from blocking another's texts. US only;
 * texts coming in and delivery reports go to this backend.
 */
export function createMessagingProfile(fetcher: Fetcher, input: { name: string; webhookUrl: string }): Promise<Answer<{ id: string; name: string | null }>> {
  return call(fetcher, "POST", "/messaging_profiles", { name: input.name, enabled: true, webhook_url: input.webhookUrl, webhook_api_version: "2", whitelisted_destinations: ["US"] }, (json) => {
    const row = (json as { data?: Record<string, unknown> } | null)?.data;
    const id = str(row?.id);
    return id ? { id, name: str(row?.name) } : null;
  });
}

/** Profiles with exactly this name, to find one whose creation answer was lost before making another. */
export function findMessagingProfiles(fetcher: Fetcher, name: string): Promise<Answer<{ id: string; name: string }[]>> {
  return call(fetcher, "GET", `/messaging_profiles?filter%5Bname%5D=${encodeURIComponent(name)}&page%5Bsize%5D=250`, null, (json) => {
    const list = (json as { data?: unknown } | null)?.data;
    if (!Array.isArray(list)) return null;
    return list
      .map((row) => ({ id: str((row as Record<string, unknown>).id), name: str((row as Record<string, unknown>).name) }))
      .filter((row): row is { id: string; name: string } => row.id !== null && row.name === name);
  });
}

/**
 * The profile's own answer to STOP, START or HELP, in the company's registered words. Telnyx answers these
 * itself (and blocks on STOP); Selestial records the opt-out from the inbound webhook and doesn't answer twice.
 */
export function setAutoResponse(fetcher: Fetcher, profileId: string, input: { op: "stop" | "start" | "info"; keywords: string[]; text: string }): Promise<Answer<true>> {
  return call(fetcher, "POST", `/messaging_profiles/${encodeURIComponent(profileId)}/autoresp_configs`, { op: input.op, keywords: input.keywords, country_code: "US", resp_text: input.text.slice(0, 320) }, () => true);
}

/**
 * What the Telnyx account can still spend (GET /v2/balance): `available_credit` (balance plus credit limit)
 * when Telnyx gives it, otherwise the balance. In units of $0.0001; null when not in USD. Read only.
 */
export function getBalance(fetcher: Fetcher): Promise<Answer<{ units: number | null }>> {
  return call(fetcher, "GET", "/balance", null, (json) => {
    const row = (json as { data?: Record<string, unknown> } | null)?.data;
    if (!row || typeof row !== "object") return null;
    const amount = Number(typeof row.available_credit === "string" || typeof row.available_credit === "number" ? row.available_credit : row.balance);
    return { units: row.currency === "USD" && Number.isFinite(amount) ? Math.round(amount * 10_000) : null };
  });
}

/** Removes a mock filing made by the staff Telnyx check. */
export function deleteCampaign(fetcher: Fetcher, campaignId: string): Promise<Answer<true>> {
  return call(fetcher, "DELETE", `/10dlc/campaign/${encodeURIComponent(campaignId)}`, null, () => true);
}

export function deleteBrand(fetcher: Fetcher, brandId: string): Promise<Answer<true>> {
  return call(fetcher, "DELETE", `/10dlc/brand/${encodeURIComponent(brandId)}`, null, () => true);
}

// ── Giving a number up (convex/texting.ts `offboard`, docs/texting/03-offboarding.md) ─────────────
//
// NOT YET EXERCISED AGAINST LIVE TELNYX. The shapes below follow Telnyx's v2 API reference as read on
// 2026-11-22: `GET /v2/phone_numbers?filter[phone_number]=` lists the account's own numbers wrapped in `data`
// with each number's `id`; `DELETE /v2/phone_numbers/{id}` releases a number; and
// `DELETE /v2/10dlc/phone_number_campaigns/{phoneNumber}` takes a number off its campaign. Run the staff
// procedure against one real number, watching Mission Control, before relying on any of them.

/** The account's own record of a number, or null when the account no longer has it (released, or moved away). */
export function findOwnedNumber(fetcher: Fetcher, phoneNumber: string): Promise<Answer<{ id: string; status: string | null } | null>> {
  const query = new URLSearchParams({ "filter[phone_number]": phoneNumber });
  return call(fetcher, "GET", `/phone_numbers?${query}`, null, (json) => {
    const rows = (json as { data?: unknown } | null)?.data;
    if (!Array.isArray(rows)) return null;
    const mine = rows.filter((row): row is Record<string, unknown> => !!row && typeof row === "object").find((row) => row.phone_number === phoneNumber);
    const id = str(mine?.id);
    // Wrapped, because "not there" (null) is an answer here, not an unexpected shape.
    return { found: id ? { id, status: str(mine?.status) } : null };
  }).then((answer) => (answer.ok ? { ok: true as const, value: answer.value.found } : answer));
}

/** What the account says about one of its numbers: its state, kind, messaging profile and 10DLC campaign. Null when it isn't there. Read-only (shape checked against the live API, 2026-12-21). */
export type NumberFacts = { status: string | null; tollFree: boolean; profileId: string | null; campaignId: string | null };
export function getNumberFacts(fetcher: Fetcher, phoneNumber: string): Promise<Answer<NumberFacts | null>> {
  const query = new URLSearchParams({ "filter[phone_number]": phoneNumber });
  return call(fetcher, "GET", `/phone_numbers?${query}`, null, (json) => {
    const rows = (json as { data?: unknown } | null)?.data;
    if (!Array.isArray(rows)) return null;
    const mine = rows.filter((row): row is Record<string, unknown> => !!row && typeof row === "object").find((row) => row.phone_number === phoneNumber);
    return { found: mine ? { status: str(mine.status), tollFree: str(mine.phone_number_type) === "toll_free" || /^\+18(00|33|44|55|66|77|88)/.test(phoneNumber), profileId: str(mine.messaging_profile_id), campaignId: str(mine.messaging_campaign_id) } : null };
  }).then((answer) => (answer.ok ? { ok: true as const, value: answer.value.found } : answer));
}

/** A toll-free number's verification ("Verified", "In Progress", "Rejected", …), or null when none was ever filed. */
export function getTollFreeStatus(fetcher: Fetcher, phoneNumber: string): Promise<Answer<string | null>> {
  const query = new URLSearchParams({ page: "1", page_size: "20", phone_number: phoneNumber });
  return call(fetcher, "GET", `/messaging_tollfree/verification/requests?${query}`, null, (json) => {
    const row = json as { records?: unknown } | null;
    if (!Array.isArray(row?.records)) return null;
    const states = records(json)
      .filter((item) => Array.isArray(item.phoneNumbers) && item.phoneNumbers.some((entry) => (entry as { phoneNumber?: unknown } | null)?.phoneNumber === phoneNumber))
      .map((item) => str(item.verificationStatus));
    return { status: states.find((state) => state === "Verified") ?? states[0] ?? null };
  }).then((answer) => (answer.ok ? { ok: true as const, value: answer.value.status } : answer));
}

/** Takes a number off its 10DLC campaign. Texts from it stop being registered traffic at once. */
export function unassignNumber(fetcher: Fetcher, phoneNumber: string): Promise<Answer<true>> {
  return call(fetcher, "DELETE", `/10dlc/phone_number_campaigns/${encodeURIComponent(phoneNumber)}`, null, () => true);
}

/** Releases a number from the account, by the id `findOwnedNumber` returned. Permanent: Telnyx does not give it back. */
export function releaseNumber(fetcher: Fetcher, id: string): Promise<Answer<true>> {
  return call(fetcher, "DELETE", `/phone_numbers/${encodeURIComponent(id)}`, null, () => true);
}

// ── What statuses mean ───────────────────────────────────────────────────────────────────────────

export const BRAND_READY = new Set(["VERIFIED", "VETTED_VERIFIED"]);
/** Verification failed: the details need correcting. SELF_DECLARED is not here: a sole proprietor is SELF_DECLARED until its one-time code is confirmed. */
export const brandFailed = (brand: Pick<BrandState, "identityStatus" | "status">) => brand.identityStatus === "UNVERIFIED" || brand.status === "REGISTRATION_FAILED";
export const CAMPAIGN_READY = new Set(["MNO_PROVISIONED"]);
/** Turned down: the owner can correct it and it is filed again. */
export const CAMPAIGN_REJECTED = new Set(["TCR_FAILED", "TELNYX_FAILED", "MNO_REJECTED", "MNO_PROVISIONING_FAILED"]);
/** Telnyx accepts an appeal only from these. */
export const CAMPAIGN_APPEALABLE = new Set(["TELNYX_FAILED", "MNO_REJECTED"]);
/** Approved once, then stopped by the carriers. */
export const CAMPAIGN_INTERRUPTED = new Set(["TCR_SUSPENDED", "TCR_EXPIRED", "MNO_SUSPENDED", "TELNYX_SUSPENDED"]);
export const ASSIGNED = "ASSIGNED";
export const ASSIGNMENT_FAILED = new Set(["FAILED", "FAILED_ASSIGNMENT"]);

// ── Number porting eligibility (assisted porting, convex/textingReview.ts) ──────────────────────────

export type Portability = { phoneNumber: string; portable: boolean; fastPortable: boolean; reason: string | null };

/**
 * Asks Telnyx whether numbers can be moved to it (`POST /v2/portability_checks`, answered at once). It creates
 * no porting order. Telnyx's reference does not say whether a check is charged, so only staff run it, on an
 * owner's saved request. It is a POST, so a non-production backend refuses it like any other.
 */
export function checkPortability(fetcher: Fetcher, phoneNumbers: string[]): Promise<Answer<Portability[]>> {
  return call(fetcher, "POST", "/portability_checks", { phone_numbers: phoneNumbers }, (json) => {
    const list = (json as { data?: unknown } | null)?.data;
    if (!Array.isArray(list)) return null;
    return list
      .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
      .map((row) => ({ phoneNumber: str(row.phone_number) ?? "", portable: row.portable === true, fastPortable: row.fast_portable === true, reason: str(row.not_portable_reason) }));
  });
}
