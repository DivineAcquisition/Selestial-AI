/**
 * Selestial's navigation, defined once.
 *
 * This file is the information architecture: the three departments, the eight agents inside them, each
 * agent's work tabs, and the company-wide destinations around them. The sidebar, breadcrumbs, active
 * highlighting and deep-link handling are all derived from it (see navigation-helpers.ts). Nothing else
 * may keep its own copy of this structure.
 *
 * It is the full plan, not a claim about what is built. Every destination says how available it is, and
 * src/lib/app/navigation.test.ts checks those claims against the pages that actually exist.
 *
 * The document that explains it: docs/foundation/01-navigation.md.
 */

import { SETTINGS_SECTIONS } from "./settings";

// ── Identifiers. Stable, used in URLs and stored state. Display labels are separate and may change. ──

export const DEPARTMENT_IDS = ["growth", "operations", "team"] as const;
export type DepartmentId = (typeof DEPARTMENT_IDS)[number];

export const AGENT_IDS = ["marketing", "prospector", "sales", "retention", "dispatch", "quality", "customer-care", "recruiter"] as const;
export type AgentId = (typeof AGENT_IDS)[number];

/** The agents the Convex backend knows today (convex/lib/statuses.ts). */
export type BackendAgent = "sales" | "recruiter" | "dispatch" | "retention" | "quality" | "customer-care" | "marketing" | "prospector";

export type Role = "owner" | "manager" | "office";

// ── Availability ────────────────────────────────────────────────────────────────────────────────────

/**
 * How available a destination is right now.
 *
 * live: a page exists at the destination's own path and does the job.
 * interim: no page at its own path yet, but an existing page serves it in whole or part. `missing`
 *   says what that page does not yet do. Links go to `servedBy` until the real page exists.
 * planned: not built. `notice` means a page already sits at the path, but it only says what is coming (for an
 * agent: what it will do, and a request for early access). It never presents the thing as working.
 *   A planned destination is never linked as if it worked.
 */
export type Availability = { status: "live" } | { status: "interim"; servedBy: string; missing: string } | { status: "planned"; notice?: true };

export type Destination = {
  /** The destination's own path. For a planned or interim destination this is the proposed route. */
  path: string;
  availability: Availability;
  /**
   * The least role that may open it, for showing or hiding the link. "undecided" means the owner has not
   * said, and it is then shown to the Owner only. This is not authorization: every read and write is
   * checked again in Convex.
   */
  minimumRole: Role | "undecided";
  accessNote?: string;
};

const LIVE: Availability = { status: "live" };
const PLANNED: Availability = { status: "planned" };
/** Not built, with a page that says what it will be (a coming-soon agent). */
const COMING_SOON_PAGE: Availability = { status: "planned", notice: true };

// ── Routes ──────────────────────────────────────────────────────────────────────────────────────────

/** Everything signed-in lives under this prefix. Home is the landing page for every workspace. */
export const APP_ROOT = "/app";
export const LANDING_PATH = APP_ROOT;

/** An agent's overview, and its work tabs beneath it. Two dynamic routes will serve all eight agents. */
export const agentPath = (agent: AgentId) => `${APP_ROOT}/agents/${agent}`;
export const tabPath = (agent: AgentId, tab: string) => `${agentPath(agent)}/${tab}`;

// ── Sidebar layout ──────────────────────────────────────────────────────────────────────────────────

/**
 * The sidebar's sections, top to bottom. The order is fixed. The company-wide shortcuts come before the
 * department tabs, so the tabs sit directly above the agents they choose between (November 21, 2026).
 */
export const SIDEBAR_SECTIONS = ["business", "persistent", "departments", "agents", "shared", "footer"] as const;
export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];

/** A new workspace opens with Operations selected in the sidebar, on the Home page. */
export const DEFAULT_DEPARTMENT: DepartmentId = "operations";

export type Department = { id: DepartmentId; label: string };

/** The three tabs at the top of the sidebar. They are departments, not lifecycle stages. */
export const DEPARTMENTS: readonly Department[] = [
  { id: "growth", label: "Growth" },
  { id: "operations", label: "Operations" },
  { id: "team", label: "Team" },
];

// ── Company-wide items ──────────────────────────────────────────────────────────────────────────────

export type NavItemId = "home" | "approvals" | "calendar" | "inbox" | "chat" | "services" | "customers" | "recurring" | "buildings" | "cleaners" | "agreements" | "knowledge" | "finance" | "workflows" | "reports" | "help" | "referrals" | "settings";

/**
 * A heading in the sidebar that holds several company-wide items. It has no page and no address of its own:
 * each item inside keeps its id, path and access (Library, from December 9, 2026).
 */
export type NavGroupId = "library";
export const NAV_GROUPS: readonly { id: NavGroupId; label: string; purpose: string }[] = [
  { id: "library", label: "Library", purpose: "What the company has written down: Company knowledge, and the agreements it keeps with customers, cleaners and other businesses." },
];

export type NavItem = Destination & {
  id: NavItemId;
  label: string;
  /** persistent, shared and footer are drawn in the sidebar. "home" is reached from Home, not the sidebar, and highlights Home. */
  section: "persistent" | "shared" | "footer" | "home";
  /** The sidebar group the item is listed under. The item keeps its own id, path and access. */
  group?: NavGroupId;
  /** What the destination is for, in a sentence. */
  purpose: string;
  /** Other paths that belong to this destination and highlight it, such as Chat's full history. */
  alsoAt?: readonly string[];
};

