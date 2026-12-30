/**
 * Where optional tracking may run at all, whatever the visitor chose. Only the public marketing pages.
 * Never: the signed-in workspace, sign-in and account recovery, invitations, the cleaner and applicant
 * task pages, the privacy and security request forms, or any address carrying a token. /demo/confirmed keeps
 * its confirmation key in the fragment, which tools are never told (pageForTools passes the path only).
 */
const ALLOWED_EXACT = new Set(["/", "/resources", "/ai-team", "/ai-team/book", "/security", "/security/subprocessors", "/privacy", "/terms", "/eula", "/cookies", "/messaging", "/sms-opt-in", "/book-a-call", "/founding", "/demo/confirmed", "/recruiter", "/integrations", "/compare", "/agents", "/commercial", "/residential", "/short-term-rentals", "/pricing", "/waitlist/expand", "/waitlist/enterprise"]);
/** Public marketing pages under a prefix: one page per agent (/agents/sales …) per comparison (/compare/jobber …) and per free resource. */
const ALLOWED_PREFIXES = ["/agents/", "/compare/", "/resources/"];

/** Query parameters that may carry a secret. An address with any of them is never tracked. */
const SECRET_PARAMS = /(^|[?&])(token|t|code|key|secret|ticket|__clerk[^=]*|invite|sig|signature|handoff|claim|email|phone|previewId|invitee_[a-z_]*|ghl_contact|contact_id|cid)=/i

export function trackingAllowedOn(pathname: string, search = ""): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (!ALLOWED_EXACT.has(path) && !ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix) && /^\/(agents|compare|resources)\/[a-z0-9-]{2,40}$/.test(path))) return false;
  if (search && SECRET_PARAMS.test(search.replace(/^\?/, ""))) return false;
  return true;
}

/**
 * The address a tool is told about: the path only. No query string or fragment, so a token, an email
 * address or a campaign parameter carrying personal data is never passed on.
 */
export function pageForTools(origin: string, pathname: string): string {
  return `${origin}${pathname}`;
}
