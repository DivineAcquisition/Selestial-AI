/**
 * The comparison pages (/compare and /compare/<product>): Selestial beside the software cleaning companies use
 * today. The Owner's decision of December 14, 2026: competitors may be named here, to compare products. Everywhere
 * else they are still named only inside the signed-in migration (docs/migration/00-migration.md), and they are never
 * presented as integrations: moving from one is an export and an import, not a connection.
 *
 * Rules for this file (docs/website/02-search-visibility.md):
 *  - What another product does comes from its maker's own public pages, linked under `sources`, as they read on
 *    `CHECKED_ON`. Nothing about its prices, ratings, customer numbers or quality.
 *  - What Selestial does comes from the site's own content (agents, plan, migration facts), so it can't say more
 *    than the rest of the site.
 *  - Each page says where the other product may fit better. No claim of being better overall.
 */
import { DATASET_INFO, SOURCE_CARDS, type Dataset, type Source } from "../../../convex/lib/migration/sources";
import { AGENT_PAGES, AGENT_PAGE_IDS } from "./agent-pages";
import { PLAN_FACTS, listNames } from "./catalog";

export const COMPARE_PATH = "/compare";
/** When the other products' public pages were last read for these pages. */
export const CHECKED_ON = "2026-12-14";
export const CHECKED_ON_WORDS = "December 14, 2026";

export const COMPARE_IDS = ["jobber", "housecall-pro", "bookingkoala"] as const;
export type CompareId = (typeof COMPARE_IDS)[number];

export const comparePath = (id: CompareId) => `${COMPARE_PATH}/${id}`;

type Row = { topic: string; them: string; selestial: string };

export type Competitor = {
  id: CompareId;
  name: string;
  /**
   * Its own site icon, as its maker's website serves it (saved in public/compare on CHECKED_ON), shown only on
   * these comparison pages to identify the product, always with its name beside it. It's their trademark (see
   * COMPARE_DISCLOSURE), and it never appears on the integrations pages: these products are not integrations.
   * `padded` icons have a transparent background and sit inside a white tile; the others fill their own tile.
   */
  icon: { src: string; padded: boolean };
  /** The migration source it maps to (convex/lib/migration/sources.ts). */
  source: Extract<Source, "jobber" | "housecall_pro" | "bookingkoala">;
  /** One line: what kind of product it is. */
  kind: string;
  /** What it is, from its maker's own pages. */
  summary: string;
  /** Its AI features, from its maker's own pages, or null when its pages describe none we could confirm. */
  ai: string | null;
  sources: { label: string; url: string }[];
  rows: Row[];
  /** Where it may suit a company better than Selestial. */
  fitsBetter: string[];
};

const released = AGENT_PAGE_IDS.filter((id) => AGENT_PAGES[id].status === "live").map((id) => AGENT_PAGES[id].name);
const upcoming = AGENT_PAGE_IDS.filter((id) => AGENT_PAGES[id].status !== "live").map((id) => AGENT_PAGES[id].name);

/** What Selestial is, in the words the rest of the site uses. */
export const SELESTIAL = {
  kind: "AI agents for cleaning companies",
  builtFor: "Cleaning companies only: residential, commercial and short-term rental turnover cleaning.",
  work: "Agents carry the daily work forward from your own records: answering inquiries, quoting, booking, offering visits to cleaners, following up with customers. They bring you the decisions you've said need you.",
  agents: `${released.length} released agents, each owning one area (${listNames(released)}), handing work to each other.${upcoming.length ? ` ${listNames(upcoming)} ${upcoming.length === 1 ? "is" : "are"} coming soon.` : ""}`,
  conversations: "Sales and Care answer customers by text and email, from the customer's real visits, plans and invoices.",
  workspace: "The workspace the agents work in: clients, properties, visits, schedules, invoices, and payments into your own Stripe account.",
  price: `${PLAN_FACTS.name}: ${PLAN_FACTS.price} a month. The first ${PLAN_FACTS.early.places} companies pay ${PLAN_FACTS.early.price} a month for their first ${PLAN_FACTS.early.months} months.`,
} as const;

const fieldServiceRows = (name: string, ai: string): Row[] => [
  { topic: "Built for", them: "Many home and commercial service trades; cleaning is one of them.", selestial: SELESTIAL.builtFor },
  { topic: "How the work gets done", them: `Your team runs the day in ${name}: quotes, schedules, jobs, invoices and payments.`, selestial: SELESTIAL.work },
  { topic: "AI", them: ai, selestial: SELESTIAL.agents },
  { topic: "Customer conversations", them: "Its AI answers calls and texts (see AI).", selestial: SELESTIAL.conversations },
];

const bookingRows = (name: string, focus: string): Row[] => [
  { topic: "Built for", them: focus, selestial: SELESTIAL.builtFor },
  { topic: "How the work gets done", them: `Customers book through ${name}; your team handles what follows: assigning cleaners, changes, follow-ups and concerns.`, selestial: SELESTIAL.work },
  { topic: "AI", them: `Not described as a product feature on the ${name} pages we read.`, selestial: SELESTIAL.agents },
];