/** Visible whichever department is selected. They are company-wide and never filtered by department. */
export const PERSISTENT_ITEMS: readonly NavItem[] = [
  { id: "home", label: "Home", section: "persistent", purpose: "The company-wide operational overview.", path: APP_ROOT, availability: LIVE, minimumRole: "office" },
  {
    id: "approvals",
    label: "Approvals",
    section: "persistent",
    purpose: "Decisions from every department, in one queue.",
    path: `${APP_ROOT}/approvals`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Owners and Managers decide approvals. Office sees only the tasks handed to a person.",
  },
  {
    // Directly under Approvals, by the owner's decision of November 23, 2026 (docs/calendar/00-architecture.md).
    id: "calendar",
    label: "Calendar",
    section: "persistent",
    purpose: "The company's whole schedule in one place: visits and who is on them, interviews, walkthroughs, inspections, training, meetings, time off and due dates.",
    path: `${APP_ROOT}/calendar`,
    availability: LIVE,
    minimumRole: "office",
    accessNote:
      "Everyone sees visits and their crews. Interviews, walkthroughs, inspections, training, meetings and members' time are for Owners and Managers. Calendar shows the same records as Dispatch › Schedule, Recruiter › Interviews and the rest; it keeps no copy of its own.",
  },
  {
    id: "inbox",
    label: "Inbox",
    section: "persistent",
    purpose: "Customer and cleaner communications. Conversations with AI agents are not here.",
    path: `${APP_ROOT}/inbox`,
    availability: LIVE,
    minimumRole: "office",
  },
  {
    // Next to Inbox from December 9, 2026 (the owner's proposal): company-wide, whichever department is selected.
    id: "chat",
    label: "Chat",
    section: "persistent",
    purpose: "Every conversation with Selestial AI and with each agent: start one, go on with one, and read what agents did on their own.",
    path: `${APP_ROOT}/chat`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Each chat is private to the person who started it. What chat may change is checked in Convex against that person's role and each agent's authority.",
    alsoAt: [`${APP_ROOT}/chats`, `${APP_ROOT}/agents/chat`],
  },
];

/**
 * Company-wide records and results, below the agents. They are the same records the agent workspaces
 * read: an agent tab is a view over these, never a second copy.
 */
export const SHARED_ITEMS: readonly NavItem[] = [
  {
    id: "services",
    label: "Services",
    section: "shared",
    purpose: "The services the company sells, how each is priced, what it earns, and every change to them, reviewed before it goes live.",
    path: `${APP_ROOT}/services`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Everyone reads the catalog. Owners and Managers draft and submit changes. Only the Owner approves and publishes, and only the Owner sees costs and profitability. Not Selestial's own plans or credits, which are under Settings › Plan & usage.",
  },
  {
    id: "customers",
    label: "Clients",
    section: "shared",
    purpose: "The company's clients, their properties, the services they have, and everything about each relationship.",
    path: `${APP_ROOT}/clients`,
    alsoAt: [`${APP_ROOT}/customers`],
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Everyone reads and adds clients. Access instructions and private notes are for Owners and Managers. Archiving is the Owner's or a Manager's. Billing is the Owner's, as in Revenue.",
  },
  {
    // Right after Clients (the owner's brief of January 2, 2027). Shown only where Convex says it is on for the company.
    id: "recurring",
    label: "Recurring",
    section: "shared",
    purpose: "Every repeating client in one place: their plans, the visits coming up, what they owe and what needs someone today.",
    path: `${APP_ROOT}/recurring`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Everyone reads plans and visits. Owners and Managers start and change plans. Money is for the Owner and whoever they gave Revenue to. The switches are the Owner's (docs/recurring/00-architecture.md).",
  },
  {
    id: "buildings",
    label: "Buildings",
    section: "shared",
    purpose: "Offices and commercial sites under recurring service: who is on each shift this week, the places still open, and who answers for each building.",
    path: `${APP_ROOT}/buildings`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Everyone reads the week and each shift's steps. Owners and Managers say yes, ask someone and change crews (docs/commercial/04-pages.md). A plan without building crews says so on the page.",
  },
  {
    id: "cleaners",
    label: "Cleaners",
    section: "shared",
    purpose: "The workforce and the ongoing relationship with each person: who is ready, who is free, who needs attention, and why.",
    path: `${APP_ROOT}/cleaners`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Everyone reads the directory and profiles. Owners and Managers add, import and change records and request personnel changes. Pay is the Owner's alone, and documents are shown to whoever reviews them (docs/cleaners/00-architecture.md).",
  },
  {
    id: "knowledge",
    label: "Knowledge",
    section: "shared",
    group: "library",
    purpose: "What Selestial knows about how this company works: policies, procedures, service standards and answers, approved by a person and used by Chat and every agent with a citation.",
    path: `${APP_ROOT}/knowledge`,
    availability: LIVE,
    minimumRole: "office",
    accessNote:
      "Everyone reads what their role allows and drafts entries. Owners and Managers approve, send back and archive, and only they add sources such as uploads and Google Drive. Owner-only entries stay the Owner's. Product help is under Help & Support, not here (docs/knowledge/00-architecture.md).",
  },
  {
    id: "agreements",
    label: "Agreements",
    section: "shared",
    group: "library",
    purpose: "The company's own customer, workforce and business agreements: build them with Selestial, start from a template or upload one, review, send for signature and keep them through renewal.",
    path: `${APP_ROOT}/agreements`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Customer documents are open to everyone who works customers. Workforce documents are the Owner's and Managers', and pay or classification documents are the Owner's alone. Selestial's own terms are under Settings › My account & security › Selestial terms.",
  },
  {
    // Shown as Revenue from December 8, 2026 (the owner's decision). The id, the /app/finance address and the
    // "finance" access area are unchanged, so links and permissions keep working.
    id: "finance",
    label: "Revenue",
    section: "shared",
    purpose: "The cleaning company's own money: customer payments, balances, cleaner pay. Not Selestial's subscription.",
    path: `${APP_ROOT}/finance`,
    availability: LIVE,
    minimumRole: "owner",
    accessNote: "The Owner, and from December 31, 2026 anyone the Owner gives Revenue to by name, such as a Bookkeeper: they read it, prepare drafts and record payments and expenses. Sending, refunds, setup and cleaner pay stay the Owner's. Invoices, payments, credits, refunds, Team Pay and Expenses are built; Profitability is shown as not built yet.",
  },
  {
    // Takes the place "Move to Selestial" had, right after Revenue (the owner's decision, December 21, 2026). Moving
    // records in is now Settings › Import & Migration; its address, /app/migration, did not change.
    id: "workflows",
    label: "Workflows",
    section: "shared",
    purpose: "Everything your agents do on their own, in one place: find, build, test, publish and watch every workflow.",
    path: `${APP_ROOT}/workflows`,
    availability: LIVE,
    minimumRole: "manager",
    accessNote: "Owners and Managers, and anyone the Owner gave a workflow permission. What each person may draft, test, publish or stop is the Owner's choice, checked in Convex (docs/workflows/16-workspace-build.md).",
  },
];

