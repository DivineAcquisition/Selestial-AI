/**
 * Keeps a visitor's campaign attribution in one first-party cookie (selestial_attr) on the parent domain, so the
 * public site (www, access) and the workspace (app) read the same record. The rules are in
 * convex/lib/attribution/model.ts; this file only reads and writes the cookie.
 *
 *   Written only while the visitor's choice allows analytics or advertising. With neither, nothing is stored and
 *   an existing record is removed. An ad click id (fbclid) is kept only while advertising is allowed.
 *   Never written on a page where tracking may not run (sign-in, invitations, tokenized links, the workspace):
 *   those pages can read it, never add to it.
 *   The cookie also notes the advertising choice and when it was made, because the workspace can't read the
 *   public site's consent cookie (it lives on www only).
 *
 *   Off until NEXT_PUBLIC_ATTRIBUTION_COOKIE=1 (Vercel). Turn it on only once the Cookies and Tracking page lists
 *   selestial_attr (docs/marketing/meta-conversions.md, "Before switching on"). While it's off nothing is written,
 *   journeys carry no advertising choice, and so no server event goes to Meta.
 */
export function attributionCookieOn(env: Record<string, string | undefined> = { NEXT_PUBLIC_ATTRIBUTION_COOKIE: process.env.NEXT_PUBLIC_ATTRIBUTION_COOKIE }): boolean {
  return env.NEXT_PUBLIC_ATTRIBUTION_COOKIE === "1";
}
import { ATTRIBUTION_COOKIE, ATTRIBUTION_DAYS, attributionFromCookieHeader, merge, serializeAttribution, touchFromSearch, withoutClickIds, type Attribution, type Touch } from "../../../convex/lib/attribution/model";
import { choiceFromCookieHeader } from "@/lib/consent/model";

/** `.selestial.io` on a selestial.io host; host-only anywhere else (localhost, previews). */
export function cookieDomainFor(hostname: string): string {
  const host = hostname.toLowerCase();
  if (host === "selestial.io" || host.endsWith(".selestial.io")) return "; domain=.selestial.io";
  return "";
}

function write(value: Attribution | null) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  const domain = cookieDomainFor(window.location.hostname);
  try {
    if (!value) {
      document.cookie = `${ATTRIBUTION_COOKIE}=; Max-Age=0; Path=/${domain}`;
      if (domain) document.cookie = `${ATTRIBUTION_COOKIE}=; Max-Age=0; Path=/`;
      return;
    }
    document.cookie = `${ATTRIBUTION_COOKIE}=${serializeAttribution(value)}; Path=/; Max-Age=${ATTRIBUTION_DAYS * 86400}; SameSite=Lax${secure}${domain}`;
  } catch {
    // A browser that refuses the cookie just isn't attributed.
  }
}

export function readAttribution(now = Date.now()): Attribution | null {
  if (typeof document === "undefined") return null;
  return attributionFromCookieHeader(document.cookie, now);
}

/**
 * Called on every public page view once the visitor's choice is known (src/components/consent/trackers.tsx).
 * `trackable` is false on pages where tracking may not run: there, nothing is added.
 */
export function rememberCampaign(input: { pathname: string; search: string; analytics: boolean; advertising: boolean; trackable: boolean }) {
  if (typeof document === "undefined" || !attributionCookieOn()) return;
  const now = Date.now();
  const existing = readAttribution(now);
  if (!input.analytics && !input.advertising) {
    if (existing) write(null);
    return;
  }
  if (!input.trackable) return;
  const choice = choiceFromCookieHeader(document.cookie);
  const consent = { ads: input.advertising, at: choice?.t ?? now };
  const touch = touchFromSearch(input.search, { landing: input.pathname, at: now, advertising: input.advertising });
  let next = merge(existing, touch, consent);
  if (!input.advertising) next = withoutClickIds(next);
  // Nothing to say and nothing said before: no cookie.
  if (!next.first && !next.last && !existing) return;
  write(next);
}

/** Meta's own browser cookies, read where they exist. They are only there if the Pixel ran under an advertising choice. */
export function metaBrowserIds(): { fbp: string | null; fbc: string | null } {
  if (typeof document === "undefined") return { fbp: null, fbc: null };
  const get = (name: string) => {
    for (const part of document.cookie.split(/;\s*/)) if (part.startsWith(`${name}=`)) return decodeURIComponent(part.slice(name.length + 1)).slice(0, 500);
    return null;
  };
  return { fbp: get("_fbp"), fbc: get("_fbc") };
}

/**
 * What the workspace passes to the backend at sign-up and checkout: the attribution record, Meta's browser
 * cookies only when that record says advertising was allowed and no Global Privacy Control signal is on now,
 * and this browser's user agent (Meta needs one for website events).
 */
export function journeyContext(): { attribution: Attribution | null; fbp: string | null; fbc: string | null; userAgent: string | null } {
  if (typeof window === "undefined") return { attribution: null, fbp: null, fbc: null, userAgent: null };
  const attribution = readAttribution();
  const gpc = (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
  const ads = attribution?.consent?.ads === true && !gpc;
  const ids = ads ? metaBrowserIds() : { fbp: null, fbc: null };
  // With advertising off now (Global Privacy Control turns it off whatever was accepted), the consent that goes on says
  // so, or the backend reads the old "yes" and sends to Meta (platform review P4-036).
  const shown = ads || !attribution ? attribution : { ...withoutClickIds(attribution), ...(attribution.consent ? { consent: { ...attribution.consent, ads: false } } : {}) };
  return { attribution: shown, ...ids, userAgent: navigator.userAgent.slice(0, 400) };
}

/** journeyContext in the shape the backend's `journey` argument takes (convex/lib/acquisition/journey.ts). */
export function journeyArgs(): { first?: Touch; last?: Touch; consent?: { ads: boolean; at: number }; fbp?: string; fbc?: string; userAgent?: string } {
  const context = journeyContext();
  const a = context.attribution;
  return {
    ...(a?.first ? { first: a.first } : {}),
    ...(a?.last ? { last: a.last } : {}),
    ...(a?.consent ? { consent: a.consent } : {}),
    ...(context.fbp ? { fbp: context.fbp } : {}),
    ...(context.fbc ? { fbc: context.fbc } : {}),
    ...(context.userAgent ? { userAgent: context.userAgent } : {}),
  };
}
