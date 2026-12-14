/**
 * Counting visits from search engines and AI assistants (convex/searchVisibility.ts recordReferral), decided in the
 * proxy for page loads on the hosts crawlers are offered. Only the source's name and the section of the site are
 * sent; the visitor's address is turned into a short one-way hash that only the rate limiter sees (to slow a flood),
 * never stored with the counts.
 *
 * Counted: a real page load (not a prefetch or a client-side navigation), on production, with a Referer from a known
 * search engine or assistant, or a utm_source an assistant adds to its own links. Everything else is not counted,
 * so the numbers are a floor. Nothing here changes what the visitor is served.
 */
import { ConvexHttpClient } from "convex/browser";

import { api } from "../../../convex/_generated/api";
import { landingSection, referralSource, type LandingSection, type ReferralSource } from "../../../convex/lib/searchVisibility/sources";
import { serverBackendUrl } from "../app/server-backend";
import { hostMap, hostName, indexable, HOST_ROLES } from "../hosts";
import { isProductionDeployment } from "./crawlers";

type Env = Record<string, string | undefined>;

export type ReferralVisit = { source: ReferralSource; landing: LandingSection };

/** The request headers this reads, by lower-case name. */
type Headers = { get(name: string): string | null };

/** A page load a person made, as opposed to a prefetch, a client-side navigation or an asset. */
export function isPageLoad(method: string, headers: Headers): boolean {
  if (method !== "GET") return false;
  if (headers.get("rsc") || headers.get("next-router-prefetch") || headers.get("next-router-state-tree")) return false;
  const purpose = `${headers.get("purpose") ?? ""} ${headers.get("sec-purpose") ?? ""}`.toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("prerender")) return false;
  const mode = headers.get("sec-fetch-mode");
  if (mode) return mode === "navigate";
  return (headers.get("accept") ?? "").includes("text/html");
}

/** The visit to count, or null. Pure. */
export function referralVisit(input: { host: string; pathname: string; search: string; method: string; headers: Headers; env: Env }): ReferralVisit | null {
  if (!isProductionDeployment(input.env)) return null;
  const map = hostMap(input.env);
  // Only once the public site is set, and only on the hosts offered to crawlers.
  if (!map.public || !indexable(input.host, map)) return null;
  if (!isPageLoad(input.method, input.headers)) return null;
  const ownHosts = HOST_ROLES.flatMap((role) => (map[role] ? [hostName(map[role]!)] : []));
  if (map.public) ownHosts.push(hostName(map.public).replace(/^www\./, ""));
  const utmSource = new URLSearchParams(input.search).get("utm_source");
  const source = referralSource({ referrer: input.headers.get("referer"), utmSource, ownHosts });
  return source ? { source, landing: landingSection(input.pathname) } : null;
}

async function visitorKey(address: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`search:${address}`));
  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Sends one count. Best effort: no backend or secret means nothing is sent, and a failure is silent. */
export async function recordReferral(visit: ReferralVisit, address: string): Promise<void> {
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return;
  try {
    const client = new ConvexHttpClient(url);
    await Promise.race([client.mutation(api.searchVisibility.recordReferral, { ...visit, visitorKey: await visitorKey(address), secret }), new Promise((resolve) => setTimeout(resolve, 4000))]);
  } catch {
    // Counting is best effort.
  }
}