/**
 * Destinations reached from Home rather than the sidebar. Reports was folded into Home on December 9, 2026 (the
 * owner's proposal), and became Performance on December 18, 2026 (docs/performance/00-architecture.md): Home's
 * Today / Performance switch and its "This week" both open it. It keeps its id, its address and who may open it,
 * and it is still not a sidebar destination.
 */
export const HOME_ITEMS: readonly NavItem[] = [
  {
    id: "reports",
    label: "Performance",
    section: "home",
    purpose: "Revenue, sales, retention, capacity and agent outcomes, from the same calculations as Home.",
    path: `${APP_ROOT}/reports`,
    availability: LIVE,
    minimumRole: "office",
  },
];

/**
 * The footer: Help & Support, then Settings. Help opens a panel beside the page (docs/support/00-architecture.md);
 * its path is the full-size workspace. Business rules, agent permissions, integrations, notifications and
 * platform billing live inside Settings.
 */
export const FOOTER_ITEMS: readonly NavItem[] = [
  {
    id: "help",
    label: "Help & Support",
    section: "footer",
    purpose: "Get answers, report a problem to Selestial's team, follow setup guides and see every support request and its replies.",
    path: `${APP_ROOT}/help`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Everyone sees their own requests. The Owner sees the company's; a Manager sees them except billing and access requests others opened.",
  },
  {
    id: "referrals",
    label: "Refer & earn",
    section: "footer",
    purpose: "Your own Selestial Partners referral link, the businesses you referred, your commissions and cash payouts. Personal to you, not your company.",
    path: `${APP_ROOT}/referrals`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Each person sees only their own partner account; teammates never see each other's earnings.",
  },
  {
    id: "settings",
    label: "Settings",
    section: "footer",
    purpose: "Company profile, office team, agent permissions, email and texting, connected apps, Selestial's own plan, and each person's account and notifications.",
    path: `${APP_ROOT}/settings`,
    availability: LIVE,
    minimumRole: "office",
    accessNote: "Anyone in the company can read it. Only the Owner changes company details, people, authority and billing.",
  },
];

export const NAV_ITEMS: readonly NavItem[] = [...PERSISTENT_ITEMS, ...SHARED_ITEMS, ...HOME_ITEMS, ...FOOTER_ITEMS];

/** Pages inside Settings. They have no sidebar entry: Settings links to them. They are derived from the settings catalog (settings.ts), the one place they are defined. */
export const SETTINGS_PAGES: readonly { path: string; label: string; purpose: string }[] = SETTINGS_SECTIONS.map(({ path, label, purpose }) => ({ path, label, purpose }));

/** The agent runtime's run log, and what agents did together. Reached from Home's activity, Settings › Agent permissions, a chat, a record and a runtime proposal in Approvals. No navigation entry of their own. */
export const AGENT_RUN_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agents/runs`, label: "Agent runs", purpose: "Every agent run, newest first: which agent, what started it, what it did and what it cost." },
  { path: `${APP_ROOT}/agents/conversations`, label: "Agent conversations", purpose: "What agents asked each other, what they checked and answered, and who owes the next step. Each person sees their own chats' conversations; Owners and Managers also see the ones no chat started." },
  { path: `${APP_ROOT}/agents/runs/[runId]`, label: "Agent run", purpose: "One run step by step: each model turn and tool call, the permission gate's decision and why." },
];

/** One workflow, open in the builder. Reached from Workflows, a chat that drafted it, and an agent's Playbook. */
export const WORKFLOW_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/workflows/[workflowId]`, label: "Workflow", purpose: "One workflow on the canvas: its steps, rules, messages, tests, revisions and the work running under it." },
];

/** Pages inside Recurring. The first four are its parts beside the overview; the rest are reached from them. */
export const RECURRING_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/recurring/plans`, label: "Plans", purpose: "Every repeating plan, one line each, with the one picked open beside the list: what was agreed, its visits, its money and its history." },
  { path: `${APP_ROOT}/recurring/visits`, label: "Visits", purpose: "Visits to repeating clients by day, the same ones as Calendar and Dispatch, and the days a plan couldn't book." },
  { path: `${APP_ROOT}/recurring/billing`, label: "Billing", purpose: "Repeating clients' bills over Revenue's own invoices, and a check that each agrees with its payments. The Owner, and whoever they gave Revenue to." },
  { path: `${APP_ROOT}/recurring/memberships`, label: "Memberships", purpose: "What the company offers as a monthly membership, its versions, and who has each." },
  { path: `${APP_ROOT}/recurring/new`, label: "New plan", purpose: "A plan set up in four saved steps, and started once as it was reviewed." },
  { path: `${APP_ROOT}/recurring/settings`, label: "Settings", purpose: "What may run for the company's repeating clients, each its own switch. The Owner's." },
];

/** The guided move from other software. Reached from Settings › Import & Migration, setup, search and the empty Clients, Cleaners and Services lists. */
export const MIGRATION_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/migration`, label: "Move to Selestial", purpose: "Move clients, properties, services and upcoming work in: export guides, upload, review every record, then import. Imported work is held until the Owner releases it." },
];

/** Objectives: what the Owner asked Selestial to accomplish. Reached from Today, the plan cards and the agent pages that show an objective; no sidebar entry of their own. */
export const OBJECTIVE_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/objectives`, label: "Objectives", purpose: "Every objective the company set: what it is for, where it stands against its measure, and what waits on a person." },
  { path: `${APP_ROOT}/objectives/[objectiveId]`, label: "Objective", purpose: "One objective: its plan, the checkpoints it is measured by, the work done toward it and what is still open." },
];

/** Pages inside Settings › Connected apps, reached from their card there. They have no navigation entry of their own. */
export const INTEGRATION_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/settings/connected-apps/quickbooks`, label: "QuickBooks Online", purpose: "Connect the company's QuickBooks Online company, check the connection, reconnect or disconnect it." },
  { path: `${APP_ROOT}/settings/connected-apps/highlevel`, label: "HighLevel", purpose: "Connect the company's HighLevel account: install, check what it allows, choose the agents and history, turn it on, and review contacts that matched no one." },
  { path: `${APP_ROOT}/settings/connected-apps/google-sheets`, label: "Google Sheets", purpose: "Connect Google Sheets, choose a spreadsheet and worksheet, preview its rows, map fields and confirm a one-time reviewed import." },
  { path: `${APP_ROOT}/settings/connected-apps/quo`, label: "Quo", purpose: "Connect the company's own Quo (formerly OpenPhone) account: numbers, agents, the test text and recovery." },
];

