/**
 * The comparison pages (/compare and /compare/<product>): Selestial beside the software cleaning companies use
 * today. The Owner's decision of December 14, 2026: competitors may be named here, to compare products. Everywhere
 * else they are still named only inside the signed-in migration (docs/migration/00-migration.md), and they are never
 * presented as integrations: moving from one is an export and an import, not a connection.
 *
 * Rules for this file (docs/website/02-search-visibility.md):
 *  - What another product does comes from its maker's own public pages, linked beside the claim or under `sources`, as they
 *    read on `CHECKED_ON`. Nothing about its ratings, customer numbers or quality.
 *  - Its listed prices appear only in the "What does it cost?" answer (the Owner's brief of December 30, 2026, which
 *    asked for total cost where it can be verified), with its pricing page linked and add-ons named apart from plans.
 *  - "Not described on the pages we read" is as far as silence goes. It never means the product can't do it.
 *  - What Selestial does comes from the site's own content (agents, plan, migration facts), so it can't say more
 *    than the rest of the site.
 *  - Each page says where the other product may fit better. No claim of being better overall.
 */
import { DATASET_INFO, SOURCE_CARDS, type Dataset, type Source as MigrationSource } from "../../../convex/lib/migration/sources";
import { AGENT_PAGES, AGENT_PAGE_IDS } from "./agent-pages";
import { DEFAULT_SALE, listNames, pricesLine, trialLine, type Sale } from "./catalog";

export const COMPARE_PATH = "/compare";
/** When the other products' public pages were last read for these pages. */
export const CHECKED_ON = "2026-12-30";
export const CHECKED_ON_WORDS = "December 30, 2026";

export const COMPARE_IDS = ["jobber", "housecall-pro", "bookingkoala"] as const;
export type CompareId = (typeof COMPARE_IDS)[number];

export const comparePath = (id: CompareId) => `${COMPARE_PATH}/${id}`;

type Row = { topic: string; them: string; selestial: string };

type Source = { label: string; url: string };

/** What an owner asks about hiring, coverage and cost. Each answer about the other product links the page it came from. */
export type OwnerQuestion = { id: OwnerQuestionId; them: string; sources: Source[] };
export const OWNER_QUESTIONS = {
  hiring: "How do cleaners apply and get hired?",
  offers: "How does a cleaner get a job and accept it?",
  cover: "What happens when a cleaner calls out?",
  approval: "What can you hold back for your approval?",
  texting: "How are cleaners messaged?",
  setup: "What does getting started involve?",
  cost: "What does it cost?",
} as const;
export type OwnerQuestionId = keyof typeof OWNER_QUESTIONS;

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
  source: Extract<MigrationSource, "jobber" | "housecall_pro" | "bookingkoala">;
  /** One line: what kind of product it is. */
  kind: string;
  /** What it is, from its maker's own pages. */
  summary: string;
  /** Its AI features, from its maker's own pages, or null when its pages describe none we could confirm. */
  ai: string | null;
  sources: Source[];
  rows: Row[];
  /** Hiring, coverage and cost, one answer per question in OWNER_QUESTIONS. */
  work: OwnerQuestion[];
  /** Where it may suit a company better than Selestial. */
  fitsBetter: string[];
};

const released = AGENT_PAGE_IDS.filter((id) => AGENT_PAGES[id].status === "live").map((id) => AGENT_PAGES[id].name);
const upcoming = AGENT_PAGE_IDS.filter((id) => AGENT_PAGES[id].status !== "live").map((id) => AGENT_PAGES[id].name);

/** What Selestial is, in the words the rest of the site uses. */
export const SELESTIAL = {
  kind: "AI office software for cleaning companies",
  builtFor: "Cleaning companies only: residential, commercial and short-term rental turnover cleaning.",
  work: "Agents carry the daily work forward from your own records: answering inquiries, quoting, booking, offering visits to cleaners, following up with customers. They bring you the decisions you've said need you.",
  agents: `${released.length} released agents, each owning one area (${listNames(released)}), handing work to each other.${upcoming.length ? ` ${listNames(upcoming)} ${upcoming.length === 1 ? "is" : "are"} coming soon.` : ""}`,
  conversations: "Sales and Care answer customers by text and email, from the customer's real visits, plans and invoices.",
  workspace: "The workspace the agents work in: clients, properties, visits, schedules, invoices, and payments into your own Stripe account.",
} as const;

