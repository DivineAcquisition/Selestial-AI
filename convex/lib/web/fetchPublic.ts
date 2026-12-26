/**
 * Reading a public web page on a person's request, without reaching anything private (setup's website read and
 * Company knowledge's web page source).
 *
 * - Only http(s) on the usual ports, with no credentials in the address (callers normalize first).
 * - Every address the name resolves to must be public (checked over DNS-over-HTTPS before each request,
 *   redirects included). A name that resolves nowhere, or to any private, local or reserved address, is not read.
 * - Redirects are followed by hand, at most MAX_REDIRECTS, and only within `site` when it is given.
 * - Only HTML is read, at most MAX_PAGE_BYTES, within PAGE_TIMEOUT_MS.
 * A page is data, never instructions.
 */
import { isPrivateAddress, MAX_PAGE_BYTES, MAX_REDIRECTS, PAGE_TIMEOUT_MS, sameSite } from "../setup/website";

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type PageResult = { ok: true; url: string; html: string } | { ok: false; note: string; status?: number; /** It redirected off the site it was read for. */ elsewhere?: true };

/** Whether every address a name resolves to is public. A name that resolves nowhere is not read. */
export async function publicHost(go: Fetcher, host: string): Promise<{ ok: true } | { ok: false; words: string }> {
  const answers: string[] = [];
  for (const type of ["A", "AAAA"]) {
    try {
      const response = await go(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) });
      if (!response.ok) continue;
      const body = (await response.json()) as { Answer?: { type: number; data: string }[] };
      for (const answer of body.Answer ?? []) if (answer.type === 1 || answer.type === 28) answers.push(answer.data);
    } catch {
      // Treated as no answer.
    }
  }
  if (answers.length === 0) return { ok: false, words: "We couldn't find that website. Check the address." };
  if (answers.some(isPrivateAddress)) return { ok: false, words: "That address doesn't point to a public website, so it wasn't read." };
  return { ok: true };
}

async function body(response: Response): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PAGE_BYTES) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(all);
}

/** Fetches one page, following redirects by hand (within `site` when given), checking each host first. */
export async function fetchPublicPage(go: Fetcher, url: URL, options: { site?: string; userAgent: string; /** What to accept: a page, or a site's own robots.txt and sitemaps. */ as?: "page" | "file" }): Promise<PageResult> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (current.protocol !== "https:" && current.protocol !== "http:") return { ok: false, note: "It led to an address that isn't a web page." };
    if (current.username || current.password || (current.port && current.port !== "443" && current.port !== "80")) return { ok: false, note: "It led to an address Selestial doesn't read." };
    if (options.site && !sameSite(options.site, current.hostname)) return { ok: false, note: "It led to another website, which was not read.", elsewhere: true };
    const check = await publicHost(go, current.hostname);
    if (!check.ok) return { ok: false, note: check.words };
    let response: Response;
    try {
      response = await go(current.toString(), { redirect: "manual", headers: { accept: options.as === "file" ? "application/xml,text/xml,text/plain" : "text/html,application/xhtml+xml", "user-agent": options.userAgent }, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
    } catch {
      return { ok: false, note: "The page didn't answer in time." };
    }
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      if (!next) return { ok: false, note: "The page pointed nowhere." };
      current = new URL(next, current);
      continue;
    }
    if (!response.ok) {
      const blocked = response.status === 401 || response.status === 403 || response.status === 429;
      return { ok: false, note: blocked ? `The website turned Selestial away (${response.status}).` : `The page answered ${response.status}.`, status: response.status };
    }
    const type = response.headers.get("content-type") ?? "";
    if (!(options.as === "file" ? /xml|text\/plain/ : /text\/html|application\/xhtml/).test(type)) return { ok: false, note: "It isn't a web page." };
    const html = await body(response);
    if (html === null) return { ok: false, note: "The page was empty." };
    return { ok: true, url: current.toString(), html };
  }
  return { ok: false, note: "It redirected too many times." };
}