/** Pages inside Company knowledge. Needs review, Agent usage, Sources and Decision review are its navigation; the rest are reached from them. They have no sidebar entry of their own. */
export const KNOWLEDGE_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/knowledge/review`, label: "Needs review", purpose: "New entries and changes to approve, sources that went away, conflicts, unanswered questions and Playbook differences." },
  { path: `${APP_ROOT}/knowledge/usage`, label: "Agent usage", purpose: "Which approved entries Chat and each agent cited, and where they found nothing to use." },
  { path: `${APP_ROOT}/knowledge/sources`, label: "Sources", purpose: "Uploads, pasted text, Google Drive files and web pages, with what was read from each. Owners and Managers." },
  { path: `${APP_ROOT}/knowledge/sources/[id]`, label: "Source", purpose: "One source: what was read, the go-ahead for AI reading, drafting entries from it, and removing it." },
  { path: `${APP_ROOT}/knowledge/decisions`, label: "Decision review", purpose: "The Sales agent's quote reminders as they were decided, what each came to, a replay that sends nothing, corrections for review, and history brought in for measuring. Owners and Managers." },
  { path: `${APP_ROOT}/knowledge/test`, label: "Test what Selestial knows", purpose: "Ask as Chat or an agent would be asked and see the answer from approved knowledge, with its sources; keep questions to re-check after changes." },
  { path: `${APP_ROOT}/knowledge/new`, label: "Teach Selestial", purpose: "Every way to add knowledge: write, Chat, upload, paste, Google Drive, a web page, templates, and voice notes (not read yet)." },
  { path: `${APP_ROOT}/knowledge/[id]`, label: "Entry", purpose: "One entry: its approved words, the draft being worked on, who uses it, where it applies, its source and its versions." },
];

/** The views inside Settings › Developer access beyond its Overview, reached from its tabs. */
export const DEVELOPER_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/settings/developers/keys`, label: "API keys", purpose: "Create, rotate and revoke the keys each connection uses, and see when each was last used." },
  { path: `${APP_ROOT}/settings/developers/webhooks`, label: "Webhooks", purpose: "Endpoints that hear about records a connection sent: their events, signing secrets, test events and delivery history." },
  { path: `${APP_ROOT}/settings/developers/usage`, label: "Usage & logs", purpose: "API requests in the last seven days, why any were refused, and the records the API created." },
];

/** Pages inside Agreements. The first six are its navigation; the rest are reached from them. They have no sidebar entry of their own. */
export const AGREEMENT_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agreements/all`, label: "Every agreement", purpose: "Every agreement the person may read, searchable and filterable." },
  { path: `${APP_ROOT}/agreements/templates`, label: "Templates", purpose: "Selestial's starting texts and the company's own approved templates." },
  { path: `${APP_ROOT}/agreements/templates/[id]`, label: "Template", purpose: "One company template: its clauses, versions, review and defaults." },
  { path: `${APP_ROOT}/agreements/awaiting-signatures`, label: "Out to sign", purpose: "Documents out for signature, with each signer's status." },
  { path: `${APP_ROOT}/agreements/renewals`, label: "Ending or renewing", purpose: "Agreements approaching renewal or expiry, and amendments in progress." },
  { path: `${APP_ROOT}/agreements/archive`, label: "Put away", purpose: "Agreements set aside. They are kept, not deleted." },
  { path: `${APP_ROOT}/agreements/new`, label: "New agreement", purpose: "Start one for a client or a cleaner, have Selestial write it, or bring one in." },
  { path: `${APP_ROOT}/agreements/[id]`, label: "Agreement", purpose: "One agreement: where it is, what to press next, its paper, and its answers, signers, dates, notes and history." },
];

/** Which Sales tab the shared workspace belongs to, by what the draft is for. */
export const SALES_WORKSPACE_TAB = { booking: "internal-booking", proposal: "quotes-proposals" } as const;

/** Pages inside Services. The first four are its tabs; the rest are reached from them. They have no sidebar entry of their own. */
/** Company setup: a full-screen guided start for the Owner, outside the sidebar. Reached at company creation and from Home. */
export const SETUP_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/setup`, label: "Set up your company", purpose: "The Owner chooses one outcome, confirms a few essentials, adds only the context that outcome needs, builds the workspace with one action, and reviews the first useful result before opening the workspace." },
  { path: `${APP_ROOT}/setup/business`, label: "Your business setup", purpose: "What Selestial prepared from the Owner's answers: service drafts with suggested prices, booking forms, agreements and job standards, each with its status, what is missing and the next step. The answers it used can be changed here." },
  { path: `${APP_ROOT}/setup/launch`, label: "Review and launch", purpose: "The Owner sees every price, page, agreement, workflow, email and draft that would go live, says what Selestial may do and approves once. Afterwards: the links to send, what is ready, what waits and for whom, and a way to try one part again or take it all back." },
  { path: `${APP_ROOT}/setup/launch/staffing`, label: "Seven-day staffing plan", purpose: "The cleaner-hours the week needs, the hours cleaners said they have, visits nobody has accepted, and what is short." },
  { path: `${APP_ROOT}/setup/launch/repeat-business`, label: "Repeat-business sequences", purpose: "The three Retention sequences: who each is for now, its editable messages and timing, when it stops and whether it is running." },
  { path: `${APP_ROOT}/recruiter-start`, label: "Start Recruiter", purpose: "An Owner arriving from a booked demo's confirmation page links the booking to the company, then sees whether the $39 introductory Recruiter month is available, being paid or active, pays through the same purchase as Plan & Usage, and goes on to Recruiter's hiring setup." },
  { path: `${APP_ROOT}/founding-partner`, label: "Founding Partner", purpose: "An Owner arriving from a Founding Partner invitation activates complimentary Operate for the company, then sees when it started and when it ends." },
  { path: `${APP_ROOT}/founding`, label: "Founding Access", purpose: "An Owner arriving from the Founding Access page links their claim to the company, sees whether founding access is claimed, processing, ready to pay or needs attention, and pays through the same purchase as Plan & Usage." },
  { path: `${APP_ROOT}/first-work`, label: "Your first work", purpose: "Where setup lands: what is prepared, what waits for a decision, what agents sent, and one next step." },
  { path: `${APP_ROOT}/texting`, label: "Set up business texting", purpose: "The Owner gets the company its own number and texting registration, step by step, and follows it to ready. Opened from settings, agent pages and setup." },
];

