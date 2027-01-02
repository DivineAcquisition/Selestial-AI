/**
 * Hunter (https://hunter.io/api-documentation/v2), read December 7, 2026. Selestial's own account, used inside each
 * company's Prospector allowance (decision 2). Server side only: the key is HUNTER_API_KEY, never NEXT_PUBLIC, and
 * is sent in the X-API-KEY header so it never appears in a URL or a log line.
 *
 *  - Discover (POST /v2/discover): free. Companies by headquarters location and a plain-language query.
 *  - Company Enrichment (GET /v2/companies/find): 0.2 credit. The address, size and industry the fit checks need.
 *  - Domain Search (GET /v2/domain-search): 1 credit when it returns at least one result. People by department
 *    and seniority, each address marked found or inferred.
 *  - Email Finder (GET /v2/email-finder): 1 credit, charged only when an address is found. One named person at a
 *    domain, with how the address is known (found published, or inferred from the pattern) and its sources.
 *  - Email Verifier (GET /v2/email-verifier): 0.5 credit. valid, invalid, accept_all, webmail, disposable, unknown.
 *    A 202 means still checking: asked again, it counts once.
 *  - Person Enrichment (GET /v2/people/find): 0.2 credit. Who an address belongs to: name, title, role, seniority.
 *  - Combined Enrichment (GET /v2/combined/find): the person and their company from one address, in one call.
 *  - Account (GET /v2/account): free. The plan, the credits left and when they reset; the staff key check uses it.
 *  - Errors: 401 key refused, 403 rate limit or no Discover access, 429 usage limit reached, 451 the person asked
 *    Hunter to remove their address (treated as a do-not-contact request).
 *
 * Hunter's help center allows using it inside a product that is not itself a standalone email finder; Selestial
 * asked for that in writing. Until HUNTER_PLATFORM_USE is "approved" the state is "Awaiting access" and nothing is
 * called. Costs are recorded in micros only when HUNTER_CREDIT_COST_MICROS says what a Hunter credit costs.
 */
import { providerFetch } from "./transport";
import { presenterEnvironment, simulatesHunter } from "../../presenter/identity";
import type { CombinedAnswer, CompanyDetails, DiscoverAnswer, DiscoverInput, EnrichAnswer, Failure, FinderAnswer, FoundPerson, PeopleAnswer, PersonAnswer, PersonDetails, VerifyAnswer } from "./types";
import type { ProviderState } from "../spec";

const BASE = "https://api.hunter.io/v2";

export type HunterStatus = { state: ProviderState; words: string };

/** Whether Selestial's Hunter account may be used at all, before any call. */
export function hunterStatus(): HunterStatus {
  // The presenter demo calls no provider: its answers are simulated from fictional businesses (lib/presenter/prospectorDemo.ts).
  if (presenterEnvironment().state === "demo") return { state: "available", words: "Simulated on the presenter demo: fictional businesses on .example domains. Hunter is never called." };
  if (simulatesHunter()) return { state: "available", words: "Simulated on the sandbox: invented people on .example domains, and nobody at a real business. Hunter is never called." };
  if (!process.env.HUNTER_API_KEY?.trim()) return { state: "not_configured", words: "Selestial's Hunter account isn't set up yet." };
  if (process.env.HUNTER_PLATFORM_USE?.trim() !== "approved") return { state: "awaiting_access", words: "Waiting for Hunter's written confirmation that Selestial may use it inside its product. Uploaded lists work meanwhile." };
  return { state: "available", words: "Business discovery, contact finding and email verification through Selestial's Hunter account, inside your Prospector limit." };
}

function key(): string | null {
  if (hunterStatus().state !== "available") return null;
  return simulatesHunter() ? "simulated" : process.env.HUNTER_API_KEY!.trim();
}

/** What a Hunter credit costs Selestial, in millionths of a dollar, when configured. */
function micros(credits: number): number | undefined {
  const per = Number(process.env.HUNTER_CREDIT_COST_MICROS);
  return Number.isFinite(per) && per > 0 ? Math.round(per * credits) : undefined;
}

function usedCredits(response: Response, fallback: number): number {
  const header = Number(response.headers.get("X-Credits-Used"));
  return Number.isFinite(header) && header >= 0 ? header : fallback;
}

