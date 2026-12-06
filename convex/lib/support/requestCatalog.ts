/**
 * Help & Support requests (docs/support/00-architecture.md): what a cleaning company asks Selestial for help with,
 * and how it moves. This is support for the businesses that use Selestial. It is not Care, which looks after
 * those businesses' own clients (docs/care/00-architecture.md), and it is not an Admin Support Session, which is
 * staff working inside a workspace (docs/operations/03-support-sessions.md). A session can be opened for a
 * request, and the request remembers it.
 *
 * One list per thing, as everywhere else (convex/lib/statuses.ts): what the customer sees, what staff work, how
 * one maps onto the other, and which changes are allowed.
 */
import { literals } from "../statuses";
import type { Role } from "../roles";

// ── What the customer sees ───────────────────────────────────────────────────────────────────────

export const CUSTOMER_STATUSES = ["received", "investigating", "waiting_on_you", "resolved"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export const CUSTOMER_STATUS_WORDS: Record<CustomerStatus, string> = {
  received: "Received",
  investigating: "Investigating",
  waiting_on_you: "Waiting on you",
  resolved: "Resolved",
};

// ── What staff work ──────────────────────────────────────────────────────────────────────────────

/**
 * Internal states. Each maps to exactly one customer status (`customerStatusOf`), so a new internal state can
 * never leak a word the customer was not meant to see.
 */
export const REQUEST_STATES = ["new", "triaged", "investigating", "waiting_customer", "waiting_engineering", "waiting_provider", "resolved"] as const;
export type RequestState = (typeof REQUEST_STATES)[number];
export const requestStateValidator = literals(REQUEST_STATES);

export const STATE_WORDS: Record<RequestState, string> = {
  new: "New",
  triaged: "Triaged",
  investigating: "Investigating",
  waiting_customer: "Waiting on customer",
  waiting_engineering: "Waiting on engineering",
  waiting_provider: "Waiting on a provider",
  resolved: "Resolved",
};

export function customerStatusOf(state: RequestState): CustomerStatus {
  switch (state) {
    case "new":
      return "received";
    case "waiting_customer":
      return "waiting_on_you";
    case "resolved":
      return "resolved";
    case "triaged":
    case "investigating":
    case "waiting_engineering":
    case "waiting_provider":
      return "investigating";
  }
}

/** Which internal changes staff may make. Reopening is the customer's (or staff's) own path, not a free change. */
export const STATE_CHANGES: Record<RequestState, readonly RequestState[]> = {
  new: ["triaged", "investigating", "waiting_customer", "waiting_engineering", "waiting_provider", "resolved"],
  triaged: ["investigating", "waiting_customer", "waiting_engineering", "waiting_provider", "resolved"],
  investigating: ["triaged", "waiting_customer", "waiting_engineering", "waiting_provider", "resolved"],
  waiting_customer: ["investigating", "waiting_engineering", "waiting_provider", "resolved"],
  waiting_engineering: ["investigating", "waiting_customer", "waiting_provider", "resolved"],
  waiting_provider: ["investigating", "waiting_customer", "waiting_engineering", "resolved"],
  resolved: ["investigating"],
};

/** How long after resolution the customer can reopen the same request. After that, a new one links back to it. */
export const REOPEN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const priorityValidator = literals(PRIORITIES);

// ── Stage: talking with the assistant, or with Selestial's team ────────────────────────────────

/**
 * "assistant": a conversation with the support assistant that has not been sent to the team. It has no customer
 * status and is not in any queue. "team": a request Selestial's people own. Escalating moves a conversation to
 * "team" once; asking again returns the same request.
 */
export const STAGES = ["assistant", "team"] as const;
export type Stage = (typeof STAGES)[number];
export const stageValidator = literals(STAGES);

// ── What it is about ─────────────────────────────────────────────────────────────────────────────

export const CATEGORIES = ["problem", "question", "billing", "account_access", "feedback"] as const;
export type Category = (typeof CATEGORIES)[number];
export const categoryValidator = literals(CATEGORIES);

export const CATEGORY_WORDS: Record<Category, string> = {
  problem: "Something isn't working",
  question: "Question",
  billing: "Billing",
  account_access: "Account access",
  feedback: "Feedback",
};

/**
 * Product areas a person can pick, in the words they'd use. `agent` names the agent the area belongs to, so a
 * request about the Recruiter reaches Recruiter's records and nothing else.
 */
export const AREAS = [
  "recruiter",
  "sales",
  "dispatch",
  "retention",
  "quality",
  "care",
  "email_connection",
  "phone_texting",
  "imports",
  "services_pricing",
  "clients_properties",
  "cleaners",
  "calendar",
  "agreements",
  "finance",
  "billing_plan",
  "team_access",
  "developer_access",
  "other",
] as const;
export type Area = (typeof AREAS)[number];
export const areaValidator = literals(AREAS);

export const AREA_INFO: Record<Area, { label: string; agent?: "recruiter" | "sales" | "dispatch" | "retention" | "quality" | "customer-care"; category?: Category }> = {
  recruiter: { label: "Recruiter (hiring)", agent: "recruiter" },
  sales: { label: "Sales (inquiries and bookings)", agent: "sales" },
  dispatch: { label: "Dispatch (visits and cleaners)", agent: "dispatch" },
  retention: { label: "Retention", agent: "retention" },
  quality: { label: "Quality", agent: "quality" },
  care: { label: "Care (client requests)", agent: "customer-care" },
  email_connection: { label: "Email connection" },
  phone_texting: { label: "Phone and texting" },
  imports: { label: "Importing records" },
  services_pricing: { label: "Services and pricing" },
  clients_properties: { label: "Clients and properties" },
  cleaners: { label: "Cleaners" },
  calendar: { label: "Calendar" },
  agreements: { label: "Agreements" },
  finance: { label: "Invoices and payments" },
  billing_plan: { label: "My Selestial plan and credits", category: "billing" },
  team_access: { label: "Signing in and team access", category: "account_access" },
  // Settings › Developer access: asking for access to the Selestial API, or help with a connection.
  developer_access: { label: "Developer access and the API" },
  other: { label: "Something else" },
};

/** The category a new request gets from its entry point and area. Staff can change it. */
export function categoryFor(area: Area, entry: "report" | "ask" | "email"): Category {
  return AREA_INFO[area].category ?? (entry === "ask" ? "question" : "problem");
}

/**
 * A new request's priority. Blocking work, or an account that is locked or cannot sign in, starts high; staff
 * raise to urgent. No response time is promised for any of them (no commitment is configured or staffed).
 */
export function initialPriority(input: { blocking: boolean; locked: boolean; category: Category }): Priority {
  if (input.locked) return "high";
  if (input.blocking) return "high";
  if (input.category === "account_access") return "high";
  if (input.category === "feedback") return "low";
  return "normal";
}

// ── Who in a company sees which requests ─────────────────────────────────────────────────────────

/**
 * Request visibility inside a company. The rule is applied on the server in every read (convex/supportRequests.ts
 * `visibleTo`); the browser never decides it.
 *
 *  - Everyone sees the requests they opened.
 *  - The Owner sees every request in the company.
 *  - A Manager sees every request except billing and account-access requests someone else opened: those are the
 *    Owner's business (Managers have no billing authority, brief §16).
 *  - Office sees only their own.
 *
 * Staff-only notes are never part of any of these: they live in their own table that no company function reads
 * (convex/lib/guard.ts `staffOnlyTableViolations`).
 */
export function canSee(viewer: { memberId: string; role: Role }, request: { requesterId: string; category: Category }): boolean {
  if (request.requesterId === viewer.memberId) return true;
  if (viewer.role === "owner") return true;
  if (viewer.role === "manager") return request.category !== "billing" && request.category !== "account_access";
  return false;
}

/** Whether this person may see company-wide requests at all (the "Company" filter in My requests). */
export function seesCompanyRequests(role: Role): boolean {
  return role === "owner" || role === "manager";
}

// ── Messages in a conversation ───────────────────────────────────────────────────────────────────

/**
 * Who wrote a message. Kept apart in storage, in every read and on screen:
 *  - customer: a member of the company, in the app or by email reply;
 *  - assistant: the support assistant (an AI answer, never a resolution);
 *  - staff: a person at Selestial, shown as "Selestial Support" plus their first name;
 *  - system: an automated update (request received, status changed, a check ran).
 * Staff-only notes are not messages; they are `supportNotes`.
 */
export const AUTHORS = ["customer", "assistant", "staff", "system"] as const;
export type Author = (typeof AUTHORS)[number];
export const authorValidator = literals(AUTHORS);

// ── Limits ───────────────────────────────────────────────────────────────────────────────────────

export const LIMITS = {
  subject: 140,
  description: 6000,
  message: 6000,
  note: 6000,
  resolution: 2000,
  page: 300,
  /** Requests one person may open in an hour, and a company in a day. Past it the form says so; nothing is lost. */
  perMemberHour: 10,
  perCompanyDay: 60,
  /** Messages one person may add to conversations in ten minutes. */
  messagesPerTenMinutes: 30,
  /** Linked records on one request. */
  references: 12,
  related: 20,
} as const;

/** A short reference people can read aloud or type: S- and six characters, without look-alike letters. */
export function supportReference(random: Uint8Array): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i += 1) out += alphabet[random[i]! % alphabet.length];
  return `S-${out}`;
}

