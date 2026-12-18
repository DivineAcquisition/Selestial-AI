import {
  Activity,
  BarChart3,
  BookOpen,
  Brain,
  Building2,
  DashboardIcon,
  FunnelIcon,
  Gauge,
  ClipboardList,
  CodeIcon,
  LifeBuoy,
  LayoutList,
  ListChecks,
  Lock,
  Mail,
  MessageSquareText,
  MessagesSquare,
  Lightbulb,
  Rocket,
  ShieldCheck,
  Target,
  TableIcon,
  Users,
  Wallet,
} from "@/components/icons";

/** A live count the shell reads from the staff queues (useStaffCounts in shell.tsx). */
/** Any icon from the app's icon set. */
export type StaffIcon = typeof Gauge;

export type CountKey = "incidents" | "support" | "requests" | "texting" | "messaging" | "unpaid" | "agentRequests";

export type StaffNavItem = {
  href: string;
  label: string;
  /** One line, shown in the jump menu and on the dashboard. */
  hint: string;
  icon: StaffIcon;
  count?: CountKey;
  /** Extra words the jump menu matches on. */
  keywords?: string;
};

export type StaffNavGroup = { id: string; label: string; items: StaffNavItem[] };

/**
 * The staff console's map. The sidebar, the jump menu (⌘K) and the dashboard's shortcuts are all drawn
 * from this list, so a new page is added here once. Showing a link is a courtesy: every read and write
 * is checked again on the server (staffQuery, staffMutation).
 */
