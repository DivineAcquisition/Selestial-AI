/**
 * The feature coverage register: every shipped feature an owner or developer works with, the guide that explains
 * it, its visual, its workspace route, its availability, when it was last checked and who keeps it current.
 *
 * A feature with no guide yet is listed honestly as a gap, so the register says what to write next instead of
 * the navigation filling with empty pages. docs.test.ts checks that every guide named here exists, every route is
 * a real page, and every shipped agent is covered. Staff read it at /staff/docs.
 */
import { CONTENT_OWNER, RELEASE_CHECKED } from "./model";

export type CoverageRow = {
  feature: string;
  name: string;
  /** The page that explains it, by id, or null for a gap. */
  guide: string | null;
  /** What the reader sees: the kind of visual and what it shows. Null when there is none yet. */
  visual: string | null;
  route: string;
  availability: "available" | "limited";
  verifiedOn: string;
  verifiedAgainst: string;
  owner: string;
};

const row = (feature: string, name: string, guide: string | null, visual: string | null, route: string, availability: CoverageRow["availability"] = "available"): CoverageRow => ({
  feature,
  name,
  guide,
  visual,
  route,
  availability,
  verifiedOn: RELEASE_CHECKED.on,
  verifiedAgainst: RELEASE_CHECKED.commit,
  owner: CONTENT_OWNER,
});

export const COVERAGE: CoverageRow[] = [
  row("company-setup", "Company setup", "setup-company", "Narrated walkthrough video with captions and transcript", "/app/setup"),
  row("services", "Services and pricing", "setup-services", "Narrated walkthrough video with captions and transcript", "/app/services"),
  row("first-agent-work", "First agent work", "help-activate-first-agent", null, "/app"),
  row("imports", "Importing records", "help-import-records", null, "/app/setup"),
  row("agent-sales", "Sales", "docs-agent-sales", "Workflow diagram and permission table from the code", "/app/agents/sales"),
  row("agent-recruiter", "Recruiter", "docs-agent-recruiter", "Click-through: one fictional applicant from application to your decision", "/app/agents/recruiter"),
  row("agent-dispatch", "Dispatch", "docs-agent-dispatch", "Example activity timeline of one visit's offers", "/app/agents/dispatch"),
  row("agent-retention", "Retention", "docs-agent-retention", "Workflow diagram and permission table from the code", "/app/agents/retention"),
  row("agent-marketing", "Marketing", "docs-agent-marketing", "Before and after: Marketing's draft and what you launch", "/app/agents/marketing"),
  row("agent-prospector", "Prospector", "docs-agent-prospector", "Workflow diagram and permission table from the code", "/app/agents/prospector"),
  row("agent-quality", "Quality", "docs-agent-quality", "Workflow diagram and permission table from the code", "/app/agents/quality", "limited"),
  row("agent-care", "Care", "docs-agent-care", "Example activity timeline of one client request", "/app/agents/customer-care"),
  row("agent-controls", "Agent permissions", "help-agent-controls", "Permission levels explained", "/app/settings/agents"),
  row("approvals", "Approvals", "docs-approvals", "Permission levels explained", "/app/approvals"),
  row("cleaner-links", "Cleaner job links and field evidence", "docs-cleaner-links", "Click-through: a fictional cleaner's offer and job link", "/app/agents/dispatch/action-links"),
  row("recruiting-link", "Recruiting application link", "help-share-application-link", null, "/app/agents/recruiter/setup"),
  row("hiring-requirements", "Hiring requirements", "help-hiring-requirements", null, "/app/agents/recruiter/hiring-setup"),
  row("email", "Email connection", "help-connect-email", null, "/app/integrations"),
  row("texting", "Business texting", "help-phone-messaging", null, "/app/texting"),
  row("credits", "Credits and communication charges", "help-credits-charges", null, "/app/settings/billing"),
  row("subscription", "Subscription", "help-manage-subscription", null, "/app/settings/billing"),
  row("connection-problems", "Connection problems", "help-connection-problems", null, "/app/integrations"),
  row("help-support", "Help & Support", "docs-get-help", "Troubleshooting decision guide", "/app/help"),
  row("google-lead-forms", "Google Ads lead forms (developers)", "dev-google-lead-forms", null, "/app/integrations"),
  row("integrations", "Connected apps (developers)", "dev-connected-apps", null, "/app/integrations"),
  row("developer-access", "Developer access: connections, keys and webhooks", "help-connect-integration", "API reference generated from the API contract, at /developers", "/app/settings/developers", "limited"),
  row("developer-revoke", "Revoking an integration's access", "help-revoke-integration", null, "/app/settings/developers"),
  // Shipped, not yet documented. Listed so the next pages are written from here, never invented.
  row("agreements", "Agreements and e-signature", null, null, "/app/agreements"),
  row("recurring-plans", "Recurring plans", null, null, "/app/agents/sales/internal-booking"),
  row("proposals", "Quotes and proposals", null, null, "/app/agents/sales/quotes-proposals"),
  row("booking-forms", "Booking forms", null, null, "/app/agents/sales/booking-forms"),
  row("calendar", "Calendar", null, null, "/app/calendar"),
  row("inbox", "Inbox", null, null, "/app/inbox"),
  row("chat-knowledge", "Chat and company knowledge", null, null, "/app/chat"),
  row("clients", "Clients and properties", null, null, "/app/clients"),
  row("cleaners", "Cleaners directory, onboarding and crews", null, null, "/app/cleaners"),
  row("finance", "Revenue: invoices, payments and team pay", null, null, "/app/finance"),
  row("people", "Office team and roles", null, null, "/app/settings/people"),
];
