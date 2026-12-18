/**
 * The measurement contract: one definition per measure, shared by Home's weekly measures, the Performance dashboard,
 * the evidence drawer, the export and Chat's context. A figure shown anywhere in the app names its definition by id
 * and version; a change to how a figure is calculated is a new version.
 *
 * Everything here is safe to send to the browser: definitions, never data. Who may see a measure's value is
 * `audience`, checked in Convex (convex/performance.ts audienceAllows) before anything is read.
 */
import type { Direction, Unit } from "./result";

export const VIEWS = ["overview", "revenue", "sales", "retention", "operations", "team", "marketing", "quality", "agents"] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_LABELS: Record<View, string> = {
  overview: "Overview",
  revenue: "Revenue",
  sales: "Sales",
  retention: "Retention",
  operations: "Operations",
  team: "Team",
  marketing: "Marketing",
  quality: "Quality",
  agents: "Agent outcomes",
};

/**
 * everyone: any member (Home already shows it to Office).
 * manager: Owners and Managers.
 * finance: the Owner's Finance "read" capability and the Revenue area (convex/lib/finance/authority.ts).
 * recruiting: Owners and Managers with the Recruiting area; applicant records stay protected.
 * owner: the Owner only (Impact's estimates).
 */
export type Audience = "everyone" | "manager" | "finance" | "recruiting" | "owner";

export type Clock = "period" | "live";

export type Definition = {
  id: string;
  version: number;
  label: string;
  /** One sentence a person reads first. */
  definition: string;
  view: View;
  owner: string;
  audience: Audience;
  unit: Unit;
  direction: Direction;
  /** period: scoped by the date picker. live: "as of" now or the next days, never by the historical period. */
  clock: Clock;
  sources: string[];
  grain: string;
  eventDate: string;
  aggregation: string;
  cohort?: string;
  numerator?: string;
  denominator?: string;
  exclusions: string[];
  comparison: string;
  freshness: string;
  /** Filters this measure can apply. Any other active filter makes it "unsupported_filter". */
  filters: readonly Filter[];
  limitations: string[];
};

export const FILTERS = ["area", "service", "segment", "source"] as const;
export type Filter = (typeof FILTERS)[number];
export const FILTER_LABELS: Record<Filter, string> = { area: "Service area", service: "Service", segment: "Business segment", source: "Inquiry source" };

const LOCAL = "Company-local calendar days, half-open periods [start, end).";

