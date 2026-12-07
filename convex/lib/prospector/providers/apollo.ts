/**
 * Apollo (https://docs.apollo.io), read December 7, 2026. Two ways in (decision 10):
 *
 *  - Selestial's own account (APOLLO_API_KEY, sent in the x-api-key header), platform-funded inside each company's
 *    Prospector limit like Hunter. Apollo's API terms forbid serving other businesses from an ordinary account, so
 *    until APOLLO_PLATFORM_USE is "approved" (Apollo's API Reseller agreement signed) the state is "Awaiting access"
 *    and nothing is called. Costs are recorded in micros when APOLLO_CREDIT_COST_MICROS says what an Apollo credit
 *    costs Selestial.
 *  - The company's own account, connected with OAuth (decision 2): its searches use the company's Apollo credits, so
 *    Selestial charges no Selestial Credits for them and records Apollo's usage on each receipt. Until
 *    APOLLO_CLIENT_ID and APOLLO_CLIENT_SECRET are set the state is "Not configured"; until APOLLO_PARTNER_USE is
 *    "approved" it is "Awaiting access" and nothing can be connected. A connected account is used before Selestial's.
 *
 *  - OAuth: authorize at https://app.apollo.io/#/oauth/authorize, token at POST https://app.apollo.io/api/v1/oauth/token.
 *    Access tokens last 30 days; a refresh revokes the old pair.
 *  - Organization Search (POST /mixed_companies/search): 1 Apollo credit per page.
 *  - Organization Enrichment (GET /organizations/enrich): 1 Apollo credit; the address and size the fit checks need.
 *  - People API Search (POST /mixed_people/api_search): free, never returns email addresses.
 *  - People Enrichment (POST /people/match): the email and its status; nothing found costs nothing.
 *  - Errors: 401 token invalid or revoked, 403 plan or scope missing, 429 rate limit.
 */
import { providerFetch } from "./transport";
import type { CompanyDetails, DiscoverAnswer, DiscoverInput, EnrichAnswer, Failure, FoundPerson, PeopleAnswer } from "./types";
import type { ProviderState } from "../spec";
import { STATE_NAMES } from "../schedule";

const API = "https://api.apollo.io/api/v1";
export const APOLLO_AUTHORIZE_URL = "https://app.apollo.io/#/oauth/authorize";
export const APOLLO_TOKEN_URL = "https://app.apollo.io/api/v1/oauth/token";
export const APOLLO_SCOPES = ["mixed_companies_search", "organizations_enrich", "mixed_people_api_search", "people_match"] as const;

/** Whether Selestial's own Apollo account may be used for companies, before any call. */
export function apolloSelestialStatus(): { state: ProviderState; words: string } {
  if (!process.env.APOLLO_API_KEY?.trim()) return { state: "not_configured", words: "Selestial's Apollo account isn't set up on this deployment." };
  if (process.env.APOLLO_PLATFORM_USE?.trim() !== "approved") return { state: "awaiting_access", words: "Waiting for Apollo's agreement that Selestial may use it inside its product. Uploaded lists work meanwhile." };
  return { state: "available", words: "Business discovery and contact finding through Selestial's Apollo account, inside your Prospector limit." };
}

/** How a call is made: with a company's OAuth token, or with Selestial's own key. */
export type ApolloAuth = { kind: "oauth"; token: string } | { kind: "key"; key: string };

/** Selestial's key, only once its use is approved. */
export function apolloSelestialAuth(): ApolloAuth | null {
  return apolloSelestialStatus().state === "available" ? { kind: "key", key: process.env.APOLLO_API_KEY!.trim() } : null;
}

/** What an Apollo credit costs Selestial, in millionths of a dollar. Only Selestial's own account costs Selestial anything. */
function micros(auth: ApolloAuth, credits: number): number | undefined {
  if (auth.kind !== "key") return undefined;
  const per = Number(process.env.APOLLO_CREDIT_COST_MICROS);
  return Number.isFinite(per) && per > 0 ? Math.round(per * credits) : undefined;
}

/** Whether companies may connect their own Apollo account (the OAuth app). */
export function apolloPlatformStatus(): { state: ProviderState; words: string } {
  if (!process.env.APOLLO_CLIENT_ID?.trim() || !process.env.APOLLO_CLIENT_SECRET?.trim()) return { state: "not_configured", words: "Connecting your own Apollo account isn't set up on Selestial yet." };
  if (process.env.APOLLO_PARTNER_USE?.trim() !== "approved") return { state: "awaiting_access", words: "Waiting for Apollo to approve Selestial's connection. Uploaded lists and Selestial's own sources work meanwhile." };
  return { state: "available", words: "Connect your own Apollo account. Its searches use your Apollo credits, not Selestial Credits." };
}