/** Inside Help & Support. The setup guides (migration tutorials among them) are a tab of /app/help. */
export const HELP_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/help/requests/[id]`, label: "Support request", purpose: "One request to Selestial Support: what was reported, every reply, its files and its status. Opened from My requests, from an email and from an issue." },
];

/**
 * Pages inside Sales that are not tabs: the booking and proposal workspace and its entry point. One
 * workspace serves both kinds of work, so the address alone does not say which tab it belongs to: a booking
 * draft belongs to Internal Booking and a proposal draft to Quotes & Proposals (SALES_WORKSPACE_TAB), and
 * the page tells the sidebar which (navigation-helpers.ts, `owner`).
 */
export const SALES_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agents/sales/new`, label: "New booking or proposal", purpose: "Starts a workspace draft from Internal Booking, Quotes & Proposals, a customer, Calendar or Dispatch, with what they know filled in." },
  { path: `${APP_ROOT}/agents/sales/book/[draftId]`, label: "Booking workspace", purpose: "Book one-time or recurring service (under Internal Booking), or prepare a commercial, office or short-term rental proposal (under Quotes & Proposals)." },
  { path: `${APP_ROOT}/agents/sales/bid`, label: "Continue your bid", purpose: "A bid worked out on the public calculator, shown to confirm before it becomes a proposal draft." },
  { path: `${APP_ROOT}/agents/sales/setups/[setupId]`, label: "Service setup", purpose: "After a proposal is accepted: the agreement, billing, and each site's access and start." },
  { path: `${APP_ROOT}/agents/sales/plans/[planId]`, label: "Recurring plan", purpose: "One recurring plan: upcoming visits, staffing, billing, agreement, exceptions and history, and changes to a visit or the series." },
];

export const SERVICES_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/services/studio`, label: "Compare example jobs", purpose: "Test example jobs against live or draft services: price, time, crew, costs and what remains." },
  { path: `${APP_ROOT}/services/research`, label: "Market research", purpose: "Research briefs: what was found, what is comparable, what is uncertain, with every source." },
  { path: `${APP_ROOT}/services/research/[id]`, label: "Research brief", purpose: "One brief, its findings labeled by kind, and its sources." },
  { path: `${APP_ROOT}/services/changes`, label: "Review history", purpose: "Every change waiting for review, scheduled or published, and the history of each service." },
  { path: `${APP_ROOT}/services/changes/[id]`, label: "Change", purpose: "One change: what it changes, prices before and after, evidence, specialists' checks, approval." },
  { path: `${APP_ROOT}/services/new`, label: "New service", purpose: "Describe a service to Selestial, use a template, import prices, or create one manually." },
  { path: `${APP_ROOT}/services/review`, label: "Review services", purpose: "Several drafts reviewed together, each published or submitted on its own for the version shown." },
  { path: `${APP_ROOT}/services/setup`, label: "Pricing setup", purpose: "What the company told setup: areas, team, costs, margin and strategy." },
  { path: `${APP_ROOT}/services/imports/[id]`, label: "Import review", purpose: "Rows read from a spreadsheet or pasted text, each reviewed before it becomes a draft." },
  { path: `${APP_ROOT}/services/[id]`, label: "Service", purpose: "One service: how it runs, a page for each part of it (price, included, extras, team, booking, own prices, costs, history), and the change that waits for a yes." },
];

/** Pages inside Finance, reached from it. They have no sidebar entry of their own. */
export const FINANCE_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/finance/setup`, label: "Payments setup", purpose: "The company's own Stripe account, its invoice settings (tax, terms, numbering), pay tiers, tips and expense categories." },
];

/** Pages inside Sales › Booking Forms. The list links to each experience's builder. */
export const BOOKING_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agents/sales/booking-forms/[id]`, label: "Booking form", purpose: "One booking form: its live preview, its words, look and behavior, test bookings, versions and publishing." },
];

/** Pages inside Recruiter's Application forms. Application forms lists them. */
export const RECRUITER_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agents/recruiter/staffing`, label: "Staffing requests", purpose: "What Dispatch asked Recruiter for when nobody could cover a visit: who is already in the hiring pipeline, what each still needs before they could work, and availability outreach for a person to approve. Nothing is sent, hired or made assignable from here." },
  { path: `${APP_ROOT}/agents/recruiter/setup`, label: "Set up with Recruiter", purpose: "Talk to Recruiter beside a live preview of the real hiring role, application, messages and controls: answer short questions, edit directly, see what changed, and publish deliberately. Also where the setup is maintained afterward." },
  { path: `${APP_ROOT}/agents/recruiter/forms/[id]`, label: "Application form", purpose: "One application form: its sections and questions, look, words and invitation email, a live preview, versions, publishing, and how to share it." },
];