// ── Records a request is about ───────────────────────────────────────────────────────────────────

/** Tables a request may name. Each is checked to belong to the company before it is kept. */
export const REFERABLE_TABLES = ["incidents", "jobs", "customers", "invoices", "migrations", "applicants"] as const;

/** Where a record named on a request opens in the workspace, or null when it has no page of its own. */
export function referenceHref(ref: { table: string; id: string }): string | null {
  const id = encodeURIComponent(ref.id);
  switch (ref.table) {
    case "jobs":
      return `/app/schedule?open=job:${id}`;
    case "customers":
      return `/app/clients/${id}`;
    case "invoices":
      return `/app/finance?invoice=${id}`;
    case "applicants":
      return `/app/agents/recruiter/applicants?open=${id}`;
    case "migrations":
      return "/app/migration";
    default:
      return null;
  }
}

/**
 * The record a workspace page is about, from its address: what "Report a problem" offers to send along. The
 * label is generic on purpose; the server keeps the reference only if the record is the company's own.
 */
export function referenceFromPage(pathname: string, search: string): { table: string; id: string; label: string } | null {
  const client = /^\/app\/clients\/([a-z0-9]{10,64})(?:\/|$)/i.exec(pathname);
  if (client) return { table: "customers", id: client[1], label: "The client you were viewing" };
  const params = new URLSearchParams(search);
  const open = params.get("open");
  if (pathname === "/app/schedule" && open?.startsWith("job:")) return { table: "jobs", id: open.slice(4), label: "The visit you were viewing" };
  const invoice = params.get("invoice");
  if (pathname === "/app/finance" && invoice) return { table: "invoices", id: invoice, label: "The invoice you were viewing" };
  if (pathname === "/app/agents/recruiter/applicants" && open && /^[a-z0-9]{10,64}$/i.test(open)) return { table: "applicants", id: open, label: "The applicant you were viewing" };
  if (pathname.startsWith("/app/migration")) return null;
  return null;
}
