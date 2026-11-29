/**
 * Campaign attribution: where a company came from, kept as Selestial's own record. Pure, so the public site,
 * the workspace and the backend all read and check it the same way (docs/marketing/meta-conversions.md).
 *
 *   Accepted parameters  utm_source, utm_medium, utm_campaign, utm_id, utm_term, utm_content, placement, fbclid.
 *                        Nothing else from an address is ever kept.
 *   Untrusted            every value is checked here: bounded length, printable characters only, and anything that
 *                        looks like an email address or a phone number is dropped. Ads never need one.
 *   First and latest     the first campaign visit is kept forever; the latest is replaced only by another campaign
 *                        visit. A direct visit (no campaign parameters) changes neither.
 *   fbclid               kept only while advertising is allowed (the visitor's cookie choice). Without it the click
 *                        id is dropped on the spot, never stored, so nothing can later send it to Meta.
 */
export const ATTRIBUTION_COOKIE = "selestial_attr";
export const ATTRIBUTION_DAYS = 90;
export const ATTRIBUTION_VERSION = 1;

export const CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_term", "utm_content", "placement"] as const;
export type CampaignKey = (typeof CAMPAIGN_KEYS)[number];
export const ATTRIBUTION_PARAMS = [...CAMPAIGN_KEYS, "fbclid"] as const;

export type Touch = {
  source?: string;
  medium?: string;
  campaign?: string;
  /** Meta's campaign id ({{campaign.id}}). */
  campaignId?: string;
  /** Meta's ad set id ({{adset.id}}), carried in utm_term. */
  term?: string;
  /** Meta's ad id ({{ad.id}}), carried in utm_content. */
  content?: string;
  placement?: string;
  /** Present only when advertising was allowed when it was seen. */
  fbclid?: string;
  /** The path the visit landed on. Never the query string. */
  landing?: string;
  at: number;
};

/**
 * The visitor's cookie choice as it stood when the record was last written on the public site. The workspace
 * (another host) can't read the public site's consent cookie, so this travels with the record: advertising
 * events for the journey are sent only when it says advertising was allowed.
 */
export type ConsentNote = { ads: boolean; at: number };

export type Attribution = { v: number; first?: Touch; last?: Touch; consent?: ConsentNote };

const FIELD: Record<CampaignKey, keyof Touch> = {
  utm_source: "source",
  utm_medium: "medium",
  utm_campaign: "campaign",
  utm_id: "campaignId",
  utm_term: "term",
  utm_content: "content",
  placement: "placement",
};

const LOOKS_PERSONAL = /@|\b\d{3}[\s.-]?\d{3}[\s.-]?\d{4}\b/;

/** One campaign value, or undefined when it isn't safe to keep. */
export function cleanValue(value: string | null | undefined, max = 120): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[^\x20-\x7e]/g, "").trim();
  if (!text || text.length > max || LOOKS_PERSONAL.test(text)) return undefined;
  // Meta's own placeholders that were never filled in ({{campaign.id}}) say nothing.
  if (/^\{\{.*\}\}$/.test(text)) return undefined;
  return text;
}

export function cleanClickId(value: string | null | undefined): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,400}$/.test(value) ? value : undefined;
}