export const STAFF_NAV: StaffNavGroup[] = [
  {
    id: "home",
    label: "Home",
    items: [{ href: "/staff", label: "Dashboard", hint: "Everything waiting on Selestial, in one place", icon: DashboardIcon, keywords: "home overview command center" }],
  },
  {
    id: "operate",
    label: "Operate",
    items: [
      { href: "/staff/support", label: "Support", hint: "Help & Support requests from companies", icon: LifeBuoy, count: "support", keywords: "help support tickets customers questions problems help@" },
      { href: "/staff/support/metrics", label: "Support metrics", hint: "Reply and resolution times, the assistant, top problems", icon: BarChart3, keywords: "support metrics response times resolution reopen assistant cost" },
      { href: "/staff/requests", label: "Requests", hint: "Privacy, vulnerability and security requests", icon: ClipboardList, count: "requests", keywords: "privacy gdpr ccpa deletion vulnerability security" },
      { href: "/staff/companies", label: "Companies", hint: "Registration, suspension and support sessions", icon: Building2, keywords: "workspace support session suspend" },
      { href: "/staff/developers", label: "Developers", hint: "API access requests, partners and keys", icon: CodeIcon, keywords: "api developer access partners keys webhooks integrations invite" },
    ],
  },
  {
    id: "reliability",
    label: "Reliability & security",
    items: [
      { href: "/staff/operations", label: "Operations", hint: "Platform condition, incidents, agent health, recovery and who acts next", icon: Gauge, count: "incidents", keywords: "incidents monitoring health alerts reliability overview availability agent health recovery audit activity integrations connections" },
      { href: "/staff/reliability", label: "Reliability", hint: "Held and refused files, and failures screens reported", icon: Activity, keywords: "reliability files intake quarantine scanner virus malware legacy errors failures screens client" },
      { href: "/staff/security", label: "Security", hint: "Sign-in, refused access, permission, credential, staff and support events", icon: ShieldCheck, keywords: "security events audit log sign-in failed authentication unauthorized access permissions roles credentials api keys webhooks signature support sessions exports deletion virus abuse disputes refunds" },
      { href: "/staff/keys", label: "Key health", hint: "Whether each provider key on this backend works", icon: Lock, keywords: "keys credentials api secrets env environment variables health stripe resend telnyx" },
    ],
  },
  {
    id: "messaging",
    label: "Messaging",
    items: [
      { href: "/staff/texting", label: "Texting reviews", hint: "Carrier registrations waiting for Selestial", icon: MessageSquareText, count: "texting", keywords: "10dlc telnyx brand campaign number" },
      { href: "/staff/sms", label: "Texting operations", hint: "Numbers, delivery and sending health", icon: MessagesSquare, keywords: "sms delivery numbers" },
      { href: "/staff/messaging", label: "Messaging money", hint: "Balances at the floor and inbound bursts", icon: Wallet, count: "messaging", keywords: "balance overdraft credit abuse" },
      { href: "/staff/email", label: "Business email", hint: "Managed senders, delivery health, domains and stuck inbound", icon: Mail, keywords: "email resend domain bounce complaint suspend inbound sender" },
      { href: "/staff/texting-config", label: "Texting forms", hint: "The forms owners fill in to register", icon: LayoutList, keywords: "config registration form" },
    ],
  },
  {
    id: "revenue",
    label: "Revenue & growth",
    items: [
      { href: "/staff/unpaid", label: "Unpaid plans", hint: "Accounts locked after failed payments", icon: Wallet, count: "unpaid", keywords: "billing dunning locked payment" },
      { href: "/staff/growth", label: "Growth", hint: "Selestial’s own prospects and customers: contacts, pipeline, inbox, journeys and revenue", icon: Target, keywords: "growth acquisition prospects contacts pipeline inbox journeys campaigns revenue mrr iclosed ghl gohighlevel calls leads sales crm" },
      { href: "/staff/growth/data-rights", label: "Growth data rights", hint: "Export or erase one person’s Growth and Partner data", icon: ShieldCheck, keywords: "privacy gdpr ccpa erase erasure delete forget export download person prospect contact partner data rights opt out suppression" },
      { href: "/staff/setup", label: "Setup funnel", hint: "Demo bookings and setup progress", icon: FunnelIcon, keywords: "demo onboarding activation ghl" },
      { href: "/staff/agent-requests", label: "Agent requests", hint: "Early access asks for unreleased agents", icon: Rocket, count: "agentRequests", keywords: "early access beta" },
      { href: "/staff/subscriptions", label: "Subscriptions", hint: "Plans, recurring revenue, the Expand and Enterprise waitlists, and plan releases", icon: Wallet, keywords: "subscriptions plans essentials operate expand enterprise waitlist release launch mrr churn upgrades downgrades invitation founding partner complimentary comp grant" },
      { href: "/staff/finance", label: "Finance", hint: "Recurring revenue, cash collected, refunds, disputes, tax, catalog and payments to check", icon: Wallet, keywords: "revenue mrr arr cash refunds disputes chargebacks fees net tax stripe autumn catalog reconciliation invoices timeline" },
      { href: "/staff/economics", label: "Account economics", hint: "Revenue, provider costs and margin per company", icon: BarChart3, keywords: "margin cost of service unit economics profitability provider costs allocations" },
      { href: "/staff/platform-economics", label: "Platform economics", hint: "Plan margins, AI cost by agent and model, the cost governor", icon: BarChart3, keywords: "gross margin plans offers credits rate card simulation cost governor agents models routing unit economics" },
      { href: "/staff/tracking", label: "Tracking", hint: "Pixels, attribution and event health", icon: Activity, keywords: "meta pixel attribution events" },
    ],
  },
  {
    id: "trust",
    label: "Trust & content",
    items: [
      { href: "/staff/trust", label: "Trust records", hint: "What the public pages say about Selestial", icon: ShieldCheck, keywords: "claims providers subprocessors documents legal" },
      { href: "/staff/tutorials", label: "Tutorials", hint: "Videos and guides shown in the workspace", icon: BookOpen, keywords: "help videos guides" },
      { href: "/staff/docs", label: "Documentation", hint: "Public guides, coverage and what readers searched for", icon: BookOpen, keywords: "docs documentation developers publish withdraw retire coverage" },
    ],
  },
  {
    id: "platform",
    label: "Platform",
    items: [
      { href: "/staff/ai", label: "AI models", hint: "Which model each task runs on", icon: Brain, keywords: "llm claude model routing" },
      { href: "/staff/intelligence", label: "Intelligence", hint: "Situations, handoffs and decisions across companies", icon: Lightbulb, keywords: "situations capacity handoffs decisions agents runtime runs" },
      { href: "/staff/learning", label: "Learning", hint: "Evaluation runs, industry guidance and offline experiments", icon: Lightbulb, keywords: "evaluation harness replay baseline candidate guidance experiments datasets release rollback training privacy" },
      { href: "/staff/people", label: "Staff", hint: "Who is staff, roles and capabilities", icon: Users, keywords: "people team roles permissions capabilities" },
    ],
  },
  {
    id: "design",
    label: "Design system",
    items: [
      { href: "/staff/selection", label: "Selection system", hint: "Every choice control and state", icon: ListChecks, keywords: "select checkbox radio" },
      { href: "/staff/fields", label: "Form fields", hint: "Every field control and state", icon: TableIcon, keywords: "inputs forms" },
    ],
  },
];

export const STAFF_NAV_ITEMS: StaffNavItem[] = STAFF_NAV.flatMap((group) => group.items);

/** The item that holds a path: the longest href that is the path or a parent of it. */
export function activeStaffItem(pathname: string): StaffNavItem | null {
  let best: StaffNavItem | null = null;
  for (const item of STAFF_NAV_ITEMS) {
    const holds = item.href === "/staff" ? pathname === "/staff" : pathname === item.href || pathname.startsWith(`${item.href}/`);
    if (holds && (!best || item.href.length > best.href.length)) best = item;
  }
  return best;
}

export function groupOf(item: StaffNavItem): StaffNavGroup | undefined {
  return STAFF_NAV.find((group) => group.items.includes(item));
}