const PHONE = "You want an AI to answer your phone calls today. Selestial's agents work by text and email.";
const MULTI_TRADE = "You run more than one trade and want one system for all of them. Selestial is built for cleaning only.";
const OPERATE = "You want software your team operates by hand, rather than agents that act within the permissions you set.";
const BOOKING_ONLY = "You mainly need a booking form and a calendar, and you're happy handling everything after the booking yourself.";

export const COMPETITORS: Record<CompareId, Competitor> = {
  jobber: {
    id: "jobber",
    name: "Jobber",
    icon: { src: "/compare/jobber.png", padded: false },
    source: "jobber",
    kind: "Field service management software",
    summary:
      "Jobber describes itself as field service management software for home and commercial service businesses, from solo operators to multi-crew teams, across more than 50 industries, residential cleaning among them. Its core is quoting, scheduling, invoicing and getting paid in one place.",
    ai: "Jobber offers an AI Receptionist that answers calls and texts and can book visits or take messages, and Jobber Copilot, which it describes as an AI business coach and data analyst that also helps with marketing.",
    sources: [
      { label: "Jobber: home page", url: "https://www.getjobber.com/" },
      { label: "Jobber: industries", url: "https://www.getjobber.com/industries/" },
      { label: "Jobber: AI Receptionist", url: "https://www.getjobber.com/features/ai-receptionist/" },
      { label: "Jobber: Jobber AI", url: "https://www.getjobber.com/features/jobber-ai/" },
    ],
    rows: [],
    fitsBetter: [MULTI_TRADE, PHONE, OPERATE],
  },
  "housecall-pro": {
    id: "housecall-pro",
    name: "Housecall Pro",
    icon: { src: "/compare/housecall-pro.png", padded: true },
    source: "housecall_pro",
    kind: "Field service software for home service businesses",
    summary: "Housecall Pro is software for home service businesses across many trades to run scheduling, dispatching, invoicing and payments.",
    ai: "Housecall Pro's AI Team includes CSR AI, which answers calls, texts and chats around the clock and can book jobs (an optional add-on, according to its help center), alongside Analyst AI, Coach AI, Marketing AI and Help AI.",
    sources: [
      { label: "Housecall Pro: home page", url: "https://www.housecallpro.com/" },
      { label: "Housecall Pro: AI Team", url: "https://www.housecallpro.com/features/ai-team/" },
      { label: "Housecall Pro help: AI Team overview", url: "https://help.housecallpro.com/en/articles/9311875-ai-team-overview" },
      { label: "Housecall Pro help: CSR AI overview", url: "https://help.housecallpro.com/en/articles/9740104-csr-ai-overview" },
    ],
    rows: [],
    fitsBetter: [MULTI_TRADE, PHONE, OPERATE],
  },
  bookingkoala: {
    id: "bookingkoala",
    name: "BookingKoala",
    icon: { src: "/compare/bookingkoala.png", padded: true },
    source: "bookingkoala",
    kind: "Online booking platform for service businesses",
    summary: "BookingKoala is an online booking platform for service businesses, cleaning companies among them: booking forms for your website, scheduling and online payments.",
    ai: null,
    sources: [{ label: "BookingKoala: home page", url: "https://www.bookingkoala.com/" }],
    rows: bookingRows("BookingKoala", "Service businesses that take bookings online; cleaning is one of them."),
    fitsBetter: [BOOKING_ONLY, OPERATE],
  },
};

for (const competitor of [COMPETITORS.jobber, COMPETITORS["housecall-pro"]]) competitor.rows = fieldServiceRows(competitor.name, competitor.ai!);

export function competitor(id: string): Competitor | null {
  return (COMPARE_IDS as readonly string[]).includes(id) ? COMPETITORS[id as CompareId] : null;
}

/**
 * At a glance: Selestial and all three products in one short table, for /compare and the top of each page.
 * Every cell restates a fact already on the full pages (the summaries, AI lines and sources above); a "yes" or
 * "no" is only given where the maker's own pages say so. Where they say nothing, the cell says that.
 */
export type GlanceMark = "yes" | "no" | "not_described";
export type GlanceCell = { mark: GlanceMark | null; text: string };
export type GlanceColumn = "selestial" | CompareId;
export const GLANCE_COLUMNS: readonly GlanceColumn[] = ["selestial", ...COMPARE_IDS];

const NOT_DESCRIBED: GlanceCell = { mark: "not_described", text: "Not described on its pages" };

