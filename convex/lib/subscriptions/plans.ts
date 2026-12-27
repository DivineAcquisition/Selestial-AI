/**
 * Selestial's commercial catalog: every plan as a customer meets it — the pricing page, the in-app Plan tab, upgrade
 * prompts, the waitlist, checkout and Staff › Subscriptions — in one place (docs/billing/12-subscription-architecture-ledger.md).
 *
 * Two files, one answer:
 *   - lib/billing/catalog.ts decides what a plan INCLUDES: agents, platform features, monthly credits, prices and Autumn
 *     ids. It is what every entitlement check reads. Nothing here retypes any of it.
 *   - this file decides what customers are TOLD and what the app holds a plan to beyond Autumn: release states, price
 *     visibility, team limits, planned objectives, positioning, calls to action and the comparison rows.
 *
 * Every row a customer can compare is derived from the billing catalog where the app enforces it (agents, features,
 * credits, limits), so the page can never promise something a server check refuses, or hide something it allows.
 * plans.test.ts holds the two files to each other.
 *
 * Imported by browser code (the pricing page and the Plan tab), so it never holds Expand's internal price: prices are
 * read from lib/billing/catalog.ts on the server and passed through priceVisible() before they reach a screen.
 */
import { AGENT_CATALOG, AGENT_IDS, agentReleased, APPROVED_INCLUDED_CREDITS, EARLY_BONUS_AGENTS, PLAN_FEATURES, planIncludesAgent, planIncludesFeature, RECRUITER_FREE, type AgentId, type PlanFeature, type PlanId } from "../billing/catalog";

// ── Plans as customers meet them ─────────────────────────────────────────────────────────────────

/**
 * The commercial line-up (the Owner's rollout of December 2026). Operate Early Access is not a tier: it is Operate's
 * early-user price (lib/billing/earlyOffer.ts), shown inside the Operate card to an eligible company, never as its own card.
 */
export const TIER_IDS = ["recruiter_free", "recruiter", "essentials", "operate", "expand", "enterprise"] as const;
export type TierId = (typeof TIER_IDS)[number];

/** The three cards on the main pricing page, in order. Recruiter is its own product, below them; Enterprise has its own section. */
export const CORE_PLANS = ["essentials", "operate", "expand"] as const satisfies readonly PlanId[];
export type CorePlanId = (typeof CORE_PLANS)[number];

/** Plans whose availability staff control (lib/subscriptions/release.ts). Recruiter's offers keep their own switches. */
export const RELEASABLE_PLANS = ["essentials", "operate", "expand", "enterprise"] as const;
export type ReleasablePlanId = (typeof RELEASABLE_PLANS)[number];

export function isCorePlan(plan: string | null | undefined): plan is CorePlanId {
  return (CORE_PLANS as readonly string[]).includes(plan ?? "");
}

// ── Release states ───────────────────────────────────────────────────────────────────────────────

/**
 * Where a plan is in its life (the Owner's brief, section 10). A plan's release state only decides who may BUY it.
 * It never releases an agent: agentReleased() in lib/billing/catalog.ts is a separate control, and a plan becoming
 * available never bypasses it.
 *
 *   draft             being defined. Not shown, not sold.
 *   internal_testing  sold only to Selestial's own test companies (companies.excludeFromCounts), for checkout tests.
 *   waitlist          shown with its waitlist; nobody new can buy it.
 *   invitation_only   shown with its waitlist; sold only to a company Selestial invited from the waitlist.
 *   public            shown and sold to anyone.
 *   retired           not shown, not sold. Companies already on it keep it.
 *
 * In every state a company already on the plan keeps it, with its price, invoices and entitlements.
 */
export const RELEASE_STATES = ["draft", "internal_testing", "waitlist", "invitation_only", "public", "retired"] as const;
export type ReleaseState = (typeof RELEASE_STATES)[number];

export const RELEASE_STATE_WORDS: Record<ReleaseState, { label: string; describe: string }> = {
  draft: { label: "Draft", describe: "Being defined. Not shown anywhere and not sold." },
  internal_testing: { label: "Internal testing", describe: "Sold only to Selestial's own test companies, so checkout can be tested. Not shown publicly." },
  waitlist: { label: "Waitlist", describe: "Shown with its waitlist. Nobody new can buy it." },
  invitation_only: { label: "Invitation only", describe: "Shown with its waitlist. Sold only to companies Selestial invited." },
  public: { label: "Publicly available", describe: "Shown and sold to anyone." },
  retired: { label: "Retired", describe: "Not shown and not sold. Companies already on it keep it." },
};

