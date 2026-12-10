import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";

import { AddressSearchError, googleDetails, googleSuggest, type GoogleWay } from "@/lib/app/address";
import { serverBackendUrl } from "@/lib/app/server-backend";

import { api } from "../../../../convex/_generated/api";

/**
 * Address search from Selestial's server, with the server-only Places key (GOOGLE_PLACE_API). The browser
 * asks here first (src/lib/app/address.ts), so a key restricted to websites, a page sent with no Referer, or a
 * browser key without Places (New) never stops suggestions. Without the server key it answers
 * "not_configured" and the browser uses its own public key, as before.
 *
 * Served on every host (src/lib/hosts.ts), because the link pages need it too. It answers only requests from
 * Selestial's own pages, checks every input, and limits each visitor's rate and everyone's daily total in
 * the backend (convex/rateLimits.ts), so it can't be used as a free Places proxy. The same-site check stops
 * other websites' pages, not a script that sets the headers itself; the backend's limits are what stop that.
 * It returns only what the address fields need: no key, no Google response passed through.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex" };
const WINDOW_MS = 60_000;
/** A person typing an address makes a few requests a second at most, and a handful of addresses in a minute. */
const PER_WINDOW = 90;
/** How long a search waits for the backend's answer about its limits before using this copy's own count. */
const LIMIT_TIMEOUT_MS = 1500;
const hits = new Map<string, { at: number; count: number }>();

/**
 * Whether this visitor may ask Google now. The limits are kept in Convex (convex/rateLimits.ts): Vercel runs
 * many copies of this server and starts fresh ones at will, so a count held in one copy's memory is no limit
 * at all, and only the backend can also hold a ceiling for everyone together. The visitor is passed as a
 * hash of their address, never the address.
 *
 * When the backend can't answer (not configured, a preview, down, slow), this copy's own count is used, so
 * address entry keeps working; it is weaker, which is why it is only the fallback.
 */
async function refused(visitor: string, now: number): Promise<boolean> {
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (url && secret) {
    const visitorKey = createHash("sha256").update(visitor).digest("hex").slice(0, 32);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), LIMIT_TIMEOUT_MS);
      });
      const answer = await Promise.race([new ConvexHttpClient(url).mutation(api.rateLimits.allowAddressSearch, { visitorKey, secret }), timeout]);
      return !answer.ok;
    } catch (error) {
      console.warn("Address search: the backend did not answer about limits; using this server's own count.", error instanceof Error ? error.message : error);
    } finally {
      clearTimeout(timer);
    }
  }
  return limited(visitor, now);
}

function limited(visitor: string, now: number): boolean {
  const row = hits.get(visitor);
  if (!row || now - row.at > WINDOW_MS) {
    hits.set(visitor, { at: now, count: 1 });
    if (hits.size > 5000) for (const [key, value] of hits) if (now - value.at > WINDOW_MS) hits.delete(key);
    return false;
  }
  row.count += 1;
  return row.count > PER_WINDOW;
}

/** Only Selestial's own pages: the browser says the request is same-origin, or names this host as its origin. */
function sameSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
const refuse = (cause: string, status: number, reason: string | null = null) => answer({ error: { cause, reason } }, status);

const SESSION = /^[A-Za-z0-9-]{8,64}$/;
const PLACE = /^[A-Za-z0-9_-]{4,300}$/;

export async function POST(request: Request) {
  if (!sameSite(request)) return refuse("unknown", 403, "NOT_SAME_SITE");
  const key = process.env.GOOGLE_PLACE_API?.trim();
  if (!key) return refuse("not_configured", 503);
  // Vercel sets x-real-ip itself; a caller can't choose it.
  const visitor = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

  const body = (await request.json().catch(() => null)) as { kind?: unknown; input?: unknown; session?: unknown; placeId?: unknown } | null;
  const session = typeof body?.session === "string" && SESSION.test(body.session) ? body.session : null;
  if (!body || !session) return refuse("unknown", 400, "BAD_REQUEST");
  // Google checks a key restricted to websites against the Referer: name the page's own site, never a path.
  const origin = request.headers.get("origin");
  const way: GoogleWay = { key, server: origin ? { referer: `${origin}/` } : {} };

  try {
    if (body.kind === "suggest") {
      const input = typeof body.input === "string" ? body.input.trim().slice(0, 200) : "";
      if (input.length < 3) return answer({ suggestions: [] });
      if (await refused(visitor, Date.now())) return refuse("quota", 429, "SELESTIAL_RATE_LIMIT");
      return answer({ suggestions: await googleSuggest(way, input, session) });
    }
    if (body.kind === "details") {
      if (typeof body.placeId !== "string" || !PLACE.test(body.placeId)) return refuse("unknown", 400, "BAD_REQUEST");
      if (await refused(visitor, Date.now())) return refuse("quota", 429, "SELESTIAL_RATE_LIMIT");
      return answer({ address: await googleDetails(way, body.placeId, session) });
    }
    return refuse("unknown", 400, "BAD_REQUEST");
  } catch (error) {
    if (error instanceof AddressSearchError) return refuse(error.cause, 502, error.reason);
    return refuse("unknown", 502);
  }
}