function failureFor(status: number, errorId: string | null): Failure {
  if (status === 401) return { kind: "failure", state: "missing_permission", words: "Hunter refused Selestial's key. Selestial has been told; uploaded lists still work.", retry: false };
  if (status === 403 && errorId === "no_discover_access") return { kind: "failure", state: "missing_permission", words: "Selestial's Hunter plan doesn't include business discovery. Uploaded lists still work.", retry: false };
  if (status === 403) return { kind: "failure", state: "temporarily_unavailable", words: "Hunter asked us to slow down. Prospector tries again shortly.", retry: true };
  if (status === 429) return { kind: "failure", state: "quota_exhausted", words: "Selestial's Hunter allowance for this period is used up. Prospector waits until it resets; uploaded lists still work.", retry: true };
  if (status >= 500 || status === 0) return { kind: "failure", state: "temporarily_unavailable", words: "Hunter isn't answering right now. Prospector tries again later without charging twice.", retry: true };
  return { kind: "failure", state: "temporarily_unavailable", words: "Hunter couldn't answer this request.", retry: false };
}

async function call(path: string, init: { method: "GET" | "POST"; query?: Record<string, string>; body?: unknown }): Promise<{ ok: true; response: Response; json: Record<string, unknown> } | { ok: false; failure: Failure; status: number }> {
  const apiKey = key();
  if (!apiKey) {
    const status = hunterStatus();
    return { ok: false, status: 0, failure: { kind: "failure", state: status.state === "available" ? "not_configured" : (status.state as Failure["state"]), words: status.words, retry: false } };
  }
  const url = new URL(`${BASE}${path}`);
  for (const [k, value] of Object.entries(init.query ?? {})) url.searchParams.set(k, value);
  let response: Response;
  try {
    response = await providerFetch(url.toString(), { method: init.method, headers: { "X-API-KEY": apiKey, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) });
  } catch {
    return { ok: false, status: 0, failure: failureFor(0, null) };
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await response.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }
  if (!response.ok && response.status !== 202) {
    const errors = Array.isArray(json.errors) ? (json.errors as { id?: string }[]) : [];
    return { ok: false, status: response.status, failure: failureFor(response.status, errors[0]?.id ?? null) };
  }
  return { ok: true, response, json };
}

const text = (value: unknown, max = 200): string | undefined => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export async function hunterDiscover(input: DiscoverInput): Promise<DiscoverAnswer> {
  const include = input.places.slice(0, 10).map((place) => ({ country: "US", state: place.state, ...(place.city ? { city: place.city } : {}) }));
  const answer = await call("/discover", { method: "POST", body: { query: input.keywords.slice(0, 3).join(", "), headquarters_location: { include }, limit: Math.max(1, Math.min(100, input.limit)) } });
  if (!answer.ok) return answer.failure;
  const data = Array.isArray(answer.json.data) ? (answer.json.data as Record<string, unknown>[]) : [];
  const companies = data
    .map((row) => ({ name: text(row.organization, 160) ?? text(row.domain, 160) ?? "", domain: (text(row.domain, 120) ?? "").toLowerCase() }))
    .filter((row) => row.name && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(row.domain));
  return { kind: "ok", companies };
}

export async function hunterEnrichCompany(domain: string): Promise<EnrichAnswer> {
  const answer = await call("/companies/find", { method: "GET", query: { domain } });
  if (!answer.ok) return answer.status === 404 ? { kind: "not_found", providerUnits: 0 } : answer.failure;
  const credits = usedCredits(answer.response, 0.2);
  return { kind: "ok", company: companyFrom((answer.json.data ?? {}) as Record<string, unknown>, domain), providerUnits: credits, costMicros: micros(credits) };
}

/** Hunter's company record (Company and Combined Enrichment share it). */
function companyFrom(data: Record<string, unknown>, domain: string): CompanyDetails {
  const geo = (data.geo ?? {}) as Record<string, unknown>;
  const metrics = (data.metrics ?? {}) as Record<string, unknown>;
  const category = (data.category ?? {}) as Record<string, unknown>;
  return {
    name: text(data.name, 160) ?? domain,
    domain: (text(data.domain, 120) ?? domain).toLowerCase(),
    address: {
      line1: text(geo.streetAddress, 160),
      city: text(geo.city, 80),
      state: text(geo.stateCode, 10) ?? text(geo.state, 40),
      postalCode: text(geo.postalCode, 10),
      country: text(geo.countryCode, 4) ?? text(geo.country, 40),
      lat: num(geo.lat),
      lng: num(geo.lng),
    },
    employees: num(metrics.employeesCount),
    industry: text(category.industry, 80) ?? text(category.subIndustry, 80),
    phone: text(data.phone, 40),
    description: text(data.description, 400),
  };
}