/**
 * Each plan's state until staff change it (the audited control in lib/subscriptions/release.ts). Essentials starts in
 * internal testing: it opens to the public once its Autumn plan exists and checkout is verified. Expand and Enterprise
 * start on their waitlists. Changing a state here is never how a plan is released: the control records who, when and why.
 */
export const RELEASE_DEFAULTS: Record<ReleasablePlanId, ReleaseState> = {
  essentials: "internal_testing",
  operate: "public",
  expand: "waitlist",
  enterprise: "waitlist",
};

/** Whether the public sees the plan at all (a card, a section or a waitlist). */
export function shownPublicly(state: ReleaseState): boolean {
  return state === "public" || state === "waitlist" || state === "invitation_only";
}

/** Whether the public's call to action is the waitlist rather than checkout. */
export function waitlistOnly(state: ReleaseState): boolean {
  return state === "waitlist" || state === "invitation_only";
}

/**
 * Who may start a NEW subscription to the plan in this state. Keeping a plan a company already has is never decided
 * here. Enterprise is never bought online: it has no self-serve price or Autumn plan.
 */
export function mayStart(plan: ReleasablePlanId, state: ReleaseState, company: { testCompany: boolean; invited: boolean }): boolean {
  if (plan === "enterprise") return false;
  if (state === "public") return true;
  if (state === "invitation_only") return company.invited;
  if (state === "internal_testing") return company.testCompany;
  return false;
}

