/**
 * Public cleaning contracts from SAM.gov, the US government's own feed (docs/prospector/08-five-views.md). One shared read for
 * everyone: a notice is public, so nothing about a company is ever sent, and a company's own marks live elsewhere.
 *
 * READ AGAINST THE DOCUMENTATION, NEVER CALLED. The request, its limits, the fields and the answers' codes follow GSA's published page
 * (open.gsa.gov/api/get-opportunities-public-api, v2, read on January 2, 2027). They are kept in `requestUrl` and `noticeOf`. Three
 * things that page doesn't settle, to see in one real answer before SAM_GOV_USE is set to "approved": how a deadline is written (none of its
 * examples has one), whether a notice's own page opens without signing in, and how many requests a day this key gets. Until then nothing
 * is called.
 *
 *  - GET https://api.sam.gov/opportunities/v2/search with Selestial's own free key (SAM_GOV_API_KEY, server side only).
 *  - Two questions a day cover the country: NAICS 561720 (janitorial services) and PSC S201 (custodial-janitorial), posted in
 *    the last year. The daily allowance depends on the key's account, and can be as low as ten.
 *  - Only what the notice states is kept. A deadline without a time zone is not a deadline until a person checks it.
 */
import { providerFetch } from "../prospector/providers/transport";
import type { ProviderState } from "../prospector/spec";

const ENDPOINT = "https://api.sam.gov/opportunities/v2/search";
const DAY = 24 * 60 * 60 * 1000;
export const SAM_PAGE = 1000;
/** Pages read for one question in one refresh. Two thousand live cleaning notices would be unusual. */
export const SAM_PAGES = 3;
export const SAM_QUERIES = [{ ncode: "561720" }, { ccode: "S201" }] as const;
export type SamQuery = (typeof SAM_QUERIES)[number];

export function samStatus(env: Record<string, string | undefined> = process.env): { state: ProviderState; words: string } {
  if (!env.SAM_GOV_API_KEY?.trim()) return { state: "not_configured", words: "Public bids need Selestial's free SAM.gov key. Nothing is called until then." };
  if (env.SAM_GOV_USE?.trim() !== "approved") return { state: "awaiting_access", words: "Waiting for Selestial to check SAM.gov's feed. Nothing is called until then." };
  return { state: "available", words: "Federal cleaning contracts from SAM.gov, free." };
}

const us = (at: number) => {
  const [y, m, d] = new Date(at).toISOString().slice(0, 10).split("-");
  return `${m}/${d}/${y}`;
};

/** One page of one question. The key goes in the address, as SAM.gov asks, so the address is never logged or kept. */
export function requestUrl(query: SamQuery, page: number, now: number, key: string): string {
  const url = new URL(ENDPOINT);
  url.searchParams.set("api_key", key);
  // A day short of the year the feed allows.
  url.searchParams.set("postedFrom", us(now - 364 * DAY));
  url.searchParams.set("postedTo", us(now));
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  url.searchParams.set("limit", String(SAM_PAGE));
  url.searchParams.set("offset", String(page));
  return url.toString();
}

/** open: taking bids. planned: announced ahead of a request. review: taking bids, but something a bidder needs isn't stated. */
export const NOTICE_STATES = ["open", "planned", "review", "closed", "cancelled", "awarded"] as const;
export type NoticeState = (typeof NOTICE_STATES)[number];

export type Notice = {
  noticeId: string;
  /** One request across its amendments and copies. */
  key: string;
  solicitation?: string;
  title: string;
  issuer: string;
  state: NoticeState;
  typeWords: string;
  naics?: string;
  psc?: string;
  setAside?: string;
  postedAt?: number;
  deadlineAt?: number;
  /** The deadline exactly as the source gave it, time zone included. */
  deadlineText?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  url: string;
};

const text = (value: unknown, max = 200): string | undefined => (typeof value === "string" && value.replace(/\s+/g, " ").trim() ? value.replace(/\s+/g, " ").trim().slice(0, max) : undefined);
const SMALL = new Set(["of", "the", "and", "for", "at", "in", "to", "on"]);
/** The feed writes many names in capitals. Said as a person would write them, with short names (GSA, VA) left as they are. */
export const readable = (value: string): string =>
  /[a-z]/.test(value) ? value : value.replace(/[A-Z][A-Z']*/g, (word, at: number) => (SMALL.has(word.toLowerCase()) ? (at === 0 ? word[0]! + word.slice(1).toLowerCase() : word.toLowerCase()) : word.length <= 3 ? word : word[0]! + word.slice(1).toLowerCase()));

const named = (value: unknown): string | undefined => text(typeof value === "object" && value !== null ? ((value as { code?: unknown }).code ?? (value as { name?: unknown }).name) : value, 80);
const nameOf = (value: unknown): string | undefined => text(typeof value === "object" && value !== null ? (value as { name?: unknown }).name : value, 80);

/** A solicitation number on one spelling, so a copy with other punctuation is the same request. */
export const solicitationKey = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]+/g, "");