export const AT_A_GLANCE: { topic: string; cells: Record<GlanceColumn, GlanceCell> }[] = [
  {
    topic: "Built for",
    cells: {
      selestial: { mark: null, text: "Cleaning companies only" },
      jobber: { mark: null, text: "Many service trades, cleaning among them" },
      "housecall-pro": { mark: null, text: "Many home service trades" },
      bookingkoala: { mark: null, text: "Service businesses that take bookings online" },
    },
  },
  {
    topic: "Who does the daily work",
    cells: {
      selestial: { mark: null, text: `${released.length} AI agents, from your own records` },
      jobber: { mark: null, text: "Your team, in Jobber" },
      "housecall-pro": { mark: null, text: "Your team, in Housecall Pro" },
      bookingkoala: { mark: null, text: "Customers book; your team does the rest" },
    },
  },
  {
    topic: "AI answers customer texts",
    cells: {
      selestial: { mark: "yes", text: "Sales and Care, by text and email" },
      jobber: { mark: "yes", text: "AI Receptionist" },
      "housecall-pro": { mark: "yes", text: "CSR AI, also chat" },
      bookingkoala: NOT_DESCRIBED,
    },
  },
  {
    topic: "AI answers phone calls",
    cells: {
      selestial: { mark: "no", text: "Not today: text and email" },
      jobber: { mark: "yes", text: "AI Receptionist" },
      "housecall-pro": { mark: "yes", text: "CSR AI, an optional add-on" },
      bookingkoala: NOT_DESCRIBED,
    },
  },
  {
    topic: "Scheduling and payments",
    cells: {
      selestial: { mark: "yes", text: "Payments into your own Stripe account" },
      jobber: { mark: "yes", text: "Quotes, scheduling, invoicing, payments" },
      "housecall-pro": { mark: "yes", text: "Scheduling, dispatch, invoicing, payments" },
      bookingkoala: { mark: "yes", text: "Booking forms, scheduling, online payments" },
    },
  },
];

export const GLANCE_MOVING = "Moving from any of them is an export, not a connection: download your records as CSV files and Selestial's guided import reads them.";

/** The kinds of records, in the order the migration offers them. */
const ORDER: readonly Dataset[] = ["clients", "properties", "upcoming", "recurring", "cleaners", "invoices", "services", "quotes"];

/** Moving from another product: what its own help documents exporting, and what Selestial does with each. */
export function moving(id: CompareId) {
  const card = SOURCE_CARDS[COMPETITORS[id].source];
  const status = (dataset: Dataset) => card.guides[dataset]?.status ?? "unverified";
  const names = (wanted: "verified" | "unverified" | "none") => ORDER.filter((dataset) => card.guides[dataset] && status(dataset) === wanted).map((dataset) => DATASET_INFO[dataset].label.toLowerCase());
  return {
    summary: card.summary,
    documented: names("verified"),
    unconfirmed: names("unverified"),
    noExport: names("none"),
    reviewed: card.reviewed,
    imports: ORDER.map((dataset) => ({ label: DATASET_INFO[dataset].label, does: DATASET_INFO[dataset].imports })),
    noPasswords: NO_PASSWORDS,
  };
}

const NO_PASSWORDS = "Selestial never asks for your password to another system, or for card details.";

export const COMPARE_DISCLOSURE = `Written by Selestial. What other products do is taken from their makers' own public pages as they read on ${CHECKED_ON_WORDS}, linked on each page, and may have changed since. Product names and icons are trademarks of their owners, shown only to identify their products; Selestial isn't affiliated with or endorsed by them.`;

export const COMPARE_HUB = {
  title: "Selestial compared",
  headline: "Software you run, or agents that run the work.",
  lead: "Most cleaning companies run on scheduling, booking or field service software that their team operates every day. Selestial gives cleaning companies AI agents that carry that work forward from their own records, within the permissions the owner sets. Here's how it compares with the software owners ask us about most, including where the other product may suit you better.",
  description: "How Selestial's AI agents for cleaning companies compare with Jobber, Housecall Pro and BookingKoala: what each is built for, how the work gets done, AI, and moving your records over.",
} as const;

/** Questions each comparison page answers, from the facts above. */
export function compareFaq(id: CompareId): { q: string; a: string }[] {
  const c = COMPETITORS[id];
  return [
    {
      q: `Is Selestial a replacement for ${c.name}?`,
      a: `It can be for a cleaning company. Selestial includes ${SELESTIAL.workspace.charAt(0).toLowerCase()}${SELESTIAL.workspace.slice(1)} Companies moving from ${c.name} bring their records over with a guided import. ${c.ai ? `If you run more than cleaning, or want an AI to answer your phone calls, ${c.name} may suit you better.` : `If you mainly need a booking form and a calendar, ${c.name} may suit you better.`}`,
    },
    {
      q: `Does Selestial connect to ${c.name}?`,
      a: `No. You export your records from ${c.name} as CSV files and upload them to Selestial, which only reads them: nothing changes in ${c.name}. ${NO_PASSWORDS}`,
    },
    { q: "What does Selestial cost?", a: `${SELESTIAL.price} Text messages, calls and other outside services are measured separately and priced openly.` },
  ];
}