// ── Prices ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a plan's price may be shown to a prospective customer. Expand's price is internal until Expand is publicly
 * released (the Owner's rollout: "Expand will have its $699 monthly price configured internally, while both Expand and
 * Enterprise display a waitlist publicly without pricing until released"). Enterprise is negotiated: it never shows a
 * price, a minimum or a "from" price. A company already on Expand still sees its own price, invoices and renewal.
 */
export function priceVisible(plan: TierId, state: ReleaseState, viewer: { onThisPlan?: boolean; invited?: boolean } = {}): boolean {
  if (plan === "enterprise") return false;
  if (plan !== "expand") return true;
  return state === "public" || viewer.onThisPlan === true || (state === "invitation_only" && viewer.invited === true);
}

// ── Team limits ──────────────────────────────────────────────────────────────────────────────────

/**
 * Resources a plan sizes (the Owner's brief, section 03). Counted by lib/subscriptions/limits.ts:
 *   office_users     people who sign in to Selestial for the company, the Owner included: active members and invitations
 *                    still open. Selestial support access never counts.
 *   active_cleaners  cleaners onboarding or ready for work. Paused, suspended and ended cleaners don't count.
 *   locations        operating locations. Every company is one location today; a second can't be added until multiple
 *                    locations are built (PLAN_FEATURES.team_governance), so this limit has nothing to stop yet.
 */
export const LIMITED_RESOURCES = ["office_users", "active_cleaners", "locations"] as const;
export type LimitedResource = (typeof LIMITED_RESOURCES)[number];

export const RESOURCE_WORDS: Record<LimitedResource, { one: string; many: string; hint: string }> = {
  office_users: { one: "office user", many: "office users", hint: "People who sign in to Selestial for your company, you included." },
  active_cleaners: { one: "active cleaner", many: "active cleaners", hint: "Cleaners onboarding or ready for work. Paused and former cleaners don't count." },
  locations: { one: "operating location", many: "operating locations", hint: "Each place your company runs from, with its own team and service area." },
};

/**
 * Team limits per plan. Recruiter on its own sets none. They apply to subscriptions that start after Essentials launches:
 * a company on Operate (early-user price included) or Expand before then is exempt for as long as it stays on Operate or
 * higher (the Owner's decisions of December 12 and 13, 2026; lib/subscriptions/limits.ts records the exemption).
 */
export const PLAN_LIMITS: Record<PlanId, Record<LimitedResource, number> | null> = {
  essentials: { office_users: 2, active_cleaners: 5, locations: 1 },
  operate: { office_users: 5, active_cleaners: 25, locations: 1 },
  expand: { office_users: 15, active_cleaners: 75, locations: 3 },
  recruiter: null,
};

/**
 * Concurrent business objectives (the Owner's decision of December 12, 2026): enforced when an objective starts or resumes
 * (lib/subscriptions/limits.ts objectiveRoom), on the same terms as the team limits. On for every company since
 * December 13, 2026 (docs/objectives/ledger.md, D11), so cards and the comparison show it as included (`built`).
 */
export const OBJECTIVES = { built: true, limits: { essentials: 3, operate: 10, expand: 30 } satisfies Record<CorePlanId, number> } as const;

// ── What customers are told ──────────────────────────────────────────────────────────────────────

export type CtaKind = "checkout" | "waitlist" | "consultation" | "recruiter";

export type TierCopy = {
  name: string;
  /** The card's first line ("Get established."). */
  tagline: string;
  /** Who it is for. */
  positioning: string;
  /** The business outcome it is built around. */
  outcome: string;
  /** One sentence under the price. */
  description: string;
  /** A badge on the card, if any. */
  badge: string | null;
  /** The primary call to action. */
  cta: { label: string; kind: CtaKind };
};

/**
 * "Recommended", not "Most Popular": no verified conversion data supports the stronger claim yet (the Owner's default of
 * December 12, 2026). Change it only with that data.
 */
export const OPERATE_BADGE = "Recommended";

export const TIER_COPY: Record<TierId, TierCopy> = {
  recruiter_free: {
    name: "Recruiter Free",
    tagline: "Start hiring free.",
    positioning: "For owners who want help hiring cleaners before anything else.",
    outcome: "Applications, screening and interview scheduling handled by your own AI Recruiter.",
    description: `Your AI Recruiter, with ${RECRUITER_FREE.credits} AI credits a month. No charge; a card is required to verify.`,
    badge: null,
    cta: { label: "Start free", kind: "recruiter" },
  },
  recruiter: {
    name: "Recruiter",
    tagline: "Hire cleaners on autopilot.",
    positioning: "For owners who only need help hiring cleaners.",
    outcome: "Applications, resumes, interviews, approved agreements and onboarding, handled by your own AI Recruiter.",
    description: `Your AI Recruiter, with ${APPROVED_INCLUDED_CREDITS.recruiter.toLocaleString("en-US")} AI credits a month.`,
    badge: null,
    cta: { label: "Explore AI Recruiter", kind: "recruiter" },
  },
  essentials: {
    name: "Launch",
    tagline: "Get established.",
    positioning: "For cleaning companies getting established.",
    outcome: "Acquire customers, hire cleaners and coordinate appointments without immediately building an administrative team.",
    description: "Three AI agents to help you generate bookings, hire cleaners and coordinate your schedule.",
    badge: null,
    cta: { label: "Get Started with Launch", kind: "checkout" },
  },
  operate: {
    name: "Operate",
    tagline: "Delegate your daily operations.",
    positioning: "For growing cleaning companies that need more operational capacity.",
    outcome: "Delegate daily administrative responsibilities while maintaining control over customer relationships and business operations.",
    description: "Give your growing cleaning business an AI team to handle sales, hiring, scheduling, customer care, retention and marketing.",
    badge: OPERATE_BADGE,
    cta: { label: "Get Started with Operate", kind: "checkout" },
  },
  expand: {
    name: "Expand",
    tagline: "Expand with confidence.",
    positioning: "For established cleaning companies expanding their teams, territories and customer base.",
    outcome: "Expand operational capacity and pursue new revenue opportunities while maintaining consistent service quality.",
    description: "Support larger teams, pursue commercial opportunities and maintain service standards across multiple locations.",
    badge: "Coming Soon",
    // One wording everywhere (the Owner's default of December 12, 2026), also where the brief said "Join the Waitlist".
    cta: { label: "Join the Expand Waitlist", kind: "waitlist" },
  },
  enterprise: {
    name: "Enterprise",
    tagline: "One operating platform for your entire organization.",
    positioning: "For multi-location cleaning organizations, commercial operators and franchise networks.",
    outcome: "Maintain centralized operational control across complex teams, territories and business structures.",
    description: "Manage multiple locations, departments and cleaning teams with AI agents that operate within your organization’s standards.",
    badge: null,
    cta: { label: "Join the Enterprise Waitlist", kind: "waitlist" },
  },
};

/** Enterprise's second call to action. Shown only because /book-a-call books a real call (Cal.com, verified by its webhook). */
export const ENTERPRISE_CONSULTATION = { label: "Discuss Your Requirements", href: "/book-a-call" } as const;

/** The Recruiter section under the main pricing cards (the Owner's brief, section 04). */
export const RECRUITER_SECTION = {
  headline: "Only need help hiring cleaners?",
  body: "Start with your own AI Recruiter and expand your team when you’re ready.",
  link: { label: "Explore AI Recruiter", href: "/recruiter" },
} as const;

/** The pricing page's opening (the Owner's brief, section 05). */
export const PRICING_HERO = {
  eyebrow: "PLANS BUILT AROUND YOUR BUSINESS",
  headline: "Choose how much of your business you want to delegate.",
  subheadline: "From booking your first recurring clients to managing multiple cleaning teams, build an AI workforce around the responsibilities you want handled.",
} as const;

// ── Agents on each plan ──────────────────────────────────────────────────────────────────────────

/** The agents a plan's catalog entry lists, in the catalog's order, each marked released or coming soon. */
export function planAgents(plan: PlanId): { id: AgentId; name: string; released: boolean }[] {
  return AGENT_IDS.filter((agent) => planIncludesAgent(plan, agent)).map((agent) => ({ id: agent, name: AGENT_CATALOG[agent].name, released: agentReleased(agent) }));
}

/** "3 AI agents": released agents only. An agent that is coming soon is named apart, never counted. */
export function releasedAgentCount(plan: PlanId): number {
  return planAgents(plan).filter((agent) => agent.released).length;
}

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const numberWord = (count: number): string => NUMBER_WORDS[count] ?? String(count);
const n = (value: number) => value.toLocaleString("en-US");

// ── Card highlights ──────────────────────────────────────────────────────────────────────────────

/**
 * One highlight on a plan card. `status` says whether the capability exists in the product today, so a planned one is
 * never shown as working:
 *   available    exists today (on Expand: works as soon as the plan opens)
 *   coming_soon  part of the plan once it is released: an unreleased agent
 *   planned      not built yet
 */
export type Highlight = { text: string; status: "available" | "coming_soon" | "planned" };

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The bullets on each core plan's card (the Owner's brief, section 05), with every number read from the catalogs. */
export function cardHighlights(plan: CorePlanId): Highlight[] {
  const limits = PLAN_LIMITS[plan]!;
  const objectives: Highlight = { text: `${capitalized(numberWord(OBJECTIVES.limits[plan]))} active objectives`, status: OBJECTIVES.built ? "available" : "coming_soon" };
  if (plan === "essentials") {
    return [
      { text: `${releasedAgentCount("essentials")} AI agents`, status: "available" },
      { text: `${n(APPROVED_INCLUDED_CREDITS.essentials)} monthly AI credits`, status: "available" },
      { text: `Up to ${limits.active_cleaners} active cleaners`, status: "available" },
      { text: "Booking and client management", status: "available" },
      objectives,
    ];
  }
  if (plan === "operate") {
    return [
      { text: `${releasedAgentCount("operate")} AI agents`, status: "available" },
      { text: `${n(APPROVED_INCLUDED_CREDITS.operate)} monthly AI credits`, status: "available" },
      { text: `Up to ${limits.active_cleaners} active cleaners`, status: "available" },
      { text: "Cross-agent coordination", status: "available" },
      objectives,
      { text: "Guided setup", status: "available" },
    ];
  }
  return [
    { text: `All ${planAgents("expand").length} AI agents`, status: "available" },
    { text: "Commercial acquisition", status: agentReleased("prospector") ? "available" : "coming_soon" },
    { text: "Advanced quality control", status: agentReleased("quality") ? "available" : "coming_soon" },
    { text: "Multiple operating locations", status: PLAN_FEATURES.team_governance.built ? "available" : "planned" },
    { text: "Advanced automation", status: PLAN_FEATURES.advanced_workflows.built ? "available" : "planned" },
    { text: "Priority implementation", status: "available" },
  ];
}

