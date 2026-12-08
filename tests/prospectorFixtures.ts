/**
 * Prospector's stand-ins for the network (docs/prospector/02-architecture.md §Tests): Hunter's API, Apollo's API and
 * token endpoint, Data Axle's place search, DNS and a few small websites, all on `.example` domains (RFC 2606), which no real business can own. Nothing here is presented as
 * a real business, and no test reaches a real provider or writes to a real person.
 */
import type { Transport } from "../convex/lib/prospector/providers/transport";

export type FixtureSite = { home: string; contact?: string; robots?: string };
export type FixtureCompany = { name: string; street?: string; city?: string; state?: string; postalCode?: string; employees?: number; industry?: string } | "missing";
export type FixturePerson = { first: string; last: string; email: string; position: string; provenance?: "found" | "inferred"; verified?: string };

export type Fixtures = {
  sites: Record<string, FixtureSite>;
  discover: { domain: string; organization: string }[];
  companies: Record<string, FixtureCompany>;
  people: Record<string, FixturePerson[]>;
  verify: Record<string, "valid" | "invalid" | "accept_all" | "unknown" | "webmail" | "disposable" | "pending" | "claimed">;
  /** Every request, as "METHOD host/path", for assertions on what was (and wasn't) called. */
  calls: string[];
  /** Make Hunter answer with this status for every call, to test outages and limits. */
  hunterDown?: number;
  /** Data Axle's place records, as its search returns them. */
  places: Record<string, unknown>[];
  /** What each Apollo call was authenticated with ("key" or "bearer") and each Data Axle search's body. */
  apolloAuth: string[];
  dataAxleBodies: unknown[];
};