/** What Selestial costs, from the plans on sale now: the same ones the pricing page shows. */
export const selestialPrice = (sale: Sale = DEFAULT_SALE): string => [pricesLine(sale), trialLine(sale)].filter(Boolean).join(" ");

/** Selestial's side of the owner questions, the same on every page: what Recruiter and Dispatch do today (agent-answers.ts). */
export const SELESTIAL_WORK: Record<Exclude<OwnerQuestionId, "cost">, string> = {
  hiring: "Applications come from your own apply page, a Gmail inbox you connect or by hand. Recruiter checks each one against your requirements, follows up on missing answers and books interviews from your open times. You approve offers and mark each cleaner ready.",
  offers: "Dispatch texts one cleaner at a time, in your order, with a link. They open it and press Accept job: no app, no login. Whoever accepts first gets the visit.",
  cover: "The cleaner reports it from their job link. Dispatch checks who is free and qualified and prepares an offer for the next cleaner. If nobody accepts, the visit comes back to you, still on the schedule.",
  approval: "Every action has its own setting: Off, Ask me first, Act and notify me or Act automatically. Offers to cleaners and messages to applicants start on Ask me first.",
  texting: "By text, from a Selestial number once the carriers approve it, or from your own Quo number.",
  setup: "Launch is self-serve. On Operate, our team connects your tools for you. Moving years of history or custom work is quoted separately.",
};

/** Said on every comparison, so nobody finds out after signing up. */
export const SELESTIAL_LIMITS = [
  "It doesn’t answer phone calls. Sales and Care work by text and email.",
  "It doesn’t post jobs, search for applicants or run background checks.",
  "It can’t promise a replacement. Cleaners decide, and some days nobody can.",
  "Offers to cleaners go by text only, so you need an approved number or a Quo account first.",
] as const;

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