/** Agents named on a card as coming soon: none since Prospector's general release on Operate and Expand (December 18, 2026). */
export function comingSoonAgents(plan: PlanId): { id: AgentId; name: string }[] {
  return planAgents(plan).filter((agent) => !agent.released).map(({ id, name }) => ({ id, name }));
}

// ── The comparison ───────────────────────────────────────────────────────────────────────────────

/**
 * One cell of the comparison. "coming_soon": in the plan once it is built or released. "planned": in a plan that is not
 * open yet. A note is a small footnote, such as Quality on Operate for early-user companies.
 */
export type Cell = { kind: "included" | "not_included" | "coming_soon" | "planned"; note?: string } | { kind: "value"; text: string; note?: string };

export type ComparisonRow = {
  id: string;
  label: string;
  /** A short, plain explanation for an unfamiliar feature. */
  hint?: string;
  cells: Record<CorePlanId, Cell>;
  /** What the app enforces this row with, so a test can hold the row to it. */
  source: { kind: "agent"; agent: AgentId } | { kind: "feature"; feature: PlanFeature } | { kind: "limit"; resource: LimitedResource } | { kind: "credits" } | { kind: "objectives" } | { kind: "platform" } | { kind: "service" };
};

export type ComparisonGroup = { id: string; label: string; rows: ComparisonRow[] };