export const DEFINITIONS: readonly Definition[] = [
  {
    id: "completed_revenue",
    version: 2,
    label: "Completed service revenue",
    definition: "The price of completed visits on their local service day. Value of work delivered, not cash collected and not invoiced.",
    view: "revenue",
    owner: "Dispatch (visits) with Services (prices)",
    audience: "everyone",
    unit: "cents",
    direction: "up_good",
    clock: "period",
    sources: ["jobs (status completed, priceCents)"],
    grain: "Visit",
    eventDate: "Visit start, on the company's calendar (Home's completed-visit convention)",
    aggregation: "Sum of integer cents",
    numerator: "Priced completed visits' prices",
    exclusions: ["Correction visits (their price is the crew's pay basis)", "Completed visits with no price (counted as unpriced)", "Imported history still held by a migration", "Cancelled and skipped visits", "Tips and tax (never in a visit's price)"],
    comparison: "Relative percent and absolute dollars against the comparison period",
    freshness: "Live: updates as visits are completed or repriced",
    filters: ["area", "service", "segment"],
    limitations: ["A visit repriced after completion moves its period's total to the new price.", "Unpriced completed visits are left out; price them to include them."],
  },
  {
    id: "completed_visits",
    version: 1,
    label: "Completed visits",
    definition: "Visits completed in the period, priced or not, corrections included.",
    view: "operations",
    owner: "Dispatch",
    audience: "everyone",
    unit: "count",
    direction: "up_good",
    clock: "period",
    sources: ["jobs (status completed)"],
    grain: "Visit",
    eventDate: "Visit start, local day",
    aggregation: "Count of distinct visits",
    exclusions: ["Imported history still held by a migration"],
    comparison: "Absolute difference",
    freshness: "Live",
    filters: ["area", "service", "segment"],
    limitations: [],
  },
  {
    id: "average_visit_value",
    version: 1,
    label: "Average priced visit",
    definition: "Completed service revenue divided by priced completed visits.",
    view: "revenue",
    owner: "Dispatch with Services",
    audience: "everyone",
    unit: "cents",
    direction: "up_good",
    clock: "period",
    sources: ["jobs"],
    grain: "Visit",
    eventDate: "Visit start, local day",
    aggregation: "Sum of cents over count, divided once",
    numerator: "Completed service revenue",
    denominator: "Priced completed visits",
    exclusions: ["As completed service revenue"],
    comparison: "Relative percent",
    freshness: "Live",
    filters: ["area", "service", "segment"],
    limitations: ["A change in the mix of services can move the average without any price changing."],
  },
  {
    id: "booked_future_value",
    version: 1,
    label: "Booked future service",
    definition: "The price of confirmed visits scheduled from now to the end of the next 30 days. Unsigned quotes and projected plan visits not yet booked are not included.",
    view: "revenue",
    owner: "Dispatch",
    audience: "everyone",
    unit: "cents",
    direction: "up_good",
    clock: "live",
    sources: ["jobs (status scheduled)"],
    grain: "Visit",
    eventDate: "Scheduled visit start",
    aggregation: "Sum of cents",
    exclusions: ["Correction visits", "Unpriced visits (counted)", "Held imports"],
    comparison: "None: a forward-looking figure has no historical twin",
    freshness: "Live",
    filters: ["area", "service", "segment"],
    limitations: ["Recurring plans book a window ahead; visits not yet generated are not counted."],
  },
  {
    id: "net_collections",
    version: 1,
    label: "Net collections",
    definition: "Customer payments that succeeded, less refunds that went through, each by its own effective date.",
    view: "revenue",
    owner: "Finance",
    audience: "finance",
    unit: "cents",
    direction: "up_good",
    clock: "period",
    sources: ["payments (succeeded, by succeededAt)", "refunds (succeeded or recorded, by settledAt)"],
    grain: "Payment and refund",
    eventDate: "When the payment succeeded; when the refund settled",
    aggregation: "Sum of cents",
    exclusions: ["Pending, processing, failed and voided payments", "Invoice credits (they lower what is owed; they are not money back)", "Tips (the cleaners')"],
    comparison: "Relative percent",
    freshness: "Live for manual entries; card payments as the provider confirms them",
    filters: [],
    limitations: ["Collections are company-wide: invoices are not tied to a service area or segment."],
  },
  {
    id: "outstanding_balance",
    version: 1,
    label: "Outstanding balance",
    definition: "What customers owe on open invoices now, with how much of it is overdue.",
    view: "revenue",
    owner: "Finance",
    audience: "finance",
    unit: "cents",
    direction: "down_good",
    clock: "live",
    sources: ["invoices (open, balance)"],
    grain: "Invoice",
    eventDate: "As of now",
    aggregation: "Sum of open balances",
    exclusions: ["Draft and void invoices"],
    comparison: "None: a balance now has no stored history to compare with",
    freshness: "Live",
    filters: [],
    limitations: ["No archived balances exist yet, so there is no historical comparison."],
  },
  {
    id: "inquiry_conversion",
    version: 2,
    label: "Inquiry conversion",
    definition: "Of the distinct external inquiries received in the period, the share that reached a confirmed booking.",
    view: "sales",
    owner: "Sales",
    audience: "everyone",
    unit: "rate",
    direction: "up_good",
    clock: "period",
    sources: ["salesOpportunities (with intake, by createdAt)", "bookings (confirmedAt)"],
    grain: "Inquiry",
    eventDate: "Inquiry received (cohort); booking confirmed (outcome)",
    aggregation: "Distinct inquiries; booked count over eligible count, divided once",
    cohort: "External inquiries created in the period",
    numerator: "Cohort inquiries with a confirmed booking by the cutoff, once each",
    denominator: "Eligible cohort inquiries",
    exclusions: ["Deals entered by hand and imports (the manual pipeline)", "Closed as spam", "Duplicates of an inquiry already counted", "A quote sent or accepted without a confirmed booking"],
    comparison: "Percentage points, with the comparison cohort observed for the same time after its end; withheld while the current cohort is under 7 days old",
    freshness: "Live",
    filters: ["source"],
    limitations: ["A booking cancelled after confirming still counts as an initial conversion and is shown as cancelled."],
  },
  {
    id: "client_retention",
    version: 2,
    label: "Recurring client retention",
    definition: "Of the distinct clients with an active recurring plan on the period's first day, the share still active on its last day.",
    view: "retention",
    owner: "Retention",
    audience: "everyone",
    unit: "rate",
    direction: "up_good",
    clock: "period",
    sources: ["servicePlans (recurring)", "recurringPlans", "plan pause and end dates"],
    grain: "Client",
    eventDate: "Plan start, pause and end dates on the company's calendar",
    aggregation: "Distinct clients across both plan systems",
    cohort: "Clients active at the opening boundary",
    numerator: "Cohort clients active at the closing boundary",
    denominator: "Cohort clients",
    exclusions: ["New and returning clients (reported apart)", "Standing arrangements (not recurring service)"],
    comparison: "Percentage points",
    freshness: "Live",
    filters: [],
    limitations: ["Precedence across a client's plans: active, then paused, then unknown, then ended.", "A plan ended without a recorded end date is unresolved: neither retained nor churned.", "Only a plan's current pause dates are stored; earlier pauses come from recorded plan events."],
  },
  {
    id: "cancellation_churn",
    version: 1,
    label: "Cancellation churn",
    definition: "Of the opening cohort, the share whose every recurring plan had ended by the period's last day.",
    view: "retention",
    owner: "Retention",
    audience: "everyone",
    unit: "rate",
    direction: "down_good",
    clock: "period",
    sources: ["servicePlans", "recurringPlans"],
    grain: "Client",
    eventDate: "Plan end date",
    aggregation: "Distinct clients",
    numerator: "Cohort clients with no remaining active or paused plan",
    denominator: "Cohort clients",
    exclusions: ["Paused clients", "Unresolved history"],
    comparison: "Percentage points (an increase is adverse)",
    freshness: "Live",
    filters: [],
    limitations: ["One cancelled visit is not churn: churn is a client's whole recurring relationship ending."],
  },
  {
    id: "capacity_committed",
    version: 1,
    label: "Capacity committed",
    definition: "Accepted cleaner-hours as a share of available cleaner-hours over the next seven days, with open demand beside it.",
    view: "operations",
    owner: "Dispatch",
    audience: "everyone",
    unit: "rate",
    direction: "band",
    clock: "live",
    sources: ["cleaners (ready)", "availability windows, time off and exceptions", "assignments (accepted)", "jobs (scheduled)", "booking holds (live)"],
    grain: "Cleaner-minute per local day",
    eventDate: "Next 7 days from now",
    aggregation: "Minutes per day, each cleaner counted once",
    numerator: "Accepted assignment minutes",
    denominator: "Available cleaner minutes",
    exclusions: ["Expired and released holds", "Cleaners who are not ready"],
    comparison: "None: a forecast is never compared with past utilization",
    freshness: "Live",
    filters: [],
    limitations: ["Hours left over in total are not hours bookable: a free Saturday cannot cover a Wednesday shortfall, and each visit's travel, skills and area still decide."],
  },
  {
    id: "unstaffed_visits",
    version: 1,
    label: "Visits short of crew",
    definition: "Scheduled visits in the next seven days that need a cleaner, are partly staffed or wait on an acceptance.",
    view: "operations",
    owner: "Dispatch",
    audience: "everyone",
    unit: "count",
    direction: "down_good",
    clock: "live",
    sources: ["jobs", "assignments"],
    grain: "Visit",
    eventDate: "Next 7 days",
    aggregation: "Distinct visits",
    exclusions: [],
    comparison: "None",
    freshness: "Live",
    filters: [],
    limitations: [],
  },
  {
    id: "cancelled_visits",
    version: 1,
    label: "Cancelled visits",
    definition: "Visits whose service day fell in the period and that were cancelled (skipped plan visits counted apart).",
    view: "operations",
    owner: "Dispatch",
    audience: "everyone",
    unit: "count",
    direction: "down_good",
    clock: "period",
    sources: ["jobs (status cancelled)"],
    grain: "Visit",
    eventDate: "Original service day",
    aggregation: "Distinct visits",
    exclusions: ["Skipped plan visits (counted apart)"],
    comparison: "Absolute difference (an increase is adverse)",
    freshness: "Live",
    filters: ["area", "service", "segment"],
    limitations: ["Counted by the visit's original service day, not by when it was cancelled."],
  },
  {
    id: "open_recovery_cases",
    version: 1,
    label: "Open recovery cases",
    definition: "Retention recovery cases not yet closed, as of now.",
    view: "retention",
    owner: "Retention",
    audience: "everyone",
    unit: "count",
    direction: "down_good",
    clock: "live",
    sources: ["retentionCases (kind recovery)"],
    grain: "Case",
    eventDate: "As of now",
    aggregation: "Distinct cases",
    exclusions: ["Closed cases"],
    comparison: "None",
    freshness: "Live",
    filters: [],
    limitations: ["A client who has not reported a problem is not thereby satisfied."],
  },
];

export const DEFINITION_BY_ID: Readonly<Record<string, Definition>> = Object.fromEntries(DEFINITIONS.map((d) => [d.id, d]));

export function definitionOf(id: string): Definition {
  const found = DEFINITION_BY_ID[id];
  if (!found) throw new Error(`No measure named ${id}.`);
  return found;
}

/** The four headline measures an owner sees first, in order. */
export const DEFAULT_HEADLINES = ["completed_revenue", "inquiry_conversion", "client_retention", "capacity_committed"] as const;
/** Measures that can be chosen as headlines. */
export const HEADLINE_CHOICES = ["completed_revenue", "inquiry_conversion", "client_retention", "capacity_committed", "completed_visits", "average_visit_value", "net_collections", "cancellation_churn", "booked_future_value", "cancelled_visits"] as const;
export type HeadlineId = (typeof HEADLINE_CHOICES)[number];
export const MAX_HEADLINES = 4;