/** The path only, bounded. */
export function cleanPath(path: string | null | undefined): string | undefined {
  if (typeof path !== "string") return undefined;
  const clean = path.split(/[?#]/)[0].replace(/[^A-Za-z0-9/_.-]/g, "").slice(0, 120);
  return clean.startsWith("/") ? clean : undefined;
}

/** A campaign visit read from an address's query string, or null when it carries no campaign. */
export function touchFromSearch(search: string, input: { landing: string; at: number; advertising: boolean }): Touch | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const touch: Touch = { at: input.at };
  for (const key of CAMPAIGN_KEYS) {
    const value = cleanValue(params.get(key));
    if (value) (touch as Record<string, unknown>)[FIELD[key]] = value;
  }
  const fbclid = input.advertising ? cleanClickId(params.get("fbclid")) : undefined;
  if (fbclid) touch.fbclid = fbclid;
  if (!isCampaign(touch)) return null;
  const landing = cleanPath(input.landing);
  if (landing) touch.landing = landing;
  return touch;
}

/** A visit counts as a campaign visit when it names a source or campaign, or carries an ad click id. */
export function isCampaign(touch: Touch | undefined | null): touch is Touch {
  return Boolean(touch && (touch.source || touch.campaign || touch.campaignId || touch.fbclid));
}

/** First stays; latest moves only for another campaign visit. */
export function merge(existing: Attribution | null, touch: Touch | null, consent?: ConsentNote): Attribution {
  const note = consent ?? existing?.consent;
  const base: Attribution = { v: ATTRIBUTION_VERSION, ...(existing?.first ? { first: existing.first } : {}), ...(existing?.last ? { last: existing.last } : {}), ...(note ? { consent: note } : {}) };
  if (!touch) return base;
  return { ...base, first: base.first ?? touch, last: touch };
}

/** Removes ad click ids, for when advertising is (or becomes) not allowed. */
export function withoutClickIds(value: Attribution): Attribution {
  const strip = (touch?: Touch) => {
    if (!touch) return undefined;
    const { fbclid: _drop, ...rest } = touch;
    void _drop;
    return rest;
  };
  return { v: value.v, ...(value.first ? { first: strip(value.first) } : {}), ...(value.last ? { last: strip(value.last) } : {}), ...(value.consent ? { consent: value.consent } : {}) };
}

/** Checks a whole record from an untrusted place (a cookie, a browser call). Anything wrong is dropped. */
export function checkAttribution(raw: unknown, now: number): Attribution | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as { v?: unknown; first?: unknown; last?: unknown };
  if (value.v !== ATTRIBUTION_VERSION) return null;
  const touch = (input: unknown): Touch | undefined => {
    if (!input || typeof input !== "object") return undefined;
    const t = input as Record<string, unknown>;
    const at = typeof t.at === "number" && Number.isFinite(t.at) && t.at > 1_600_000_000_000 && t.at <= now + 60_000 ? t.at : null;
    if (at === null) return undefined;
    const out: Touch = { at };
    for (const field of Object.values(FIELD)) {
      const clean = cleanValue(typeof t[field] === "string" ? (t[field] as string) : undefined);
      if (clean) (out as Record<string, unknown>)[field] = clean;
    }
    const fbclid = cleanClickId(typeof t.fbclid === "string" ? t.fbclid : undefined);
    if (fbclid) out.fbclid = fbclid;
    const landing = cleanPath(typeof t.landing === "string" ? t.landing : undefined);
    if (landing) out.landing = landing;
    return isCampaign(out) ? out : undefined;
  };
  const first = touch(value.first);
  const last = touch(value.last);
  const c = (value as { consent?: unknown }).consent as { ads?: unknown; at?: unknown } | undefined;
  const consent = c && typeof c.ads === "boolean" && typeof c.at === "number" && Number.isFinite(c.at) && c.at <= now + 60_000 ? { ads: c.ads, at: c.at } : undefined;
  if (!first && !last && !consent) return null;
  const out: Attribution = { v: ATTRIBUTION_VERSION, ...(first ? { first } : {}), ...(last ? { last } : {}), ...(consent ? { consent } : {}) };
  // A record that says advertising wasn't allowed never carries an ad click id.
  return consent && !consent.ads ? withoutClickIds(out) : out;
}

/** Cookie text: URL-safe JSON. Kept small (well under the 4 KB cookie limit). */
export function serializeAttribution(value: Attribution): string {
  return encodeURIComponent(JSON.stringify(value)).slice(0, 3000);
}

export function parseAttribution(text: string | null | undefined, now: number): Attribution | null {
  if (!text) return null;
  try {
    return checkAttribution(JSON.parse(decodeURIComponent(text)), now);
  } catch {
    return null;
  }
}

export function attributionFromCookieHeader(header: string | null | undefined, now: number): Attribution | null {
  if (!header) return null;
  for (const part of header.split(/;\s*/)) {
    if (part.startsWith(`${ATTRIBUTION_COOKIE}=`)) return parseAttribution(part.slice(ATTRIBUTION_COOKIE.length + 1), now);
  }
  return null;
}

/** A short label for reports: "facebook / paid_social / selestial_recruiter_39", or null when there is none. */
export function touchLabel(touch: Touch | undefined | null): string | null {
  if (!touch) return null;
  return [touch.source ?? "?", touch.medium ?? "?", touch.campaign ?? "?"].join(" / ");
}