const every = (cell: Cell): Record<CorePlanId, Cell> => ({ essentials: cell, operate: cell, expand: cell });
const yes: Cell = { kind: "included" };
const no: Cell = { kind: "not_included" };

/** Whether the plan is open to new companies, so its cells read "planned" rather than "included". Expand isn't, by default. */
const openPlan = (plan: CorePlanId, states: Partial<Record<CorePlanId, ReleaseState>>) => (states[plan] ?? RELEASE_DEFAULTS[plan]) === "public";

/**
 * An agent's cell. An unreleased agent reads "coming soon" wherever its plan lists it (none since Prospector's release on
 * December 18, 2026); Quality, released, reads included
 * on Expand rather than "planned", and "—" on Operate with a footnote for early-user companies (the Owner's decisions of
 * December 12, 2026).
 */
function agentCell(plan: CorePlanId, agent: AgentId): Cell {
  if (!planIncludesAgent(plan, agent)) {
    if (plan === "operate" && (EARLY_BONUS_AGENTS as readonly string[]).includes(agent)) return { kind: "not_included", note: "Included for early-user companies" };
    return no;
  }
  return agentReleased(agent) ? yes : { kind: "coming_soon" };
}

function featureCell(plan: CorePlanId, feature: PlanFeature, states: Partial<Record<CorePlanId, ReleaseState>>): Cell {
  if (!planIncludesFeature(plan, feature)) return no;
  if (!PLAN_FEATURES[feature].built) return openPlan(plan, states) ? { kind: "coming_soon" } : { kind: "planned" };
  return yes;
}

/**
 * The plan comparison, grouped and collapsible on the page. `states` are the live release states (the page reads them
 * from the backend); without them the defaults apply.
 */