/** Pages inside Marketing that are not tabs: its home and Campaigns link to each. */
export const MARKETING_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agents/marketing/campaigns/[campaignId]`, label: "Campaign", purpose: "One campaign: its seven stages, Marketing's drafts as they run, versions, approval, the launch package the Owner uses to launch it by hand, the launch record and its results." },
  { path: `${APP_ROOT}/agents/marketing/launch`, label: "Launch ads", purpose: "What work the Owner wants more of, in their words, and earlier launches to carry on or run again (docs/marketing/07-launch.md)." },
  { path: `${APP_ROOT}/agents/marketing/launch/[launchId]`, label: "Launch", purpose: "One launch across Google and Meta: the plan, the ads, the Owner's approval and separate permission to spend, then what is running, what it led to, and stopping it." },
];

/** Pages inside Prospector that are not tabs: its Overview links to each (docs/prospector/05-campaigns.md). */
export const PROSPECTOR_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/agents/prospector/campaigns/[id]`, label: "Campaign", purpose: "One campaign: who, which businesses, the ask and the schedule while it is set up; then its status, sender, today's allowance, the next send, results and Pause." },
  { path: `${APP_ROOT}/agents/prospector/guide`, label: "How a campaign works", purpose: "A made-up campaign to look at, the steps from the first search to a booked walkthrough, and what Prospector never does." },
];

/** Pages inside Cleaners. They have no sidebar entry of their own: the directory links to them. */
export const CLEANER_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/cleaners/[id]/[[...section]]`, label: "Cleaner", purpose: "One person's profile, each section at its own address: overview, availability and jobs, onboarding and documents, skills and equipment, performance and coaching, pay, and activity." },
  { path: `${APP_ROOT}/cleaners/import`, label: "Import cleaners", purpose: "Bring in a list, with every row reviewed for duplicates before anything is written." },
  { path: `${APP_ROOT}/cleaners/onboarding`, label: "Onboarding", purpose: "Progress: everyone onboarding, grouped by who acts next, and whether an open item holds up all work, one kind of job or only pay. Setup: one draft of every step's content and rule, previewed as the worker sees it, reviewed and published once." },
  { path: `${APP_ROOT}/cleaners/onboarding/setup`, label: "Onboarding setup", purpose: "The earlier address of the setup editor. Opens Onboarding on Setup, and ?step= on that step." },
  { path: `${APP_ROOT}/cleaners/onboarding/checklist`, label: "Live checklist", purpose: "The rules in force today, changed immediately, for rare corrections. Future hires are changed through Setup instead." },
  { path: `${APP_ROOT}/cleaners/crews`, label: "Crews", purpose: "Permanent crews with a lead, the team for each upcoming job, and a crew builder that checks each person for one job." },
  { path: `${APP_ROOT}/cleaners/subcontractors`, label: "Subcontractor companies", purpose: "Companies that supply their own cleaners: their contact, their workers, and the contact's access to their own workers." },
];

/** Pages inside Clients. The directory links to them. */
export const CLIENT_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/clients/[id]/[[...section]]`, label: "Client", purpose: "One client: their year and what's next, then Visits, Plan, Messages, Papers, Money, Home (each place at its own address) and Details. Someone who isn't a client yet opens on their offer and whose move it is." },
  { path: `${APP_ROOT}/clients/all`, label: "Everyone", purpose: "Every client the person may see as one list, searchable and filterable. Owners and Managers can give several to someone at once." },
  { path: `${APP_ROOT}/clients/new`, label: "New client", purpose: "Add a client: who they are, how to reach them and where they're cleaned, with anyone who looks like them shown before saving." },
  { path: `${APP_ROOT}/clients/contracts`, label: "Contracts", purpose: "Service contracts with commercial clients, the ones ending soonest first: their sites, how they are billed (for the Owner) and what was decided about renewing." },
  { path: `${APP_ROOT}/clients/supplies`, label: "Supplies and work orders", purpose: "Expand, once released: what is kept at each commercial site and in the storeroom, what is low, and what has been asked for." },
  { path: `${APP_ROOT}/clients/portfolio`, label: "Portfolio", purpose: "Expand, once released, for the Owner: commercial sites beside each other by client, site or city for a month." },
];

/** Pages that belong to Chat: one conversation of each kind, an agent's shared updates, and the addresses Chat had before. They have no sidebar entry of their own. */
export const CHAT_PAGES: readonly { path: string; label: string; purpose: string }[] = [
  { path: `${APP_ROOT}/chat/[id]`, label: "Chat", purpose: "One conversation with Selestial AI, with its drafts and actions." },
  { path: `${APP_ROOT}/chat/agent/[id]`, label: "Chat with an agent", purpose: "One private conversation with an agent: it looks things up and acts within your permissions, shows its steps, and asks for approval inline." },
  { path: `${APP_ROOT}/chat/updates/[agent]`, label: "Shared updates", purpose: "What one agent did or asked on its own, read by the people who may use it." },
  { path: `${APP_ROOT}/chats`, label: "All chats (moved)", purpose: "Opens Chat with its list of conversations." },
  { path: `${APP_ROOT}/agents/chat`, label: "Agent chat (moved)", purpose: "Opens the same agent, conversation or words in Chat." },
];

// ── Agents and their work tabs ──────────────────────────────────────────────────────────────────────

export type WorkTab = Destination & {
  /** Unique within its agent. Used as the last URL segment. */
  id: string;
  label: string;
};

export type AgentNav = {
  id: AgentId;
  label: string;
  department: DepartmentId;
  /** What this agent owns, in one sentence. Ownership must not overlap another agent's. */
  responsibility: string;
  /** A short description shown beside the agent's name (the sidebar's tooltip and its page header), when the owner gave one. */
  description?: string;
  /** The backend's id for this agent, when the backend has one. Null means it exists only in this plan. */
  backendAgent: BackendAgent | null;
  /**
   * built: at least one workflow runs. planned: nothing runs. This must match the backend's catalog
   * (convex/lib/departments.ts); the test checks it.
   */
  workflow: "built" | "planned";
  /** The page the agent's name opens. */
  overview: Destination;
  /** The nested work tabs, in order. The agent's rules are always last and always labelled "Playbook" (December 5, 2026), whatever its address. Chat is never a tab. */
  tabs: readonly WorkTab[];
};

type TabSpec = [id: string, label: string, availability?: Availability];