/** People at a domain in the departments that buy cleaning, most senior first. */
export async function hunterDomainSearch(domain: string): Promise<PeopleAnswer> {
  const answer = await call("/domain-search", { method: "GET", query: { domain, type: "personal", department: "management,operations,executive,administrative,procurement", limit: "10" } });
  if (!answer.ok) return answer.failure;
  const data = (answer.json.data ?? {}) as Record<string, unknown>;
  const emails = Array.isArray(data.emails) ? (data.emails as Record<string, unknown>[]) : [];
  const credits = usedCredits(answer.response, emails.length ? 1 : 0);
  const people: FoundPerson[] = emails
    .map((row) => {
      const verification = (row.verification ?? {}) as Record<string, unknown>;
      return {
        firstName: text(row.first_name, 60),
        lastName: text(row.last_name, 60),
        email: (text(row.value, 200) ?? "").toLowerCase(),
        position: text(row.position, 120),
        seniority: text(row.seniority, 40),
        department: text(row.department, 40),
        confidence: num(row.confidence),
        provenance: row.provenance === "found" ? ("found" as const) : ("inferred" as const),
        ...(text(verification.status, 20) ? { verification: { status: text(verification.status, 20)!, ...(text(verification.date, 30) ? { date: text(verification.date, 30)! } : {}) } } : {}),
      };
    })
    .filter((row) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email));
  if (!people.length) return { kind: "none", providerUnits: credits, costMicros: micros(credits) };
  return { kind: "ok", people, providerUnits: credits, costMicros: micros(credits) };
}