const CLEANING = /\b(janitor\w*|custodial|clean(ing|ers?)|housekeep\w*|sanitation)\b/i;
/** Cleaning a building, not ducts, hulls, kitchens' exhaust, laundry or hazardous waste, which the same codes also hold. */
const OTHER_CLEANING = /\b(dry clean\w*|laundry|linen|hood|duct|septic|tank|sewer|hazardous|hazmat|abatement|vessel|aircraft|vehicle|chimney|window blind)\b/i;

export function isBuildingCleaning(input: { title: string; naics?: string; psc?: string }): boolean {
  if (OTHER_CLEANING.test(input.title)) return false;
  return input.psc === "S201" || input.naics === "561720" || CLEANING.test(input.title);
}

/** "2027-01-14T14:00:00-05:00": an instant only when the source gave the time zone. */
export function deadlineOf(value: unknown): { at?: number; words?: string } {
  const words = text(value, 60);
  if (!words) return {};
  const at = /T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(words) ? Date.parse(words) : Number.NaN;
  return Number.isFinite(at) ? { at, words } : { words };
}

const OPEN = /^(solicitation|combined synopsis\/solicitation)$/i;
const PLANNED = /^(pre[- ]?solicitation|sources sought|special notice)$/i;

/**
 * Where a person reads it. The feed gives an address, no address, the word "null", or one on the old beta site that is gone: for all but the first,
 * the same page by its number. An address anywhere else isn't this feed's, and the record isn't kept.
 */
function pageOf(uiLink: unknown, noticeId: string): string | null {
  const link = text(uiLink, 400);
  const own = /^[a-z0-9-]{3,64}$/i.test(noticeId) ? `https://sam.gov/opp/${noticeId}/view` : null;
  if (!link || link === "null" || /^https:\/\/beta\.sam\.gov\//i.test(link)) return own;
  return /^https:\/\/([a-z0-9-]+\.)*sam\.gov\//i.test(link) ? link : null;
}

/** One record as a notice, or null when it isn't a building-cleaning request with somewhere to read it. */
export function noticeOf(row: Record<string, unknown>, now: number): Notice | null {
  const noticeId = text(row.noticeId, 64);
  const title = text(row.title, 240);
  const url = noticeId ? pageOf(row.uiLink, noticeId) : null;
  const naics = text(row.naicsCode, 10);
  const psc = text(row.classificationCode, 10);
  if (!noticeId || !title || !url) return null;
  if (!isBuildingCleaning({ title, naics, psc })) return null;
  const solicitation = text(row.solicitationNumber, 80);
  const issuer = text(row.fullParentPathName, 400)?.split(".").map((part) => part.trim()).filter(Boolean).at(-1) ?? text(row.department, 200) ?? "A federal agency";
  const place = (row.placeOfPerformance ?? {}) as Record<string, unknown>;
  const region = named(place.state)?.toUpperCase();
  const postalCode = /^(\d{5})/.exec(text(place.zip, 10) ?? "")?.[1];
  const deadline = deadlineOf(row.responseDeadLine);
  const type = text(row.type, 80) ?? "Notice";
  const posted = Date.parse(text(row.postedDate, 40) ?? "");
  const inactive = text(row.active, 5)?.toLowerCase() === "no";
  const state: NoticeState = /\bcancel+ed\b/i.test(title)
    ? "cancelled"
    : /^award/i.test(type)
      ? "awarded"
      : inactive || (deadline.at !== undefined && deadline.at <= now)
        ? "closed"
        : OPEN.test(type)
          ? deadline.at === undefined
            ? "review"
            : "open"
          : PLANNED.test(type)
            ? "planned"
            : "closed";
  return {
    noticeId,
    key: `sam:${solicitation ? solicitationKey(solicitation) : noticeId}`,
    ...(solicitation ? { solicitation } : {}),
    title: readable(title),
    issuer: readable(issuer).slice(0, 160),
    state,
    typeWords: type,
    ...(naics ? { naics } : {}),
    ...(psc ? { psc } : {}),
    ...(text(row.typeOfSetAsideDescription, 120) ? { setAside: text(row.typeOfSetAsideDescription, 120)! } : {}),
    ...(Number.isFinite(posted) ? { postedAt: posted } : {}),
    ...(deadline.at !== undefined ? { deadlineAt: deadline.at } : {}),
    ...(deadline.words ? { deadlineText: deadline.words } : {}),
    ...(nameOf(place.city) ? { city: readable(nameOf(place.city)!) } : {}),
    ...(region && /^[A-Z]{2}$/.test(region) ? { region } : {}),
    ...(postalCode ? { postalCode } : {}),
    url,
  };
}

/** One row per request: the newest of its amendments and copies says where it stands. */
export function newestByKey(notices: readonly Notice[]): Notice[] {
  const out = new Map<string, Notice>();
  for (const notice of notices) {
    const other = out.get(notice.key);
    if (!other || (notice.postedAt ?? 0) > (other.postedAt ?? 0) || ((notice.postedAt ?? 0) === (other.postedAt ?? 0) && notice.noticeId > other.noticeId)) out.set(notice.key, notice);
  }
  return [...out.values()];
}

export type SamAnswer =
  | { kind: "ok"; notices: Notice[]; received: number; /** Every page was read, so a request that isn't here any more was taken down. */ whole: boolean }
  | { kind: "failure"; state: ProviderState; words: string; retryAfterMs?: number };

function failureFor(status: number, retryAfter: string | null): Extract<SamAnswer, { kind: "failure" }> {
  const seconds = Number(retryAfter);
  if (status === 401 || status === 403) return { kind: "failure", state: "missing_permission", words: "SAM.gov refused Selestial's key. Selestial has been told." };
  if (status === 429) return { kind: "failure", state: "quota_exhausted", words: "Today's SAM.gov requests are used up. It is asked again tomorrow.", ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterMs: Math.min(seconds * 1000, DAY) } : {}) };
  return { kind: "failure", state: "temporarily_unavailable", words: "SAM.gov isn't answering right now. It is asked again later." };
}

