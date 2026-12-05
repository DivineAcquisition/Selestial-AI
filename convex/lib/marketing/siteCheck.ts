/**
 * A check of the company's own website or booking page, for Marketing's research: does it answer, what does it
 * say in its title and headline, can a phone visitor read it and call, does it lead to booking, does a redirect
 * keep an ad's tracking codes, and is a Meta Pixel or Google tag on it. One GET per hop, at most four redirects,
 * HTTPS on a public name only. The page is untrusted: only short, plain text is kept, as data; nothing on it is
 * followed, run or treated as an instruction.
 */
import type { Finding } from "./spec";

export type Fetch = typeof fetch;

const MAX_BYTES = 512 * 1024;
const MAX_HOPS = 4;

export class SiteCheckError extends Error {}

/** An HTTPS address on a public host name, or null. No IP addresses, ports, credentials or internal names. */
export function publicHttpsUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.length > 253) return null;
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return null;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|onion|arpa)$/.test(host)) return null;
  if (/(^|\.)(convex\.cloud|convex\.site)$/.test(host)) return null;
  return url;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
/** Short plain text from a piece of HTML: tags and scripts gone, entities decoded, spaces collapsed. */
export function plain(html: string, max = 140): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#?\w+);/g, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? (name.startsWith("#") && /^#\d+$/.test(name) ? String.fromCharCode(Math.min(0xffff, Number(name.slice(1)))) : whole))
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

async function readCapped(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const joined = new Uint8Array(Math.min(size, MAX_BYTES));
  let at = 0;
  for (const chunk of chunks) {
    const take = chunk.subarray(0, Math.max(0, joined.length - at));
    joined.set(take, at);
    at += take.length;
  }
  return new TextDecoder().decode(joined);
}

/** The host and path of the company's booking page, as a link to it would contain them. */
function bookingMark(bookingUrl: string | null | undefined): string | null {
  if (!bookingUrl) return null;
  try {
    const url = new URL(bookingUrl);
    return url.host + url.pathname.replace(/\/$/, "");
  } catch {
    return null;
  }
}

export type SiteCheck = { finalUrl: string; status: number; findings: Finding[] };

/**
 * Checks a page. The address gets a test `utm_campaign` so a redirect that drops tracking codes shows. Throws a
 * SiteCheckError with words for a person when the address can't be checked at all.
 */
export async function checkPage(raw: string, input: { bookingUrl?: string | null; fetcher?: Fetch }): Promise<SiteCheck> {
  const start = publicHttpsUrl(raw);
  if (!start) throw new SiteCheckError("Only a public https:// address can be checked, like https://yourcompany.com.");
  const fetcher = input.fetcher ?? fetch;
  let url = new URL(start);
  url.searchParams.set("utm_campaign", "sel-check");
  let response: Response | null = null;
  let trackingKept = true;
  const began = Date.now();
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    try {
      response = await fetcher(url.toString(), { method: "GET", redirect: "manual", headers: { Accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new SiteCheckError(`${url.host} didn't answer within 10 seconds.`);
    }
    if (response.status < 300 || response.status >= 400) break;
    const location = response.headers.get("location");
    const next = location ? publicHttpsUrl(new URL(location, url).toString()) : null;
    if (!next) throw new SiteCheckError(`${url.host} redirects to an address that can't be checked (not a public https:// address).`);
    if (next.searchParams.get("utm_campaign") !== "sel-check") trackingKept = false;
    url = next;
    if (hop === MAX_HOPS) throw new SiteCheckError(`${start.host} redirects more than ${MAX_HOPS} times.`);
  }
  if (!response) throw new SiteCheckError(`${start.host} didn't answer.`);
  const seconds = Math.max(0, (Date.now() - began) / 1000);
  const findings: Finding[] = [];
  const page = `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  if (response.status !== 200) {
    findings.push({ statement: `${page} answered with an error (HTTP ${response.status}). An ad sent there would waste the click.`, basis: "observed", url: start.toString() });
    return { finalUrl: url.toString(), status: response.status, findings };
  }
  const type = response.headers.get("content-type") ?? "";
  if (!/text\/html|application\/xhtml/i.test(type)) {
    findings.push({ statement: `${page} isn't a web page (it answered with ${type.split(";")[0] || "an unknown type"}).`, basis: "observed", url: url.toString() });
    return { finalUrl: url.toString(), status: response.status, findings };
  }
  const html = await readCapped(response);
  const title = plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "", 120);
  const description = plain(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ?? /<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i.exec(html)?.[1] ?? "", 200);
  const headlines = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => plain(m[1], 120)).filter(Boolean).slice(0, 2);
  const mobile = /<meta[^>]+name=["']viewport["']/i.test(html);
  const phone = /href=["']tel:/i.test(html);
  const booking = bookingMark(input.bookingUrl) !== null && html.includes(bookingMark(input.bookingUrl)!);
  const bookLink = /<a\b[^>]*>\s*(?:<[^>]+>\s*)*[^<]*\b(book|schedule|get (?:a |your )?(?:quote|price|estimate))\b/i.test(html) || /<form\b/i.test(html);
  const pixel = /connect\.facebook\.net\/[^"']*fbevents\.js|\bfbq\(/.test(html);
  const gtag = /googletagmanager\.com\/(?:gtag\/js|gtm\.js)|\bgtag\(/.test(html);
  const detail = "Read as data from the page; nothing on it was followed.";
  findings.push({ statement: title ? `${page} answered in ${seconds.toFixed(1)} seconds. Its title: "${title}".` : `${page} answered in ${seconds.toFixed(1)} seconds, with no title.`, basis: "observed", detail, url: url.toString() });
  if (headlines.length) findings.push({ statement: `Its main headline: "${headlines[0]}".`, basis: "observed", detail });
  else findings.push({ statement: "It has no main headline (h1), so a visitor from an ad may not see at once what is offered.", basis: "observed" });
  if (description) findings.push({ statement: `Its description for search results: "${description}".`, basis: "observed", detail });
  findings.push({ statement: mobile ? "It is set up for phones (it has a mobile viewport)." : "It isn't set up for phones (no mobile viewport), and most ad clicks come from phones.", basis: "observed" });
  findings.push({ statement: phone ? "A visitor can tap to call from it." : "There is no tap-to-call phone link on it.", basis: "observed" });
  findings.push({ statement: booking ? "It links to your Selestial booking page." : bookLink ? "It has a booking or quote link or form, but not to your Selestial booking page, so bookings from it can't be matched to a campaign." : "No booking or quote link was found on it.", basis: "observed" });
  findings.push({ statement: trackingKept ? "An ad's tracking codes survive its redirects, so visits can be matched to the campaign." : "A redirect on the way dropped the tracking codes from the address, so visits from an ad sent here can't be matched to the campaign.", basis: "observed", detail: "Checked with a test utm_campaign on the address." });
  findings.push({ statement: `${pixel ? "A Meta Pixel was found" : "No Meta Pixel was found"}; ${gtag ? "a Google tag was found" : "no Google tag was found"}.`, basis: "observed", detail: "Seen in the page's code; whether they report correctly isn't checked." });
  return { finalUrl: url.toString(), status: response.status, findings };
}