export async function hunterVerify(email: string): Promise<VerifyAnswer> {
  const answer = await call("/email-verifier", { method: "GET", query: { email } });
  if (!answer.ok) return answer.status === 451 ? { kind: "claimed" } : answer.failure;
  if (answer.response.status === 202) return { kind: "pending" };
  const data = (answer.json.data ?? {}) as Record<string, unknown>;
  const status = text(data.status, 20);
  const known = ["valid", "invalid", "accept_all", "webmail", "disposable", "unknown"] as const;
  const mapped = known.find((k) => k === status) ?? "unknown";
  const credits = usedCredits(answer.response, mapped === "unknown" ? 0 : 0.5);
  return { kind: "ok", status: mapped, score: num(data.score), providerUnits: credits, costMicros: micros(credits) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One named person's address at a domain. Charged only when one is found. An address Hunter saw published is
 * "found"; one built from the domain's pattern is "inferred", and like any address it is verified before use.
 */
export async function hunterEmailFinder(domain: string, firstName: string, lastName: string): Promise<FinderAnswer> {
  const answer = await call("/email-finder", { method: "GET", query: { domain, first_name: firstName, last_name: lastName } });
  if (!answer.ok) return answer.status === 451 ? { kind: "claimed" } : answer.failure;
  const data = (answer.json.data ?? {}) as Record<string, unknown>;
  const email = (text(data.email, 200) ?? "").toLowerCase();
  if (!EMAIL.test(email)) {
    const credits = usedCredits(answer.response, 0);
    return { kind: "none", providerUnits: credits, costMicros: micros(credits) };
  }
  const credits = usedCredits(answer.response, 1);
  const verification = (data.verification ?? {}) as Record<string, unknown>;
  const sources = Array.isArray(data.sources) ? data.sources : [];
  const person: FoundPerson = {
    firstName: text(data.first_name, 60) ?? firstName,
    lastName: text(data.last_name, 60) ?? lastName,
    email,
    position: text(data.position, 120),
    confidence: num(data.score),
    // Older answers carry no provenance: an address with a source was seen published.
    provenance: data.provenance === "found" || (data.provenance === undefined && sources.length > 0) ? "found" : "inferred",
    ...(text(verification.status, 20) ? { verification: { status: text(verification.status, 20)!, ...(text(verification.date, 30) ? { date: text(verification.date, 30)! } : {}) } } : {}),
  };
  return { kind: "ok", person, providerUnits: credits, costMicros: micros(credits) };
}

function personFrom(data: Record<string, unknown>): PersonDetails {
  const name = (data.name ?? {}) as Record<string, unknown>;
  const employment = (data.employment ?? {}) as Record<string, unknown>;
  return {
    firstName: text(name.givenName, 60),
    lastName: text(name.familyName, 60),
    title: text(employment.title, 120),
    role: text(employment.role, 40),
    seniority: text(employment.seniority, 40),
    domain: text(employment.domain, 120)?.toLowerCase(),
    company: text(employment.name, 160),
  };
}

/** Who an address belongs to and what they do: the title that tells Prospector whether they buy cleaning. */
export async function hunterPersonEnrich(email: string): Promise<PersonAnswer> {
  const answer = await call("/people/find", { method: "GET", query: { email } });
  if (!answer.ok) return answer.status === 451 ? { kind: "claimed" } : answer.status === 404 ? { kind: "not_found", providerUnits: 0 } : answer.failure;
  const credits = usedCredits(answer.response, 0.2);
  return { kind: "ok", person: personFrom((answer.json.data ?? {}) as Record<string, unknown>), providerUnits: credits, costMicros: micros(credits) };
}

/** The person and their company from one address, in one call. */
export async function hunterCombinedEnrich(email: string): Promise<CombinedAnswer> {
  const answer = await call("/combined/find", { method: "GET", query: { email } });
  if (!answer.ok) return answer.status === 451 ? { kind: "claimed" } : answer.status === 404 ? { kind: "not_found", providerUnits: 0 } : answer.failure;
  const data = (answer.json.data ?? {}) as Record<string, unknown>;
  const personRow = data.person && typeof data.person === "object" ? (data.person as Record<string, unknown>) : null;
  const companyRow = data.company && typeof data.company === "object" ? (data.company as Record<string, unknown>) : null;
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  const credits = usedCredits(answer.response, 0.2);
  return { kind: "ok", person: personRow ? personFrom(personRow) : null, company: companyRow ? companyFrom(companyRow, domain) : null, providerUnits: credits, costMicros: micros(credits) };
}

export type HunterAccount = { kind: "ok"; plan: string; resetDate: string | null; credits: { used: number; available: number; remaining: number } | null } | Failure;

/**
 * Selestial's Hunter plan and what is left of it. Free. Unlike the calls above it runs whenever a key is set, even
 * before Hunter's platform-use confirmation, because it reads Selestial's own account and touches nobody's data.
 */
export async function hunterAccount(apiKey = process.env.HUNTER_API_KEY?.trim()): Promise<HunterAccount> {
  if (!apiKey) return { kind: "failure", state: "not_configured", words: "Selestial's Hunter account isn't set up yet.", retry: false };
  let response: Response;
  try {
    response = await providerFetch(`${BASE}/account`, { method: "GET", headers: { "X-API-KEY": apiKey, Accept: "application/json" } });
  } catch {
    return failureFor(0, null);
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await response.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }
  if (!response.ok) return failureFor(response.status, null);
  const data = (json.data ?? {}) as Record<string, unknown>;
  const requests = (data.requests ?? {}) as Record<string, unknown>;
  // A single credit pool when the plan has one; otherwise searches, which every paid lookup but verification uses.
  const pool = (requests.credits ?? requests.searches ?? null) as Record<string, unknown> | null;
  // Hunter gives what's left; an older answer gives only what's used of what's available.
  const used = pool ? num(pool.used) : undefined;
  const available = pool ? num(pool.available) : undefined;
  const remaining = pool ? (num(pool.remaining) ?? (used !== undefined && available !== undefined ? Math.max(0, available - used) : undefined)) : undefined;
  const credits = remaining !== undefined ? { used: used ?? 0, available: available ?? 0, remaining } : null;
  const reset = data.reset_date;
  return { kind: "ok", plan: text(data.plan_name, 60) ?? "Unknown plan", resetDate: typeof reset === "string" ? reset.slice(0, 10) : null, credits };
}