function agent(spec: { id: AgentId; label: string; department: DepartmentId; responsibility: string; description?: string; backendAgent: BackendAgent | null; workflow?: "built"; overview?: Availability; tabs: TabSpec[] }): AgentNav {
  return {
    id: spec.id,
    label: spec.label,
    department: spec.department,
    responsibility: spec.responsibility,
    ...(spec.description ? { description: spec.description } : {}),
    backendAgent: spec.backendAgent,
    workflow: spec.workflow ?? "planned",
    // An agent with no workflow yet still has a page: what it will do, and a request for early access.
    overview: { path: agentPath(spec.id), availability: spec.overview ?? (spec.workflow === "built" ? PLANNED : COMING_SOON_PAGE), minimumRole: "office" },
    tabs: spec.tabs.map(([id, label, availability]) => ({ id, label, path: tabPath(spec.id, id), availability: availability ?? PLANNED, minimumRole: "office" })),
  };
}

/**
 * The eight agents, in sidebar order within each department. Names, order and tabs are the owner's. The
 * departments need not have equal numbers: Team is Recruiter, with the shared Cleaners workspace.
 *
 * Team Coordinator was retired on November 22, 2026 (docs/foundation/01-navigation.md). Recruiter gets a
 * person ready for work; Dispatch decides whether they can take a specific visit and coordinates it; the
 * Cleaners workspace holds the shared record. Its old pages lead to Recruiter and Dispatch.
 *
 * Names that are close on purpose and must stay distinct:
 * - Every agent's rules tab reads "Playbook" and is at the agent's /playbook (January 1, 2027). The page heading names
 *   the agent. What each thing is called: docs/glossary.md.
 * - Offers & Agreements (Recruiter) is about hiring. Offers & Coverage (Dispatch) is about job assignments.
 */