/** Where Apollo sends the Owner back: Selestial's own HTTP route, on the deployment's site address. */
export function apolloRedirect(): string | null {
  const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
  return site ? `${site}/oauth/apollo/callback` : null;
}

/** Apollo's consent screen for this company's one-time state. Only the scopes Prospector's adapters use. */
export function apolloAuthorizeUrl(redirect: string, state: string): string {
  const params = new URLSearchParams({ client_id: process.env.APOLLO_CLIENT_ID?.trim() ?? "", redirect_uri: redirect, response_type: "code", scope: APOLLO_SCOPES.join(" "), state });
  return `${APOLLO_AUTHORIZE_URL}?${params.toString()}`;
}

export type Tokens = { accessToken: string; refreshToken?: string; expiresAt?: number; scopes: string[] };

/** Exchanges an authorization code, or refreshes, for tokens. Never logged; sealed before it is stored. */
export async function apolloToken(input: { grant: "authorization_code"; code: string; redirectUri: string } | { grant: "refresh_token"; refreshToken: string }): Promise<{ ok: true; tokens: Tokens } | { ok: false; failure: Failure }> {
  const body = new URLSearchParams({ grant_type: input.grant, client_id: process.env.APOLLO_CLIENT_ID ?? "", client_secret: process.env.APOLLO_CLIENT_SECRET ?? "" });
  if (input.grant === "authorization_code") {
    body.set("code", input.code);
    body.set("redirect_uri", input.redirectUri);
  } else body.set("refresh_token", input.refreshToken);
  let response: Response;
  try {
    response = await providerFetch(APOLLO_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: body.toString() });
  } catch {
    return { ok: false, failure: { kind: "failure", state: "temporarily_unavailable", words: "Apollo isn't answering right now. Try connecting again shortly.", retry: true } };
  }
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof json.access_token !== "string") {
    return { ok: false, failure: { kind: "failure", state: "missing_permission", words: response.status === 401 || response.status === 400 ? "Apollo didn't accept the connection. Connect it again from Prospector's data sources." : "Apollo couldn't complete the connection. Try again shortly.", retry: response.status >= 500 } };
  }
  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : undefined;
  return {
    ok: true,
    tokens: {
      accessToken: json.access_token,
      ...(typeof json.refresh_token === "string" ? { refreshToken: json.refresh_token } : {}),
      ...(expiresIn ? { expiresAt: Date.now() + expiresIn * 1000 } : {}),
      scopes: typeof json.scope === "string" ? json.scope.split(/\s+/).filter(Boolean) : [],
    },
  };
}

function failureFor(status: number, code: string | null, auth: ApolloAuth): Failure {
  const own = auth.kind === "oauth";
  if (status === 401) return { kind: "failure", state: "missing_permission", words: own ? "Apollo no longer accepts Prospector's connection. Reconnect Apollo from Prospector's data sources." : "Apollo refused Selestial's key. Selestial has been told; uploaded lists still work.", retry: false };
  if (status === 403) return { kind: "failure", state: "missing_permission", words: code === "AUTH.AUTHORIZATION.ENDPOINT_SCOPE_NOT_GRANTED" ? "Apollo's connection is missing a permission Prospector needs. Reconnect Apollo and allow everything it asks for." : own ? "Your Apollo plan doesn't include this. Prospector uses your other sources." : "Selestial's Apollo plan doesn't include this. Prospector uses your other sources.", retry: false };
  if (status === 429) return { kind: "failure", state: "quota_exhausted", words: own ? "Your Apollo account reached its limit for now. Prospector waits and uses your other sources meanwhile." : "Selestial's Apollo allowance is used up for now. Prospector waits and uses your other sources meanwhile.", retry: true };
  if (status >= 500 || status === 0) return { kind: "failure", state: "temporarily_unavailable", words: "Apollo isn't answering right now. Prospector tries again later.", retry: true };
  return { kind: "failure", state: "temporarily_unavailable", words: "Apollo couldn't answer this request.", retry: false };
}

