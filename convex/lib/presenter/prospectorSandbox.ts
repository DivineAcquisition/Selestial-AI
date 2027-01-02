/**
 * Prospector on the sandbox (docs/environments/02-sandbox.md). Hunter's host is off there, so that finding a contact, checking an address and a whole
 * campaign search can be tried with nothing spent and nobody real involved, Prospector's one network door (lib/prospector/providers/transport.ts)
 * answers Hunter's requests from this file instead, until a Founder lists api.hunter.io in SANDBOX_ALLOWED_HOSTS.
 *
 * Everyone here is invented and on a `.example` domain (RFC 2606), which no real business can own. A business with a real website has nobody here:
 * a person is never invented at a real business's address. Answers have the shape Hunter's API gives, so the product's own adapter reads them.
 *
 * What a `.example` domain answers can be chosen by a word in it, to try each case: "nobody" (nobody is found), "unsure" (the address can't be
 * confirmed), "invalid" (the address is refused), "busy" (Hunter's allowance is used up) and "down" (Hunter isn't answering).
 */
type Place = { city: string; state: string; postalCode: string; lat: number; lng: number };
const PLACES: readonly Place[] = [
  { city: "Rockville", state: "MD", postalCode: "20850", lat: 39.084, lng: -77.1528 },
  { city: "Bethesda", state: "MD", postalCode: "20814", lat: 38.9847, lng: -77.0947 },
  { city: "Silver Spring", state: "MD", postalCode: "20910", lat: 38.9959, lng: -77.0276 },
  { city: "Gaithersburg", state: "MD", postalCode: "20877", lat: 39.1434, lng: -77.2014 },
  { city: "Austin", state: "TX", postalCode: "78701", lat: 30.2711, lng: -97.7437 },
];
const NAMES = ["Maple", "Cedar", "Unsure Birch", "Alder", "Nobody Aspen", "Elm", "Hazel", "Linden", "Unsure Oak", "Poplar", "Rowan", "Willow"] as const;
const PEOPLE = [["Jordan", "Reyes"], ["Avery", "Kim"], ["Sam", "Okafor"], ["Riley", "Santos"], ["Morgan", "Patel"], ["Casey", "Nguyen"]] as const;

const slug = (words: string) => words.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const title = (words: string) => words.split("-").filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "X-Credits-Used": "0" } });
const invented = (domain: string) => /^[a-z0-9-]+\.example$/.test(domain);
const pick = (domain: string) => PEOPLE[[...domain].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % PEOPLE.length]!;

function business(domain: string) {
  const name = domain.replace(/\.example$/, "");
  const place = PLACES.find((row) => name.endsWith(`-${slug(row.city)}`)) ?? null;
  return { name: title(place ? name.slice(0, -slug(place.city).length - 1) : name), place };
}
function person(domain: string) {
  if (domain.includes("nobody")) return null;
  const [first, last] = pick(domain);
  return { first, last, email: `${first}.${last}@${domain}`.toLowerCase(), position: "Office Manager" };
}

/** The sandbox's answer to one of Prospector's requests, or null for one that isn't Hunter's or a `.example` domain's (the sandbox refuses those itself). */
export function sandboxProspectorAnswer(input: string, init: RequestInit): Response | null {
  const url = new URL(input);
  if (url.hostname === "cloudflare-dns.com") {
    const name = (url.searchParams.get("name") ?? "").replace(/^www\./, "");
    if (!invented(name)) return null;
    return json(url.searchParams.get("type") === "A" ? { Answer: [{ type: 1, data: "192.0.2.10" }] } : {});
  }
  const host = url.hostname.replace(/^www\./, "");
  if (invented(host)) {
    if ((init.method ?? "GET").toUpperCase() !== "GET" || url.pathname !== "/") return new Response("", { status: 404 });
    const { name, place } = business(host);
    return new Response(`<!doctype html><html><head><title>${name}</title></head><body><h1>${name}</h1><p>An invented business for the Selestial sandbox${place ? `, in ${place.city}, ${place.state} ${place.postalCode}` : ""}.</p></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  if (url.hostname !== "api.hunter.io") return null;
  const path = url.pathname.replace("/v2", "");
  const email = (url.searchParams.get("email") ?? "").toLowerCase();
  const domain = (url.searchParams.get("domain") ?? email.split("@")[1] ?? "").toLowerCase();
  if (domain.includes("busy") && invented(domain)) return json({ errors: [{ id: "usage_exceeded" }] }, 429);
  if (domain.includes("down") && invented(domain)) return json({ errors: [{ id: "unavailable" }] }, 503);
  switch (path) {
    case "/discover": {
      const asked = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { query?: string; headquarters_location?: { include?: { state?: string; city?: string }[] }; limit?: number };
      const where = asked.headquarters_location?.include ?? [];
      const places = PLACES.filter((place) => where.some((row) => row.state === place.state && (!row.city || row.city.toLowerCase() === place.city.toLowerCase())));
      const kind = (asked.query ?? "").split(",")[0]!.trim() || "Offices";
      const rows = places.flatMap((place) => NAMES.map((name) => ({ domain: `${slug(`${name} ${kind}`)}-${slug(place.city)}.example`, organization: title(slug(`${name} ${kind}`)) })));
      return json({ data: rows.slice(0, asked.limit ?? 20) });
    }
    case "/companies/find": {
      const { name, place } = business(domain);
      if (!invented(domain) || !place) return json({ errors: [{ id: "not_found" }] }, 404);
      return json({ data: { name, domain, geo: { streetAddress: "100 Example St", city: place.city, stateCode: place.state, postalCode: place.postalCode, countryCode: "US", lat: place.lat, lng: place.lng }, metrics: { employeesCount: 24 }, category: { industry: "Professional services" } } });
    }
    case "/domain-search": {
      const found = invented(domain) ? person(domain) : null;
      return json({ data: { domain, emails: found ? [{ value: found.email, first_name: found.first, last_name: found.last, position: found.position, confidence: 90, provenance: "found", type: "personal" }] : [] } });
    }
    case "/email-verifier": {
      const status = !invented(domain) || domain.includes("unsure") ? "unknown" : domain.includes("invalid") ? "invalid" : "valid";
      return json({ data: { email, status, score: status === "valid" ? 95 : 30 } });
    }
    case "/email-finder": {
      const first = url.searchParams.get("first_name") ?? "";
      const last = url.searchParams.get("last_name") ?? "";
      const found = invented(domain) && !domain.includes("nobody") && first && last;
      return json({ data: found ? { email: `${slug(first)}.${slug(last)}@${domain}`, first_name: first, last_name: last, position: "Office Manager", score: 90, provenance: "found" } : { email: null } });
    }
    case "/people/find":
    case "/combined/find":
      return json({ errors: [{ id: "not_found" }] }, 404);
    default:
      return null;
  }
}
