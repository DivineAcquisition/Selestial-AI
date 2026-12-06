/**
 * The address of one web page to teach from: a public site's page, as https, without credentials, a port or a
 * fragment. The host rules are setup's (`normalizeSite`): no numeric addresses, no local or internal names.
 */
import { normalizeSite } from "../setup/website";

export type PageCheck = { ok: true; url: string; host: string; label: string } | { ok: false; words: string };

export function normalizePage(input: string): PageCheck {
  const raw = input.trim();
  if (raw.length > 500) return { ok: false, words: "That address is too long." };
  const site = normalizeSite(raw);
  if (!site.ok) return { ok: false, words: site.words.replace("Enter your website address.", "Enter the page's address.") };
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, words: "That doesn't look like a web address." };
  }
  const path = parsed.pathname || "/";
  const url = `https://${site.host}${path}${parsed.search}`;
  const label = `${site.host}${path === "/" ? "" : path}`.slice(0, 200);
  return { ok: true, url, host: site.host, label };
}