export function comparisonGroups(states: Partial<Record<CorePlanId, ReleaseState>> = {}): ComparisonGroup[] {
  const agentRow = (agent: AgentId, hint: string): ComparisonRow => ({
    id: `agent:${agent}`,
    label: AGENT_CATALOG[agent].name,
    hint,
    cells: { essentials: agentCell("essentials", agent), operate: agentCell("operate", agent), expand: agentCell("expand", agent) },
    source: { kind: "agent", agent },
  });
  const featureRow = (feature: PlanFeature, hint?: string): ComparisonRow => ({
    id: `feature:${feature}`,
    label: PLAN_FEATURES[feature].name,
    ...(hint ? { hint } : {}),
    cells: { essentials: featureCell("essentials", feature, states), operate: featureCell("operate", feature, states), expand: featureCell("expand", feature, states) },
    source: { kind: "feature", feature },
  });
  const limitCell = (plan: CorePlanId, resource: LimitedResource): Cell => ({ kind: "value", text: String(PLAN_LIMITS[plan]![resource]) });
  const limitRow = (resource: LimitedResource, label: string): ComparisonRow => ({
    id: `limit:${resource}`,
    label,
    hint: RESOURCE_WORDS[resource].hint,
    cells: { essentials: limitCell("essentials", resource), operate: limitCell("operate", resource), expand: limitCell("expand", resource) },
    source: { kind: "limit", resource },
  });
  const platform = (id: string, label: string, hint?: string): ComparisonRow => ({ id: `platform:${id}`, label, ...(hint ? { hint } : {}), cells: every(yes), source: { kind: "platform" } });
  // Coordination happens between the agents a plan has: counted, never padded with an agent that is coming soon.
  const agentsAcross = (plan: CorePlanId): Cell => {
    const coming = comingSoonAgents(plan);
    return { kind: "value", text: plan === "essentials" ? `Between ${listNames(planAgents(plan).map((agent) => agent.name))}` : `Across ${numberWord(releasedAgentCount(plan))} agents`, ...(coming.length ? { note: `${listNames(coming.map((agent) => agent.name))} joins when released` } : {}) };
  };

  return [
    {
      id: "workforce",
      label: "AI workforce",
      rows: [
        agentRow("sales", "Answers new inquiries, prepares quotes and follows up until the client books."),
        agentRow("recruiter", "Runs your hiring inbox, screens applicants, schedules interviews and onboards new cleaners."),
        agentRow("dispatch", "Offers visits to the right cleaners, finds cover and keeps the schedule moving."),
        agentRow("retention", "Spots clients who stopped booking and prepares outreach to bring recurring business back."),
        agentRow("customer-care", "Answers clients, handles follow-ups and complaints, and checks satisfaction after visits."),
        agentRow("marketing", "Prepares campaigns, posts and creative for you to review and publish."),
        agentRow("quality", "Reviews finished visits’ checklists and photos and asks for anything missing."),
        agentRow("prospector", "Researches commercial accounts and prepares outreach for you to approve."),
        {
          id: "feature:client_triage",
          label: PLAN_FEATURES.client_triage.name,
          hint: "Answers routine client questions from your knowledge base, passes booking changes to Dispatch and brings everything else to you.",
          cells: { essentials: featureCell("essentials", "client_triage", states), operate: { kind: "included", note: "Part of Care" }, expand: { kind: "included", note: "Part of Care" } },
          source: { kind: "feature", feature: "client_triage" },
        },
      ],
    },
    {
      id: "operations",
      label: "Business operations",
      rows: [
        platform("chat", "Selestial AI", "Ask about your business and have work done, in plain words."),
        platform("today", "Today dashboard"),
        platform("clients", "Client management"),
        platform("services", "Services and pricing"),
        platform("estimates", "Estimates and proposals"),
        featureRow("commercial_estimating", "Price a building from people and hours, or task by task, and see the margin before you send it."),
        featureRow("commercial_contracts", "The tasks a client agreed to, on the right visits, with monthly and quarterly work tracked."),
        featureRow("commercial_facilities", "A regular crew and backups for each building, and a warning before a shift that is still short."),
        featureRow("commercial_quality", "Check a visit against the work that was due, follow each issue to a fix, and send the client a monthly report."),
        featureRow("commercial_billing", "One monthly fee drafted for you, hours and costs beside the bid, and reminders before a contract ends."),
        platform("invoicing", "Customer invoicing and payment collection"),
        platform("agreements", "Agreements and document management"),
        featureRow("template_governance", "Control which agreement templates your team may use and who approves changes."),
      ],
    },
    {
      id: "booking",
      label: "Booking and scheduling",
      rows: [platform("internal_booking", "Internal booking"), platform("booking_forms", "Public booking forms", "Booking pages for your website, priced from your own services."), platform("calendar", "Calendar"), featureRow("custom_domain"), featureRow("customer_portal", "A place for your clients to see visits, invoices and requests.")],
    },
    {
      id: "team",
      label: "Hiring and team management",
      rows: [
        platform("applications", "Application forms and applicant documents"),
        platform("interviews", "Interview coordination"),
        platform("onboarding", "Cleaner onboarding"),
        limitRow("active_cleaners", "Active cleaners"),
        limitRow("office_users", "Office users"),
        featureRow("creative_studio", "Campaign images and video, made for Marketing’s drafts."),
      ],
    },
    {
      id: "communication",
      label: "Customer communication",
      rows: [
        platform("inbox", "Communication inbox", "One inbox for the conversations your agents handle."),
        {
          id: "service:messaging",
          label: "Texts, calls and email",
          hint: "Sent from a prepaid messaging balance, priced openly in the app. Never counted in AI credits.",
          cells: every({ kind: "value", text: "Billed separately" }),
          source: { kind: "service" },
        },
      ],
    },
    {
      id: "objectives",
      label: "AI objectives",
      rows: [
        {
          id: "objectives",
          label: "Active business objectives",
          hint: "Goals you hand to your AI team, such as filling next week’s schedule.",
          cells: { essentials: { kind: "value", text: String(OBJECTIVES.limits.essentials) }, operate: { kind: "value", text: String(OBJECTIVES.limits.operate) }, expand: { kind: "value", text: String(OBJECTIVES.limits.expand) } },
          source: { kind: "objectives" },
        },
        { id: "credits", label: "Monthly AI credits", hint: "Credits pay for AI work. Records, schedules and cleaner links never use credits.", cells: { essentials: { kind: "value", text: n(APPROVED_INCLUDED_CREDITS.essentials) }, operate: { kind: "value", text: n(APPROVED_INCLUDED_CREDITS.operate) }, expand: { kind: "value", text: n(APPROVED_INCLUDED_CREDITS.expand) } }, source: { kind: "credits" } },
      ],
    },
    {
      id: "workflows",
      label: "Workflow customization",
      rows: [platform("templates", "Standard workflow templates"), platform("permissions", "Agent permissions", "Choose, action by action, what each agent may do on its own and what waits for you."), featureRow("advanced_approvals", "Route approvals to the right person by amount, type or team."), featureRow("advanced_workflows")],
    },
    {
      id: "reporting",
      label: "Reporting and intelligence",
      rows: [
        platform("reporting", "Operational reporting"),
        {
          id: "platform:coordination",
          label: "Cross-agent coordination",
          hint: "Agents hand work to each other with the facts attached, so nothing waits for you to pass it along.",
          cells: { essentials: agentsAcross("essentials"), operate: agentsAcross("operate"), expand: agentsAcross("expand") },
          source: { kind: "platform" },
        },
        platform("usage", "Usage and credit reporting"),
      ],
    },
    {
      id: "locations",
      label: "Locations and territories",
      rows: [limitRow("locations", "Operating locations"), featureRow("team_governance", "Run several locations with their own teams, territories and approvals.")],
    },
    {
      id: "integrations",
      label: "Integrations",
      rows: [platform("integrations", "Gmail, Google Calendar, QuickBooks, HighLevel and more"), platform("developer", "Developer API and webhooks")],
    },
    {
      id: "security",
      label: "Security and permissions",
      rows: [platform("roles", "Roles for owners, managers and office staff"), platform("two_step", "Two-step sign-in for your team"), platform("audit", "Activity and audit history")],
    },
    {
      id: "support",
      label: "Support and implementation",
      rows: [
        { id: "service:support", label: "Support", cells: { essentials: { kind: "value", text: "Standard" }, operate: { kind: "value", text: "Standard" }, expand: { kind: "value", text: "Priority" } }, source: { kind: "service" } },
        { id: "service:onboarding", label: "Onboarding", cells: { essentials: { kind: "value", text: "Self-serve setup" }, operate: { kind: "value", text: "Guided setup" }, expand: { kind: "value", text: "Concierge implementation" } }, source: { kind: "service" } },
        { id: "service:migration", label: "Migration assistance", hint: "Help bringing your clients, cleaners and history over. Larger or unusual migrations are scoped separately.", cells: { essentials: no, operate: { kind: "value", text: "Standard, within defined limits" }, expand: { kind: "value", text: "Concierge" } }, source: { kind: "service" } },
      ],
    },
  ];
}