export const AGENTS: readonly AgentNav[] = [
  // Growth
  agent({
    id: "marketing",
    label: "Marketing",
    department: "growth",
    responsibility: "Prepares campaigns and content that create demand the company can profitably serve. The Owner launches them.",
    backendAgent: "marketing",
    workflow: "built",
    overview: LIVE,
    // Released December 5, 2026 (docs/marketing/00-architecture.md): Overview, Campaigns, Creative Studio, Results and
    // Playbook. Promotions are a campaign's offer, Lead Sources and Performance are Results, and the
    // playbook is the Playbook tab. Old addresses redirect. Creative Studio keeps the content-creative address.
    tabs: [
      ["campaigns", "Campaigns", LIVE],
      ["content-creative", "Creative Studio", LIVE],
      ["results", "Results", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),
  agent({
    id: "prospector",
    label: "Prospector",
    department: "growth",
    // The owner's name and description (December 7, 2026). Prospector finds and opens commercial conversations; Sales
    // owns them once the interest is qualified (docs/prospector/01-decisions.md).
    description: "Your AI commercial acquisition agent",
    responsibility: "Finds suitable commercial accounts, writes to the people who buy cleaning, lists who to call and visit, and hands qualified interest to Sales.",
    backendAgent: "prospector",
    // Released December 17, 2026 (docs/prospector/04-launch.md).
    workflow: "built",
    overview: LIVE,
    tabs: [
      ["accounts", "Accounts", LIVE],
      ["conversations", "Conversations", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),
  agent({
    id: "sales",
    label: "Sales",
    department: "growth",
    responsibility: "Turns inquiries into confirmed bookings.",
    backendAgent: "sales",
    workflow: "built",
    overview: LIVE,
    tabs: [
      ["pipeline", "Pipeline", LIVE],
      // Its own tab from November 24, 2026: starting and resuming bookings is separate from reviewing quotes
      // and preparing proposals. Both open the same workspace (SALES_PAGES), which says which tab it belongs to.
      ["internal-booking", "Internal Booking", LIVE],
      ["quotes-proposals", "Quotes & Proposals", LIVE],
      ["follow-ups", "Follow-ups", LIVE],
      // Texts and emails only.
      ["conversations", "Conversations", LIVE],
      ["booking-forms", "Booking Forms", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),
  agent({
    id: "retention",
    label: "Retention",
    department: "growth",
    responsibility: "Notices when a customer relationship needs attention, coordinates the response, and verifies what happened afterward.",
    backendAgent: "retention",
    workflow: "built",
    overview: LIVE,
    // The owner's structure of November 18, 2026: the work is organised by what it does for the relationship.
    tabs: [
      ["needs-attention", "Needs Attention", LIVE],
      ["recovery", "Recovery", LIVE],
      ["continuity-renewals", "Continuity & Renewals", LIVE],
      ["re-engagement", "Re-engagement", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),

  // Operations
  agent({
    id: "dispatch",
    label: "Dispatch",
    department: "operations",
    responsibility: "Visit eligibility, assignments, coverage, and service coordination.",
    backendAgent: "dispatch",
    workflow: "built",
    overview: LIVE,
    tabs: [
      ["dispatch-board", "Dispatch Board", LIVE],
      ["schedule", "Schedule", LIVE],
      ["offers-coverage", "Offers & Coverage", LIVE],
      ["live-jobs", "Live Jobs", LIVE],
      ["action-links", "Action Links", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),
  agent({
    id: "quality",
    label: "Quality",
    department: "operations",
    responsibility: "Reviews service evidence, investigates issues, and coordinates corrective work.",
    backendAgent: "quality",
    workflow: "built",
    overview: LIVE,
    // Built November 22, 2026 (docs/quality/00-architecture.md): the work is organised by what Quality does.
    tabs: [
      ["reviews", "Reviews", LIVE],
      ["cases", "Cases", LIVE],
      ["corrections", "Corrections", LIVE],
      ["standards", "Standards", LIVE],
      ["insights", "Insights", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),
  agent({
    id: "customer-care",
    // Shown as Care from November 25, 2026 (docs/care/00-architecture.md). The id is unchanged.
    label: "Care",
    department: "operations",
    responsibility: "Understands each client request, coordinates the action needed with the agent that owns it, and keeps the client informed until it is resolved.",
    backendAgent: "customer-care",
    workflow: "built",
    overview: LIVE,
    // The owner's structure of November 25, 2026: Overview (the agent's page), then its work. The shared Inbox stays the
    // conversations' home; Requests is a view over them and their records, never a second inbox.
    tabs: [
      ["requests", "Requests", LIVE],
      ["follow-ups", "Follow-ups", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),

  // Team
  agent({
    id: "recruiter",
    label: "Recruiter",
    department: "team",
    responsibility: "Applications, hiring, onboarding, and readiness.",
    backendAgent: "recruiter",
    workflow: "built",
    overview: LIVE,
    // Five tabs (November 26, 2026): Overview, Applicants, Interviews, Application forms, Playbook.
    // Screening, offers and onboarding are views of Applicants; roles and the hiring rules are in the Playbook.
    // Old addresses redirect.
    tabs: [
      ["applicants", "Applicants", LIVE],
      ["interviews", "Interviews", LIVE],
      ["forms", "Application forms", LIVE],
      ["playbook", "Playbook", LIVE],
    ],
  }),
];

// ── Routes that exist today and are not a destination's own path ────────────────────────────────────

/**
 * Pages built before this structure. They keep working. Each says what replaces it, so it can be moved
 * or redirected on purpose when the new sidebar is built, and so no page is left unaccounted for.
 */
export const EXISTING_ROUTES: readonly { pattern: string; today: string; becomes: string }[] = [
  // One name per feature (January 1, 2027, docs/glossary.md). Sent on before a page is opened: lib/app/moved-pages.ts.
  { pattern: `${APP_ROOT}/settings/integrations/[[...app]]`, today: "Redirects to the same place in Settings › Connected apps.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/recruiter/hiring-setup`, today: "Redirects to Recruiter › Playbook.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/customer-care/care-setup`, today: "Redirects to Care › Playbook.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/marketing/setup`, today: "Redirects to Marketing › Playbook.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/strategy`, today: "Redirects to Prospector › Playbook.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/sales/calls-messages`, today: "Redirects to Sales › Conversations.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/decisions`, today: "Redirects to Approvals.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/records`, today: "Redirects to Clients.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/customers`, today: "Redirects to Clients (renamed November 18, 2026), keeping its search.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/clients/buildings`, today: "Redirects to Buildings, which has its own place in the sidebar (December 26, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/team`, today: "Redirects to Settings, where agent permissions and pause now live.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/schedule`, today: "Redirects to Dispatch › Schedule.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/settings/services`, today: "Redirects to Services (moved out of Settings on November 16, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/integrations`, today: "Redirects to Settings › Connected apps (moved November 16, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/recruiter/hiring-needs`, today: "Redirects to Recruiter › Playbook, roles (November 23, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/recruiter/screening`, today: "Redirects to Recruiter › Applicants, the decisions view (November 23, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/recruiter/offers-agreements`, today: "Redirects to Recruiter › Applicants, the offers view (November 23, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/recruiter/onboarding-readiness`, today: "Redirects to Recruiter › Applicants, the onboarding view (November 23, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/settings/dispatch`, today: "Redirects to Dispatch › Playbook, the one editor of Dispatch's rules (Settings reorganized November 24, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/settings/recruiting`, today: "Redirects to Recruiter › Playbook, keeping its query so a Gmail connection begun before the move finishes (Settings reorganized November 24, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/settings/connections`, today: "Redirects to Settings › Connected apps (Connections was folded in on November 16, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/marketing/promotions`, today: "Redirects to Marketing › Campaigns, the offers view: a promotion is a campaign's offer (December 5, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/marketing/lead-sources`, today: "Redirects to Marketing › Results, the sources view (December 5, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/calls`, today: "Redirects to Prospector › Accounts, Call (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/calls/[id]`, today: "Redirects to that call in Prospector › Accounts (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/visits`, today: "Redirects to Prospector › Accounts, Visit (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/visits/[id]`, today: "Redirects to that visit in Prospector › Accounts (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/activity`, today: "Redirects to Prospector's Activity view (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/example`, today: "Redirects to Prospector › How a campaign works (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/prospector/walkthroughs`, today: "Redirects to Prospector › Playbook, Walkthrough hours (December 27, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/marketing/performance`, today: "Redirects to Marketing › Results (December 5, 2026).", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/agents/workflows`, today: "Redirects to Workflows (December 21, 2026), keeping its query.", becomes: "Removed once old links have had time to move." },
  { pattern: `${APP_ROOT}/insights`, today: "Redirects to Performance at /app/reports (December 18, 2026), keeping its query.", becomes: "Removed once old links have had time to move." },
  {
    pattern: `${APP_ROOT}/departments/[department]`,
    today: "Redirects to Dispatch, Sales or Recruiter, where that department's work is (December 31, 2026).",
    becomes: "Removed once old links have had time to move.",
  },
  {
    pattern: `${APP_ROOT}/agents/team-coordinator`,
    today: "Team Coordinator was retired (November 22, 2026). A short page says where its work went, with links to Recruiter and Dispatch.",
    becomes: "Removed once old links have had time to move.",
  },
  {
    pattern: `${APP_ROOT}/agents/team-coordinator/[tab]`,
    today: "Redirects: Onboarding, Documents & Training and Readiness to Recruiter › Applicants; Availability to Cleaners; Team Check-ins to Dispatch; anything else to the page above.",
    becomes: "Removed once old links have had time to move.",
  },
];

/** Where each tab of the retired Team Coordinator went. Anything not listed goes to its transition page. */
export const TEAM_COORDINATOR_MOVED: Record<string, string> = {
  onboarding: `${APP_ROOT}/agents/recruiter/onboarding-readiness`,
  "documents-training": `${APP_ROOT}/agents/recruiter/onboarding-readiness`,
  readiness: `${APP_ROOT}/agents/recruiter/onboarding-readiness`,
  availability: `${APP_ROOT}/cleaners`,
  "team-check-ins": `${APP_ROOT}/agents/dispatch`,
};

// ── Badges ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * What an agent or tab may show beside its name. A badge states something a person can act on, in
 * words ("2 unfilled", "3 to review"), never a count of activity. Kinds are listed most important first.
 * No badge is defined here with a value: values come from the record at the time the sidebar is drawn.
 */
export const BADGE_KINDS = ["urgent", "decision", "attention", "working"] as const;
export type BadgeKind = (typeof BADGE_KINDS)[number];

export type Badge = {
  kind: BadgeKind;
  /** The words shown and read aloud, for example "2 unfilled". Status never depends on color alone. */
  label: string;
  count?: number;
};