const NOT_FOUND_HIRING = (name: string) => `Not described on the ${name} feature, pricing and team pages we read. It publishes articles with hiring advice.`;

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
    ai: "Jobber AI includes a Receptionist, a paid add-on that answers customer calls and texts and can book visits or take messages, and an assistant you can ask about your own business.",
    sources: [
      { label: "Jobber: home page", url: "https://www.getjobber.com/" },
      { label: "Jobber: industries", url: "https://www.getjobber.com/industries/" },
      { label: "Jobber: AI Receptionist", url: "https://www.getjobber.com/features/ai-receptionist/" },
      { label: "Jobber: Jobber AI", url: "https://www.getjobber.com/features/ai/" },
    ],
    rows: [],
    work: [
      { id: "hiring", them: NOT_FOUND_HIRING("Jobber"), sources: [{ label: "Features", url: "https://www.getjobber.com/features/" }, { label: "Team management", url: "https://www.getjobber.com/features/team-management/" }] },
      { id: "offers", them: "Your office assigns the visit and the app alerts the person it’s assigned to. Accepting or declining a visit isn’t described on the pages we read.", sources: [{ label: "Scheduling", url: "https://www.getjobber.com/features/scheduling/" }] },
      { id: "cover", them: "Your office reschedules or reassigns the visit, and Jobber can notify the crew and the client of the change. A visit with nobody on it shows as Unassigned.", sources: [{ label: "Cleaning software", url: "https://www.getjobber.com/industries/cleaning-business-software/" }, { label: "Help: jobs and visits", url: "https://help.getjobber.com/en/articles/job-basics/" }] },
      { id: "approval", them: "Its Receptionist asks before it does anything you haven’t switched on. Assigning work is your office’s to do.", sources: [{ label: "Help: Receptionist", url: "https://help.getjobber.com/en/articles/receptionistpowered-by-jobber-ai/" }] },
      { id: "texting", them: "Alerts to the team are described as notifications in the Jobber app. Two-way texting is described for customers, from the Grow plan.", sources: [{ label: "Help: app notifications", url: "https://help.getjobber.com/en/articles/push-notifications-from-the-jobber-app/" }, { label: "Pricing", url: "https://www.getjobber.com/pricing/" }] },
      { id: "setup", them: "Onboarding sessions depend on the plan: none on Core, two on Connect, three on Grow and unlimited on Plus. You can pay month to month or commit to a year.", sources: [{ label: "Pricing", url: "https://www.getjobber.com/pricing/" }] },
      { id: "cost", them: "With annual billing, its plans started at $29 a month for Core, $99 for Connect, $149 for Grow and $399 for Plus. Paying month to month costs more, and so does a larger team. Receptionist is an add-on at $99 a month.", sources: [{ label: "Pricing", url: "https://www.getjobber.com/pricing/" }] },
    ],
    fitsBetter: [MULTI_TRADE, PHONE, OPERATE],
  },
  "housecall-pro": {
    id: "housecall-pro",
    name: "Housecall Pro",
    icon: { src: "/compare/housecall-pro.png", padded: true },
    source: "housecall_pro",
    kind: "Field service software for home service businesses",
    summary: "Housecall Pro is software for home service businesses across many trades to run scheduling, dispatching, invoicing and payments.",
    ai: "Housecall Pro's AI Team is CSR AI, Analyst AI, Coach AI, Marketing AI and Help AI. CSR AI answers customer calls around the clock and can book jobs; that call answering is a paid add-on. Its AI Team page lists answering texts as coming soon.",
    sources: [
      { label: "Housecall Pro: home page", url: "https://www.housecallpro.com/" },
      { label: "Housecall Pro: AI Team", url: "https://www.housecallpro.com/features/ai-team/" },
      { label: "Housecall Pro help: AI Team overview", url: "https://help.housecallpro.com/en/articles/9311875-ai-team-overview" },
      { label: "Housecall Pro help: CSR AI overview", url: "https://help.housecallpro.com/en/articles/9740104-csr-ai-overview" },
    ],
    rows: [],
    work: [
      { id: "hiring", them: NOT_FOUND_HIRING("Housecall Pro"), sources: [{ label: "Features", url: "https://www.housecallpro.com/features/" }, { label: "Help: interviewing advice", url: "https://help.housecallpro.com/en/articles/9912767-interviewing-and-crafting-job-descriptions-best-practices-for-home-services-businesses" }] },
      { id: "offers", them: "Your office assigns the job and the employee gets a notification in the app. Accepting or declining an ordinary job isn’t described on the pages we read.", sources: [{ label: "Help: employee notifications", url: "https://help.housecallpro.com/en/articles/941117-troubleshooting-employee-push-notifications-mobile-app" }] },
      { id: "cover", them: "A job can be left Unassigned, and your office reassigns it by hand.", sources: [{ label: "Help: scheduling jobs", url: "https://help.housecallpro.com/en/articles/6758788-scheduling-jobs-and-estimates" }] },
      { id: "approval", them: "Admins choose who gets each kind of notification and how. Assigning work is your office’s to do.", sources: [{ label: "Help: Notification Center", url: "https://help.housecallpro.com/en/articles/9270072-notification-center" }] },
      { id: "texting", them: "Job alerts to employees are described as notifications in its app.", sources: [{ label: "Help: employee notifications", url: "https://help.housecallpro.com/en/articles/941117-troubleshooting-employee-push-notifications-mobile-app" }] },
      { id: "setup", them: "No long-term contract. A dedicated onboarding specialist is listed with the MAX plan.", sources: [{ label: "Pricing", url: "https://www.housecallpro.com/pricing/" }] },
      { id: "cost", them: "Month to month, its pricing page listed Basic at $79 for one user, Essentials at $189 for five and MAX at $329 for eight, then $35 for each extra user. Annual billing is less. CSR AI call answering is an add-on; we didn’t find its price.", sources: [{ label: "Pricing", url: "https://www.housecallpro.com/pricing/" }] },
    ],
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
    work: [
      { id: "hiring", them: "Its hiring module has application forms that can turn away people who don’t qualify, a list of prospects, quizzes, interviews and contracts. The Growing plan has the forms and prospects; the rest needs Premium.", sources: [{ label: "Help: hiring module", url: "https://help.bookingkoala.com/help/hiring-module-overview" }, { label: "Help: interviews", url: "https://help.bookingkoala.com/help/how-to-schedule-interviews" }] },
      { id: "offers", them: "You choose: assign bookings automatically, or invite cleaners one at a time in priority order to accept or decline, with the wait you set. You can also let them grab open jobs from their own dashboard.", sources: [{ label: "Help: three types of scheduling", url: "https://help.bookingkoala.com/help/three-types-of-scheduling" }] },
      { id: "cover", them: "Your office puts the booking in the unassigned folder. From there you can alert the cleaners you pick by email, text or app, and one of them can grab it.", sources: [{ label: "Help: the unassigned folder", url: "https://help.bookingkoala.com/help/the-unassigned-folder-and-waitlist-settings" }, { label: "Help: using the unassigned folder", url: "https://help.bookingkoala.com/help/using-the-unassigned-folder" }] },
      { id: "approval", them: "You set how bookings are assigned, how long each cleaner has to answer and who may take open jobs.", sources: [{ label: "Help: scheduling settings", url: "https://help.bookingkoala.com/help/setting-up-your-store-options-scheduling-tab" }] },
      { id: "texting", them: "By email, app or text. Texts are in the Growing and Premium plans and go through a Twilio account you connect.", sources: [{ label: "Help: notifications", url: "https://help.bookingkoala.com/help/notifications-overview" }] },
      { id: "setup", them: "No contract and no setup fee for general help. For setting up a whole store, it refers you to a third party.", sources: [{ label: "Pricing", url: "https://www.bookingkoala.com/pricing" }] },
      { id: "cost", them: "Its pricing page listed plans starting at $27 a month for Starter, $57 for Growing and $197 for Premium, rising with the number of providers. Twilio is a separate account.", sources: [{ label: "Pricing", url: "https://www.bookingkoala.com/pricing" }] },
    ],
    fitsBetter: [
      BOOKING_ONLY,
      "You want a website and booking form as the center of the business, with cleaners picking up jobs from their own dashboard.",
      "Its accept-or-decline scheduling already covers your call-outs, and your office is happy to run the rest.",
      "You want the lowest starting price. Its listed plans begin below Selestial’s.",
      OPERATE,
    ],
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
      "housecall-pro": { mark: "no", text: "Website chat; texts listed as coming soon" },
      bookingkoala: NOT_DESCRIBED,
    },
  },
  {
    topic: "AI answers phone calls",
    cells: {
      selestial: { mark: "no", text: "Not today: text and email" },
      jobber: { mark: "yes", text: "AI Receptionist, an add-on" },
      "housecall-pro": { mark: "yes", text: "CSR AI, an add-on" },
      bookingkoala: NOT_DESCRIBED,
    },
  },
  {
    topic: "Takes and screens cleaner applications",
    cells: {
      selestial: { mark: "yes", text: "Recruiter, against your requirements" },
      jobber: NOT_DESCRIBED,
      "housecall-pro": NOT_DESCRIBED,
      bookingkoala: { mark: "yes", text: "Hiring module; interviews on Premium" },
    },
  },
  {
    topic: "Cleaners accept or decline a job offer",
    cells: {
      selestial: { mark: "yes", text: "From a link in a text" },
      jobber: NOT_DESCRIBED,
      "housecall-pro": NOT_DESCRIBED,
      bookingkoala: { mark: "yes", text: "From an invitation, one at a time" },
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
  description: "Selestial beside Jobber, Housecall Pro and BookingKoala for a cleaning company: hiring, job offers, call-outs, approvals, cost and moving over.",
} as const;

/** The page's search description, and its structured data's. */
export const compareDescription = (c: Competitor): string => `Selestial and ${c.name} for a cleaning company: hiring cleaners, job offers, last-minute call-outs, approvals, cost, and when ${c.name} fits better.`;

/** Questions each comparison page answers, from the facts above. */
export function compareFaq(id: CompareId, sale: Sale = DEFAULT_SALE): { q: string; a: string }[] {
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
    { q: "What does Selestial cost?", a: `${selestialPrice(sale)} Text messages, calls and other outside services are measured separately and priced openly.` },
  ];
}