/** "Sales, Recruiter and Dispatch": a list in plain English. */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Enterprise's planned capabilities. Every one is planned except the agents, which are whatever is released. */
export const ENTERPRISE_CAPABILITIES: readonly { text: string; status: "available" | "planned" }[] = [
  { text: "All released AI agents", status: "available" },
  { text: "Custom resource allocations", status: "planned" },
  { text: "Multi-company management", status: "planned" },
  { text: "Centralized organizational administration", status: "planned" },
  { text: "Location-specific agent configuration", status: "planned" },
  { text: "Advanced identity management and single sign-on", status: "planned" },
  { text: "Advanced security policies and custom data retention", status: "planned" },
  { text: "Custom approval structures", status: "planned" },
  { text: "Advanced API and webhook access", status: "planned" },
  { text: "Consolidated billing", status: "planned" },
  { text: "Custom implementation and enterprise onboarding", status: "planned" },
  { text: "Dedicated account management", status: "planned" },
  { text: "Negotiated operational limits", status: "planned" },
];

/** The order plans rank in, for "is this an upgrade?": price order, with Enterprise above everything. */
export const PLAN_RANK: Record<PlanId | "enterprise", number> = { recruiter: 1, essentials: 2, operate: 3, expand: 4, enterprise: 5 };

/** Whether moving from one plan to another is a step up. */
export function isUpgrade(from: PlanId | null, to: PlanId): boolean {
  return from === null || PLAN_RANK[to] > PLAN_RANK[from];
}
