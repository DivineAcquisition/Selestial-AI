/**
 * Prospector on the presenter demo (docs/presenter/02-scenarios.md, Prospector). The demo reaches no provider: the
 * fetch firewall refuses every outside request. So that Prospector can be shown doing its real work (find, research,
 * verify, prepare the first email for review), its one network door (lib/prospector/providers/transport.ts) answers
 * from this file on the demo backend, and only there.
 *
 * Everything here is fictional and on `.example` domains (RFC 2606), which no real business can own: three clinics
 * in Juniper's own service area, each with one buyer of cleaning. One address cannot be checked, so the demo also shows a
 * contact Prospector will not write to. Answers have the shape Hunter's API gives, so the product's own
 * adapter reads them; nothing is presented as a real business or a real Hunter result.
 */

type Person = { first: string; last: string; email: string; position: string; status: "valid" | "unknown" };
type Business = { domain: string; name: string; street: string; postalCode: string; employees: number; industry: string; blurb: string; people: Person[] };

export const DEMO_BUSINESSES: readonly Business[] = [
  {
    domain: "mueller-family-medicine.example",
    name: "Mueller Family Medicine",
    street: "1801 Aldrich St, Suite 300",
    postalCode: "78751",
    employees: 28,
    industry: "Medical practice",
    blurb: "A family practice that opened its second floor this spring, with evening appointments.",
    people: [{ first: "Dana", last: "Whitfield", email: "dana.whitfield@mueller-family-medicine.example", position: "Practice Manager", status: "valid" }],
  },
  {
    domain: "seaholm-dental.example",
    name: "Seaholm Dental Group",
    street: "222 West Ave, Suite 110",
    postalCode: "78701",
    employees: 16,
    industry: "Dental practice",
    blurb: "General and cosmetic dentistry downtown, six operatories.",
    people: [{ first: "Marcus", last: "Bell", email: "marcus.bell@seaholm-dental.example", position: "Office Manager", status: "valid" }],
  },
  {
    domain: "barton-springs-pt.example",
    name: "Barton Springs Physical Therapy",
    street: "1600 Barton Springs Rd",
    postalCode: "78704",
    employees: 12,
    industry: "Physical therapy clinic",
    blurb: "Sports and post-surgery rehabilitation.",
    people: [{ first: "Priya", last: "Nair", email: "priya.nair@barton-springs-pt.example", position: "Office Manager", status: "unknown" }],
  },
];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function byDomain(domain: string): Business | undefined {
  return DEMO_BUSINESSES.find((row) => row.domain === domain.replace(/^www\./, ""));
}

function homePage(b: Business): string {
  return `<!doctype html><html><head><title>${b.name}</title><meta name="description" content="${b.blurb}"></head><body><h1>${b.name}</h1><p>${b.blurb}</p><p>${b.street}, Austin, TX ${b.postalCode}</p></body></html>`;
}

/** The demo's answer to one request from Prospector's adapters. Anything it does not know is refused, never fetched. */
export async function demoProspectorTransport(input: string, init: RequestInit): Promise<Response> {
  const url = new URL(input);
  if (url.hostname === "cloudflare-dns.com") {
    const name = url.searchParams.get("name") ?? "";
    return json(byDomain(name) && url.searchParams.get("type") === "A" ? { Answer: [{ type: 1, data: "192.0.2.10" }] } : {});
  }
  if (url.hostname === "api.hunter.io") {
    const path = url.pathname.replace("/v2", "");
    if (path === "/discover") return json({ data: DEMO_BUSINESSES.map((b) => ({ domain: b.domain, organization: b.name, emails_count: { total: b.people.length } })) });
    if (path === "/companies/find") {
      const b = byDomain(url.searchParams.get("domain") ?? "");
      if (!b) return json({ errors: [{ id: "not_found" }] }, 404);
      return json({ data: { name: b.name, domain: b.domain, geo: { streetAddress: b.street, city: "Austin", stateCode: "TX", postalCode: b.postalCode, countryCode: "US" }, metrics: { employeesCount: b.employees }, category: { industry: b.industry } } });
    }
    if (path === "/domain-search") {
      const b = byDomain(url.searchParams.get("domain") ?? "");
      return json({ data: { domain: b?.domain ?? "", emails: (b?.people ?? []).map((p) => ({ value: p.email, first_name: p.first, last_name: p.last, position: p.position, confidence: 90, provenance: "found", type: "personal" })) } });
    }
    if (path === "/email-verifier") {
      const email = url.searchParams.get("email") ?? "";
      const person = DEMO_BUSINESSES.flatMap((b) => b.people).find((p) => p.email === email);
      const status = person?.status ?? "unknown";
      return json({ data: { email, status, score: status === "valid" ? 95 : 40 } });
    }
    if (path === "/email-finder" || path === "/people/find") return json({ data: { email: null } });
    return json({ errors: [{ id: "unknown_path" }] }, 404);
  }
  const b = byDomain(url.hostname);
  if (b && (init.method ?? "GET").toUpperCase() === "GET") {
    if (url.pathname === "/" || url.pathname === "") return new Response(homePage(b), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("", { status: 404 });
  }
  return new Response("Refused: the presenter demo reaches no provider.", { status: 599 });
}