async function call(auth: ApolloAuth, path: string, init: { method: "GET" | "POST"; query?: Record<string, string | string[]> }): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; failure: Failure; status: number }> {
  const url = new URL(`${API}${path}`);
  for (const [k, value] of Object.entries(init.query ?? {})) {
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(`${k}[]`, item);
    else url.searchParams.set(k, value);
  }
  let response: Response;
  try {
    response = await providerFetch(url.toString(), { method: init.method, headers: { ...(auth.kind === "oauth" ? { Authorization: `Bearer ${auth.token}` } : { "x-api-key": auth.key }), Accept: "application/json", "Content-Type": "application/json", "Cache-Control": "no-cache" } });
  } catch {
    return { ok: false, status: 0, failure: failureFor(0, null, auth) };
  }
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const details = (json.error_details ?? {}) as Record<string, unknown>;
    return { ok: false, status: response.status, failure: failureFor(response.status, typeof details.code === "string" ? details.code : null, auth) };
  }
  return { ok: true, json };
}

const text = (value: unknown, max = 200): string | undefined => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const domainOf = (value: string | undefined) => value?.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];


/** Organization Search: one Apollo credit for the page, whatever it holds. */
export async function apolloDiscover(auth: ApolloAuth, input: DiscoverInput): Promise<DiscoverAnswer> {
  const locations = input.places.slice(0, 10).map((place) => [place.city, STATE_NAMES[place.state.toUpperCase()] ?? place.state].filter(Boolean).join(", "));
  const answer = await call(auth, "/mixed_companies/search", { method: "POST", query: { organization_locations: locations, q_organization_keyword_tags: input.keywords.slice(0, 5).map(String), page: "1", per_page: String(Math.max(1, Math.min(100, input.limit))) } });
  if (!answer.ok) return answer.failure;
  const rows = Array.isArray(answer.json.organizations) ? (answer.json.organizations as Record<string, unknown>[]) : [];
  const companies = rows
    .map((row) => ({ name: text(row.name, 160) ?? "", domain: domainOf(text(row.primary_domain, 120) ?? text(row.website_url, 200)) ?? "", ref: text(row.id, 60) }))
    .filter((row) => row.name && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(row.domain));
  return { kind: "ok", companies, providerUnits: 1, costMicros: micros(auth, 1) };
}

export async function apolloEnrichCompany(auth: ApolloAuth, domain: string): Promise<EnrichAnswer> {
  const answer = await call(auth, "/organizations/enrich", { method: "GET", query: { domain } });
  if (!answer.ok) return answer.status === 404 ? { kind: "not_found", providerUnits: 0 } : answer.failure;
  const org = (answer.json.organization ?? null) as Record<string, unknown> | null;
  if (!org) return { kind: "not_found", providerUnits: 0 };
  const company: CompanyDetails = {
    name: text(org.name, 160) ?? domain,
    domain,
    address: { line1: text(org.street_address, 160), city: text(org.city, 80), state: text(org.state, 40), postalCode: text(org.postal_code, 10), country: text(org.country, 40) === "United States" ? "US" : text(org.country, 40) },
    employees: num(org.estimated_num_employees),
    industry: text(org.industry, 80),
    phone: text(org.phone, 40),
  };
  return { kind: "ok", company, providerUnits: 1, costMicros: micros(auth, 1) };
}

/** People at a domain with buying titles, then the best one's email through enrichment. */
export async function apolloPeople(auth: ApolloAuth, domain: string, titles: readonly string[]): Promise<PeopleAnswer> {
  const search = await call(auth, "/mixed_people/api_search", { method: "POST", query: { q_organization_domains_list: [domain], person_titles: titles.slice(0, 20).map(String), include_similar_titles: "true", per_page: "10", page: "1" } });
  if (!search.ok) return search.failure;
  const people = Array.isArray(search.json.people) ? (search.json.people as Record<string, unknown>[]) : [];
  const first = people[0];
  if (!first) return { kind: "none", providerUnits: 0 };
  const match = await call(auth, "/people/match", { method: "POST", query: { id: text(first.id, 60) ?? "", domain, reveal_personal_emails: "false", reveal_phone_number: "false" } });
  if (!match.ok) return match.failure;
  const person = (match.json.person ?? null) as Record<string, unknown> | null;
  const email = text(person?.email, 200)?.toLowerCase();
  if (!person || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { kind: "none", providerUnits: 0 };
  const found: FoundPerson = {
    firstName: text(person.first_name, 60),
    lastName: text(person.last_name, 60),
    email,
    position: text(person.title, 120),
    provenance: "found",
    ...(text(person.email_status, 20) ? { verification: { status: text(person.email_status, 20)! } } : {}),
  };
  return { kind: "ok", people: [found], providerUnits: 1, costMicros: micros(auth, 1) };
}