export function fixtures(partial: Partial<Fixtures> = {}): Fixtures {
  return { sites: {}, discover: [], companies: {}, people: {}, verify: {}, calls: [], places: [], apolloAuth: [], dataAxleBodies: [], ...partial };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

export function prospectorTransport(fx: Fixtures): Transport {
  return async (input, init) => {
    const url = new URL(input);
    const method = (init.method ?? "GET").toUpperCase();
    fx.calls.push(`${method} ${url.hostname}${url.pathname}`);
    if (url.hostname === "cloudflare-dns.com") {
      const name = url.searchParams.get("name") ?? "";
      const type = url.searchParams.get("type");
      const known = Boolean(fx.sites[name.replace(/^www\./, "")]);
      return json(known && type === "A" ? { Answer: [{ type: 1, data: "93.184.215.14" }] } : {});
    }
    if (url.hostname === "app.apollo.io" && url.pathname === "/api/v1/oauth/token") {
      // Apollo's token endpoint: only the fixture code (or a fixture refresh token) is accepted.
      const body = new URLSearchParams(typeof init.body === "string" ? init.body : "");
      const good = body.get("grant_type") === "authorization_code" ? body.get("code") === "fixture-code" : body.get("refresh_token") === "fixture-refresh";
      if (!good) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "fixture-access", refresh_token: "fixture-refresh", expires_in: 2592000, scope: "mixed_companies_search organizations_enrich mixed_people_api_search people_match", token_type: "Bearer" });
    }
    if (url.hostname === "api.apollo.io") {
      const headers = new Headers(init.headers);
      fx.apolloAuth.push(headers.get("x-api-key") ? "key" : headers.get("authorization")?.startsWith("Bearer ") ? "bearer" : "none");
      const path = url.pathname.replace("/api/v1", "");
      if (path === "/mixed_companies/search") return json({ organizations: fx.discover.map((row, i) => ({ id: `org-${i}`, name: row.organization, primary_domain: row.domain })) });
      if (path === "/organizations/enrich") {
        const domain = url.searchParams.get("domain") ?? "";
        const row = fx.companies[domain];
        if (!row || row === "missing") return json({}, 404);
        return json({ organization: { name: row.name, street_address: row.street, city: row.city, state: row.state, postal_code: row.postalCode, country: "United States", estimated_num_employees: row.employees, industry: row.industry } });
      }
      if (path === "/mixed_people/api_search") {
        const domain = url.searchParams.getAll("q_organization_domains_list[]")[0] ?? "";
        return json({ people: (fx.people[domain] ?? []).map((p, i) => ({ id: `${domain}-${i}`, first_name: p.first, title: p.position })) });
      }
      if (path === "/people/match") {
        const id = url.searchParams.get("id") ?? "";
        const domain = url.searchParams.get("domain") ?? "";
        const p = (fx.people[domain] ?? [])[Number(id.split("-").pop())];
        if (!p) return json({ person: null });
        return json({ person: { first_name: p.first, last_name: p.last, email: p.email, title: p.position, email_status: p.verified ?? "unverified" } });
      }
      return json({ error: "unknown_path" }, 404);
    }
    if (url.hostname === "api.data-axle.com") {
      if (url.pathname !== "/v1/places/search") return json({ error: "unknown_path" }, 404);
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { limit?: number };
      fx.dataAxleBodies.push(body);
      const documents = fx.places.slice(0, body.limit ?? 10);
      return json({ count: documents.length, documents });
    }
    if (url.hostname === "api.hunter.io") {
      if (fx.hunterDown) return json({ errors: [{ id: "fixture", details: "fixture outage" }] }, fx.hunterDown);
      const path = url.pathname.replace("/v2", "");
      if (path === "/discover") return json({ data: fx.discover.map((row) => ({ domain: row.domain, organization: row.organization, emails_count: { total: 3 } })) });
      if (path === "/companies/find") {
        const domain = url.searchParams.get("domain") ?? "";
        const row = fx.companies[domain];
        if (!row || row === "missing") return json({ errors: [{ id: "not_found" }] }, 404);
        return json({ data: { name: row.name, domain, geo: { streetAddress: row.street, city: row.city, stateCode: row.state, postalCode: row.postalCode, countryCode: "US" }, metrics: { employeesCount: row.employees }, category: { industry: row.industry } } }, 200, { "X-Credits-Used": "0.2" });
      }
      if (path === "/domain-search") {
        const domain = url.searchParams.get("domain") ?? "";
        const people = fx.people[domain] ?? [];
        return json({ data: { domain, emails: people.map((p) => ({ value: p.email, first_name: p.first, last_name: p.last, position: p.position, confidence: 92, provenance: p.provenance ?? "found", type: "personal", ...(p.verified ? { verification: { status: p.verified, date: new Date().toISOString().slice(0, 10) } } : {}) })) } }, 200, { "X-Credits-Used": people.length ? "1" : "0" });
      }
      if (path === "/email-verifier") {
        const email = url.searchParams.get("email") ?? "";
        const status = fx.verify[email] ?? "unknown";
        if (status === "claimed") return json({ errors: [{ id: "claimed_email" }] }, 451);
        if (status === "pending") return json({ data: {} }, 202);
        return json({ data: { email, status, score: status === "valid" ? 95 : 40 } }, 200, { "X-Credits-Used": status === "unknown" ? "0" : "0.5" });
      }
      if (path === "/email-finder") {
        // One named person at a domain: charged only when an address comes back.
        const domain = url.searchParams.get("domain") ?? "";
        const first = (url.searchParams.get("first_name") ?? "").toLowerCase();
        const last = (url.searchParams.get("last_name") ?? "").toLowerCase();
        const p = (fx.people[domain] ?? []).find((row) => row.first.toLowerCase() === first && row.last.toLowerCase() === last);
        if (p && fx.verify[p.email] === "claimed") return json({ errors: [{ id: "claimed_email" }] }, 451);
        if (!p) return json({ data: { email: null, first_name: first, last_name: last, domain } }, 200, { "X-Credits-Used": "0" });
        return json({ data: { email: p.email, first_name: p.first, last_name: p.last, position: p.position, score: 91, domain, provenance: p.provenance ?? "found", sources: [], ...(p.verified ? { verification: { status: p.verified, date: new Date().toISOString().slice(0, 10) } } : {}) } }, 200, { "X-Credits-Used": "1" });
      }
      if (path === "/people/find") {
        // Who an address belongs to, from any fixture person with it.
        const email = url.searchParams.get("email") ?? "";
        if (fx.verify[email] === "claimed") return json({ errors: [{ id: "claimed_email" }] }, 451);
        const entry = Object.entries(fx.people).flatMap(([domain, rows]) => rows.map((p) => ({ domain, p }))).find((row) => row.p.email === email);
        if (!entry) return json({ errors: [{ id: "not_found" }] }, 404, { "X-Credits-Used": "0" });
        return json({ data: { email, name: { givenName: entry.p.first, familyName: entry.p.last }, employment: { domain: entry.domain, name: null, title: entry.p.position, role: null, seniority: null } } }, 200, { "X-Credits-Used": "0.2" });
      }
      return json({ errors: [{ id: "unknown_path" }] }, 404);
    }
    const site = fx.sites[url.hostname.replace(/^www\./, "")];
    if (site) {
      if (url.pathname === "/robots.txt") return site.robots ? new Response(site.robots, { status: 200, headers: { "content-type": "text/plain" } }) : new Response("", { status: 404 });
      if (url.pathname === "/" || url.pathname === "") return html(site.home);
      if (/contact/.test(url.pathname) && site.contact) return html(site.contact);
      return new Response("", { status: 404 });
    }
    return new Response("not a fixture", { status: 599 });
  };
}

/** A small business's home page: a title, a description and, if given, a published address. */
export function page(title: string, description: string, extra = ""): string {
  return `<!doctype html><html><head><title>${title}</title><meta name="description" content="${description}"></head><body><h1>${title}</h1>${extra}<a href="/contact">Contact us</a></body></html>`;
}