/** Every cleaning notice of the last year, both questions, with its repeats and amendments folded together. */
export async function readSam(now: number): Promise<SamAnswer> {
  const status = samStatus();
  if (status.state !== "available") return { kind: "failure", state: status.state, words: status.words };
  const key = process.env.SAM_GOV_API_KEY!.trim();
  const found: Notice[] = [];
  const seen = new Set<string>();
  let received = 0;
  let whole = true;
  let nothing = 0;
  for (const query of SAM_QUERIES) {
    let read = 0;
    for (let page = 0; page < SAM_PAGES; page += 1) {
      let response: Response;
      try {
        response = await providerFetch(requestUrl(query, page, now, key), { method: "GET", headers: { Accept: "application/json" } }, 45_000);
      } catch {
        return failureFor(0, null);
      }
      // "No Data found", as the feed says it. One question can have none; nothing already here is taken down for it.
      if (response.status === 404) {
        whole = false;
        if (page === 0) nothing += 1;
        break;
      }
      if (!response.ok) return failureFor(response.status, response.headers.get("retry-after"));
      const json = (await response.json().catch(() => null)) as { totalRecords?: unknown; opportunitiesData?: unknown } | null;
      // A success with no list in it is not "nothing out for bid".
      if (!json || !Array.isArray(json.opportunitiesData)) return { kind: "failure", state: "temporarily_unavailable", words: "SAM.gov answered with something unreadable. It is asked again later." };
      const rows = json.opportunitiesData as Record<string, unknown>[];
      const total = typeof json.totalRecords === "number" ? json.totalRecords : rows.length;
      const fresh = rows.filter((row) => typeof row.noticeId === "string" && !seen.has(row.noticeId));
      read += rows.length;
      received += rows.length;
      for (const row of fresh) {
        seen.add(row.noticeId as string);
        const notice = noticeOf(row, now);
        if (notice) found.push(notice);
      }
      if (read >= total) break;
      // An empty page, or the same page again, with more still promised: what is missing isn't known, so nothing is taken down.
      if (!rows.length || (page > 0 && !fresh.length) || page === SAM_PAGES - 1) {
        whole = false;
        break;
      }
    }
  }
  // No cleaning contract anywhere in the country for a year is an address that moved, not an answer.
  if (nothing === SAM_QUERIES.length) return failureFor(404, null);
  return { kind: "ok", notices: newestByKey(found), received, whole };
}
