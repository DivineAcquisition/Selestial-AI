/**
 * Where an Owner may go while their setup is still in progress. Pure, and shared by the app's gate and
 * the server, so both agree on the list.
 *
 * Setup sends the owner to other pages to connect an inbox, import cleaners or customers, add a job,
 * review a draft or approve something. Those pages are reached normally, with the full workspace around
 * them and a "Return to setup" bar on top; every other page still sends the owner back to setup. This is
 * an allowlist of exact pages and page families, never "anything under /app".
 *
 * Authentication, company membership and role checks are unchanged: they run on every page and every
 * request as they always do. This only decides whether setup redirects.
 */

/** Pages setup itself owns: always shown full screen while setup is in progress. */
export const SETUP_ROOT = "/app/setup";

type Rule = { path: string; family: boolean; kind: HandoffKind };

export type HandoffKind = "integration" | "inbox" | "import" | "migration" | "records" | "review" | "approvals" | "billing" | "texting" | "help";

/** `family` allows the page and everything under it; otherwise only the page itself. */
const RULES: Rule[] = [
  // Integrations, and where every OAuth provider returns (Google returns to /app/settings/integrations).
  { path: "/app/integrations", family: true, kind: "integration" },
  { path: "/app/settings/integrations", family: true, kind: "integration" },
  { path: "/app/settings/connections", family: true, kind: "integration" },
  // The recruiting-only hiring inbox connection and the hiring role.
  { path: "/app/agents/recruiter/applicants", family: false, kind: "inbox" },
  { path: "/app/agents/recruiter/hiring-setup", family: false, kind: "review" },
  { path: "/app/agents/recruiter/hiring-needs", family: false, kind: "review" },
  { path: "/app/agents/recruiter/forms", family: true, kind: "review" },
  // Imports and migration.
  { path: "/app/cleaners/import", family: false, kind: "import" },
  { path: "/app/migration", family: true, kind: "migration" },
  { path: "/app/help", family: true, kind: "help" },
  // One real record: a job, a cleaner, a customer.
  { path: "/app/schedule", family: false, kind: "records" },
  { path: "/app/cleaners", family: false, kind: "records" },
  { path: "/app/clients", family: false, kind: "records" },
  // Drafts setup prepared, reviewed where they live.
  { path: "/app/services", family: true, kind: "review" },
  { path: "/app/agents/sales/booking-forms", family: true, kind: "review" },
  { path: "/app/agents/sales", family: false, kind: "review" },
  { path: "/app/agents/sales/playbook", family: false, kind: "review" },
  { path: "/app/agents/sales/pipeline", family: false, kind: "review" },
  { path: "/app/agents/sales/new", family: false, kind: "records" },
  // Every other agent's first draft and its decisions, where they live (lib/setup/registry.ts destinations). Before
  // December 2026 these were missing, so opening one from setup sent the owner straight back.
  { path: "/app/agents/recruiter", family: false, kind: "review" },
  { path: "/app/agents/dispatch", family: false, kind: "review" },
  { path: "/app/agents/retention", family: false, kind: "review" },
  { path: "/app/agents/retention/playbook", family: false, kind: "review" },
  { path: "/app/agents/retention/needs-attention", family: false, kind: "review" },
  { path: "/app/agents/marketing", family: false, kind: "review" },
  { path: "/app/agents/marketing/campaigns", family: true, kind: "review" },
  { path: "/app/agents/prospector", family: false, kind: "review" },
  { path: "/app/agents/prospector/strategy", family: false, kind: "review" },
  { path: "/app/agents/customer-care", family: false, kind: "review" },
  { path: "/app/agents/customer-care/care-setup", family: false, kind: "review" },
  { path: "/app/agents/quality", family: false, kind: "review" },
  { path: "/app/agents/quality/standards", family: false, kind: "review" },
  // What each agent may do, and resuming one that is paused: named as a blocker's fix.
  { path: "/app/settings/agents", family: false, kind: "review" },
  { path: "/app/settings/messaging", family: false, kind: "texting" },
  { path: "/app/agreements", family: true, kind: "review" },
  { path: "/app/first-work", family: false, kind: "review" },
  // Approvals setup asks for.
  { path: "/app/approvals", family: false, kind: "approvals" },
  // Billing and payments, when the outcome needs them.
  { path: "/app/settings/billing", family: false, kind: "billing" },
  { path: "/app/finance/setup", family: false, kind: "billing" },
  // Business texting registration: it never blocks drafts, but the owner may start it.
  { path: "/app/texting", family: false, kind: "texting" },
  { path: "/app/founding", family: false, kind: "billing" },
];

