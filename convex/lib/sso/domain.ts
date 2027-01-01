/**
 * The email domain a company's single sign-on is for, and proving it is theirs.
 *
 * Whoever runs a domain's sign-in can sign in as anyone with an address on it, in any company. So nothing is made at the
 * sign-in service until the domain's own DNS carries the code this company was given, which only its holder can do.
 */
import { environment } from "../environment";

/** Addresses anyone can have. Nobody can prove these, and saying so at once is kinder than a DNS step that can't work. */
const PUBLIC_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "rocketmail.com", "icloud.com", "me.com", "mac.com", "aol.com",
  "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com", "yandex.com", "fastmail.com", "hey.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "bellsouth.net", "cox.net", "charter.net", "optonline.net",
]);
const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export type DomainCheck = { ok: true; domain: string } | { ok: false; words: string };

/** A domain as typed: an address or a website is taken for its domain. */
/** The one address of Selestial's own that single sign-on is tried with, on a backend known not to be production. Nobody has email there. */
const TEST_DOMAIN = "sso-test.selestial.io";

export function domainFrom(input: string): DomainCheck {
  const typed = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
  const domain = (typed.includes("@") ? typed.slice(typed.lastIndexOf("@") + 1) : typed).replace(/\.$/, "");
  if (!DOMAIN.test(domain)) return { ok: false, words: "Enter the part after the @ in your team's email addresses, like brightside.com." };
  if (PUBLIC_MAIL.has(domain)) return { ok: false, words: `Anyone can have an address at ${domain}, so it can't have single sign-on. Use your company's own domain.` };
  if ((domain === "selestial.io" || domain.endsWith(".selestial.io")) && !(domain === TEST_DOMAIN && environment() === "non_production")) return { ok: false, words: "That domain is Selestial's." };
  return { ok: true, domain };
}

export const domainOf = (email: string): string => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();

export const recordName = (domain: string): string => `_selestial.${domain}`;
export const recordValue = (token: string): string => `selestial-sign-in=${token}`;

const RESOLVERS = [(name: string) => `https://cloudflare-dns.com/dns-query?name=${name}&type=TXT`, (name: string) => `https://dns.google/resolve?name=${name}&type=TXT`];

/** A TXT record's text: DNS cuts long ones into quoted pieces that belong together. */
export function textOf(data: string): string {
  const pieces = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((piece) => piece[1].replace(/\\(.)/g, "$1"));
  return (pieces.length ? pieces.join("") : data).trim();
}

/** Whether the domain's DNS carries this company's code. "unreachable" when no resolver answered: that says nothing about the domain. */
export async function findProof(domain: string, token: string): Promise<"found" | "missing" | "unreachable"> {
  let answered = false;
  for (const resolver of RESOLVERS) {
    try {
      const response = await fetch(resolver(encodeURIComponent(recordName(domain))), { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(8_000) });
      if (!response.ok) continue;
      const body = (await response.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
      // 0 is an answer and 3 is "no such name"; anything else is the resolver's own trouble.
      if (body.Status !== 0 && body.Status !== 3) continue;
      answered = true;
      if ((body.Answer ?? []).some((answer) => answer.type === 16 && textOf(answer.data) === recordValue(token))) return "found";
    } catch {
      // The next resolver is asked.
    }
  }
  return answered ? "missing" : "unreachable";
}
