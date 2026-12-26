/**
 * Which search engine or AI assistant a visit came from, when it can be told at all (docs/website/02-search-visibility.md).
 *
 * Read only from what the visit itself says: the Referer header's host, or a utm_source some assistants add to the
 * links they show (ChatGPT adds utm_source=chatgpt.com). Many visits from assistants carry neither, and those are
 * counted as nothing here: this is a floor, never a total. It also can't tell an AI Overview click from a classic Google
 * result: both arrive from Google and are counted as Google.
 *
 * Nothing about the visitor is kept: only the source's name, the kind, and the section of the site that was opened.
 */
export const REFERRAL_SOURCES = ["chatgpt", "perplexity", "claude", "gemini", "copilot", "google", "bing", "duckduckgo", "brave", "yahoo", "ecosia"] as const;
export type ReferralSource = (typeof REFERRAL_SOURCES)[number];
export type ReferralKind = "ai_assistant" | "search_engine";

export const SOURCE_INFO: Record<ReferralSource, { label: string; kind: ReferralKind }> = {
  chatgpt: { label: "ChatGPT", kind: "ai_assistant" },
  perplexity: { label: "Perplexity", kind: "ai_assistant" },
  claude: { label: "Claude", kind: "ai_assistant" },
  gemini: { label: "Gemini", kind: "ai_assistant" },
  copilot: { label: "Microsoft Copilot", kind: "ai_assistant" },
  google: { label: "Google Search", kind: "search_engine" },
  bing: { label: "Bing", kind: "search_engine" },
  duckduckgo: { label: "DuckDuckGo", kind: "search_engine" },
  brave: { label: "Brave Search", kind: "search_engine" },
  yahoo: { label: "Yahoo Search", kind: "search_engine" },
  ecosia: { label: "Ecosia", kind: "search_engine" },
};

/** Host rules, checked in order: the first that matches names the source. A rule matches the host or any subdomain. */
const HOSTS: readonly [string, ReferralSource][] = [
  ["chatgpt.com", "chatgpt"],
  ["chat.openai.com", "chatgpt"],
  ["perplexity.ai", "perplexity"],
  ["claude.ai", "claude"],
  ["gemini.google.com", "gemini"],
  ["bard.google.com", "gemini"],
  ["copilot.microsoft.com", "copilot"],
  ["copilot.cloud.microsoft", "copilot"],
  ["duckduckgo.com", "duckduckgo"],
  ["search.brave.com", "brave"],
  ["search.yahoo.com", "yahoo"],
  ["ecosia.org", "ecosia"],
  ["bing.com", "bing"],
];

const onHost = (host: string, rule: string) => host === rule || host.endsWith(`.${rule}`);

/** google.com, google.co.uk, www.google.de and the like; not Google's other products (mail, docs, ads). */
function isGoogleSearch(host: string): boolean {
  return /^(www\.)?google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(host);
}

function fromHost(raw: string): ReferralSource | null {
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return null;
  for (const [rule, source] of HOSTS) if (onHost(host, rule)) return source;
  return isGoogleSearch(host) ? "google" : null;
}

/** utm_source values assistants put on their own links. Only these: a campaign's utm_source is not a referral. */
const UTM: Record<string, ReferralSource> = {
  "chatgpt.com": "chatgpt",
  chatgpt: "chatgpt",
  "perplexity.ai": "perplexity",
  perplexity: "perplexity",
  "claude.ai": "claude",
  "copilot.microsoft.com": "copilot",
  "gemini.google.com": "gemini",
};

/**
 * The source of one visit, or null when it can't be told. `referrer` is the Referer header (a full address or empty);
 * `ownHosts` are Selestial's own hosts, so moving between them is never counted.
 */
export function referralSource(input: { referrer: string | null; utmSource: string | null; ownHosts: readonly string[] }): ReferralSource | null {
  const utm = input.utmSource?.trim().toLowerCase();
  if (utm && UTM[utm]) return UTM[utm];
  if (!input.referrer) return null;
  let host: string;
  try {
    host = new URL(input.referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (input.ownHosts.some((own) => own.toLowerCase() === host)) return null;
  return fromHost(host);
}

export function isReferralSource(value: string): value is ReferralSource {
  return (REFERRAL_SOURCES as readonly string[]).includes(value);
}

/** The part of the site a visit opened, so a count can say "pricing" without keeping the address. */
export const LANDING_SECTIONS = ["home", "pricing", "agents", "integrations", "compare", "resources", "book_a_call", "docs", "founding", "partners", "trust", "other"] as const;
export type LandingSection = (typeof LANDING_SECTIONS)[number];

export function landingSection(pathname: string): LandingSection {
  const path = pathname.split(/[?#]/)[0] || "/";
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  if (path === "/") return "home";
  if (under("/pricing")) return "pricing";
  if (under("/agents")) return "agents";
  if (under("/integrations")) return "integrations";
  if (under("/compare")) return "compare";
  if (under("/resources")) return "resources";
  if (under("/book-a-call") || under("/ai-team")) return "book_a_call";
  if (["/using-selestial", "/developers", "/walkthroughs", "/changelog"].some(under)) return "docs";
  if (under("/founding")) return "founding";
  if (under("/partners")) return "partners";
  if (["/security", "/privacy", "/terms", "/eula", "/cookies", "/messaging", "/sms-opt-in"].some(under)) return "trust";
  return "other";
}

export function isLandingSection(value: string): value is LandingSection {
  return (LANDING_SECTIONS as readonly string[]).includes(value);
}

/** Whether a first-touch campaign source (convex/lib/attribution/model.ts) is one of these referrals, for conversions. */
export function sourceOfCampaign(utmSource: string | undefined): ReferralSource | null {
  if (!utmSource) return null;
  const value = utmSource.trim().toLowerCase();
  if (UTM[value]) return UTM[value];
  if (isReferralSource(value)) return value;
  return fromHost(value);
}