function clean(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] ?? "";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export function isSetupPage(pathname: string): boolean {
  const path = clean(pathname);
  return path === SETUP_ROOT || path.startsWith(`${SETUP_ROOT}/`);
}

/** The handoff a page is, or null when setup should send the owner back. */
export function setupDestination(pathname: string): HandoffKind | null {
  const path = clean(pathname);
  for (const rule of RULES) {
    if (path === rule.path || (rule.family && path.startsWith(`${rule.path}/`))) return rule.kind;
  }
  return null;
}

/** Whether an Owner in setup may stay on this page. */
export function allowedDuringSetup(pathname: string): boolean {
  return isSetupPage(pathname) || setupDestination(pathname) !== null;
}

/**
 * A return or handoff address that is safe to follow: a path inside the app, on this site, to a page setup
 * allows. Anything else (another site, a protocol-relative "//", a backslash trick, an encoded scheme) is
 * refused and returns null, so it can never become an open redirect.
 */
export function safeSetupPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 300) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  for (const value of [raw, decoded]) {
    if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f]/.test(value) || /^\/[^/]*:/.test(value)) return null;
  }
  const [address, fragment = ""] = raw.split("#", 2);
  const [path, query = ""] = address.split("?", 2);
  if (!/^\/[A-Za-z0-9/_\-.]*$/.test(path) || path.includes("..")) return null;
  if (!allowedDuringSetup(path)) return null;
  // "open=task:<id>" names one record in this company for its page to open; no other value may hold a colon.
  const plain = query.replace(/(^|&)open=[a-z_]{1,20}:[A-Za-z0-9]{1,64}(?=&|$)/g, "$1");
  const search = query && /^[A-Za-z0-9_\-.=&%+]*$/.test(plain) ? `?${query}` : "";
  // The part of the page to open at, e.g. "#follow-up-plan". Anything but a plain name is left off.
  return `${path}${search}${/^[A-Za-z0-9_-]{1,60}$/.test(fragment) ? `#${fragment}` : ""}`;
}

// ── Recruiter's guided setup ────────────────────────────────────────────────────────────────────

/** Recruiter's own guided setup (convex/recruiterOnboarding.ts): full screen while it is in progress. */
export const RECRUITER_SETUP_ROOT = "/app/recruiter-start";

/**
 * Where an Owner in Recruiter's guided setup may go without being sent back: the setup itself, billing
 * recovery, help and support, Gmail and Google's OAuth returns, and the prepared drafts it links to for
 * review (the agreement and the application). Everything else returns them to the setup until it's done.
 */
const RECRUITER_RULES: { path: string; family: boolean }[] = [
  { path: RECRUITER_SETUP_ROOT, family: false },
  { path: "/app/settings/billing", family: true },
  { path: "/app/settings/integrations", family: true },
  { path: "/app/integrations", family: true },
  { path: "/app/help", family: true },
  { path: "/app/agreements", family: true },
  { path: "/app/agents/recruiter/forms", family: true },
  { path: "/app/agents/recruiter/hiring-setup", family: false },
];

export function allowedDuringRecruiterSetup(pathname: string): boolean {
  const path = clean(pathname);
  return RECRUITER_RULES.some((rule) => path === rule.path || (rule.family && path.startsWith(`${rule.path}/`)));
}
