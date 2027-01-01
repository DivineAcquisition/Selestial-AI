/**
 * Tutorials: the one list of every tutorial Selestial can offer an owner, and where each one is offered. Two
 * families share it: migration tutorials (moving records in from another system, below) and the setup
 * guides (Selestial's own screens, in setup.ts, platform "selestial"). Pure data, shared by the server (publication, analytics) and the screens.
 *
 * What lives here is what a tutorial says and where its sources are. What staff change without a release
 * lives in Convex (tutorialSettings): the publication state and the media version. A screen asks for a
 * tutorial by placement, never by file, so a new video version reaches every screen at once.
 *
 * Every step below is taken from the platform's own help article, read on the date in `docsCheckedOn`.
 * `interfaceVerifiedOn` is set only once the steps were followed in a real (demo) account. A tutorial is not
 * published until both are true and its media has been reviewed; until then an owner is offered the
 * platform's own article and a way to ask for help, never a guess.
 */

import type { Area } from "../support/requestCatalog";
import { LIBRARY_GUIDES } from "./library";
import { SETUP_TUTORIALS } from "./setup";
import { siteMedia } from "./siteMedia";

export const PLATFORMS = ["jobber", "housecall_pro", "bookingkoala", "gohighlevel", "spreadsheet", "selestial"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_WORDS: Record<Platform, string> = {
  jobber: "Jobber",
  housecall_pro: "Housecall Pro",
  bookingkoala: "BookingKoala",
  gohighlevel: "GoHighLevel",
  spreadsheet: "a spreadsheet",
  selestial: "Selestial",
};

/** What an owner is trying to bring in, or check. One tutorial does one task. */
export const TASKS = ["customers", "properties", "appointments", "recurring", "team", "history", "spreadsheet_prep", "import_errors", "review", "company_setup", "setup_clients", "setup_cleaners", "setup_communication", "setup_agents", "setup_booking_form", "setup_first_booking", "help_guide"] as const;
export type Task = (typeof TASKS)[number];

export const TASK_WORDS: Record<Task, string> = {
  customers: "Clients",
  properties: "Properties and service addresses",
  appointments: "Upcoming appointments",
  recurring: "Recurring service",
  team: "Cleaners and team",
  history: "Invoices and service history",
  spreadsheet_prep: "Preparing a spreadsheet",
  import_errors: "Fixing import errors",
  review: "Reviewing imported records",
  company_setup: "Setting up your company",
  setup_clients: "Clients and upcoming work",
  setup_cleaners: "Cleaners",
  setup_communication: "Email and phone",
  setup_agents: "Agents",
  setup_booking_form: "Booking form",
  setup_first_booking: "First booking",
  help_guide: "Help guide",
};

/** Publication states. Only "published" is ever shown to an owner. */
export const STATES = ["draft", "ready_for_review", "published", "needs_update", "retired"] as const;
export type State = (typeof STATES)[number];

export const STATE_WORDS: Record<State, string> = {
  draft: "Draft",
  ready_for_review: "Ready for review",
  published: "Published",
  needs_update: "Needs update",
  retired: "Retired",
};

/** Where in the product a tutorial is offered. A screen names its placement; the catalog says what fits. */
export const PLACEMENTS = [
  "setup.source",
  "import.clients.upload",
  "import.clients.empty",
  "import.clients.unsupported",
  "import.clients.missing_columns",
  "import.properties.missing",
  "import.appointments",
  "import.recurring",
  "import.team",
  "import.history",
  "migration.review",
  "help",
  // Setup guides (setup.ts): beside the task they teach, and in the getting-started collections.
  "clients.directory",
  "migration.start",
  "cleaners.directory",
  "integrations.apps",
  "settings.messaging",
  "texting.setup",
  "agents.controls",
  "sales.booking_forms",
  "sales.internal_booking",
  "home.getting_started",
  "welcome",
  "services.home",
] as const;
export type Placement = (typeof PLACEMENTS)[number];

/** What the button under the player does. Every one leaves saved work as it is and imports nothing. */
export type TutorialAction =
  | { kind: "upload"; label: string; target: "clients" | "records" | "team" }
  | { kind: "template"; label: string; href: string; filename: string }
  | { kind: "open"; label: string; href: string }
  | { kind: "support"; label: string };

export type Source = { title: string; url: string; updated?: string };

export type Media = {
  /** Bumped whenever the footage or narration changes. Captions and poster carry the same version. */
  version: number;
  video: string;
  poster: string;
  captions: string;
  durationSeconds: number;
  /** The plain-text transcript beside the video, for download. The catalog's `transcript` is the same text. */
  transcript?: string;
};

export type Tutorial = {
  id: string;
  platform: Platform;
  task: Task;
  title: string;
  /** One sentence: what the owner will have at the end. */
  purpose: string;
  prerequisites: string[];
  /** Who can do it in the other system, in its own words. */
  role: string;
  /** Plan limits, in the platform's own words, or null when the platform states none. */
  plan: string | null;
  steps: string[];
  /** What comes out: the file type and how it arrives. */
  format: string;
  limitations: string[];
  sources: Source[];
  /** YYYY-MM-DD: the sources were read and the steps above match them. */
  docsCheckedOn: string;
  /** YYYY-MM-DD: the steps were followed in a real account. Null until then. */
  interfaceVerifiedOn: string | null;
  /** Bumped when the written steps change. */
  contentVersion: number;
  /** The state a new deployment starts in, before staff change it. */
  defaultState: State;
  placements: Placement[];
  action: TutorialAction;
  /** The reviewed narration, which is also the transcript. Null until the narration is approved. */
  transcript: string | null;
  /** The reviewed media in this release. Staff may point a tutorial at a newer version without a release. */
  media: Media | null;
  /** How the export's columns land in Selestial's import. Only where the importer's own matching was checked. */
  mapping?: { from: string; to: string }[];
  /** Problems owners meet with this export, and how to recover. */
  errors?: { problem: string; fix: string }[];
  /** Setup guides: their place in the getting-started series (1 is first). */
  order?: number;
  /** Setup guides: the shorter name used in the getting-started lists and the help card ("set up your services"). */
  short?: string;
  /** Help library guides (library.ts): who it's for, the Help & Support area it answers, and where to go next. */
  library?: LibraryInfo;
};

/** Who a help guide is written for. Every guide is readable by everyone; this says whose job the steps are. */
export const AUDIENCES = ["owner", "manager", "office"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_WORDS: Record<Audience, string> = { owner: "Owner", manager: "Managers", office: "Office" };

/**
 * A related link on a help guide: a page in the workspace ("/app/…"), or another tutorial by id, which opens
 * in the same guide window (so a setup video is offered only where one exists and is published).
 */
export type RelatedLink = { label: string; href: string };

export type LibraryInfo = {
  /** The Help & Support area (lib/support/requestCatalog.ts AREAS) this guide answers. */
  area: Area;
  audience: Audience[];
  related: RelatedLink[];
  /** YYYY-MM-DD: every step was checked against the screens in this release. */
  reviewedOn: string;
};

/**
 * Staff can edit a help guide's words without a release (convex/tutorials.ts, tutorialContent). A guide whose
 * last review is older than this is flagged for staff and is never given to the support assistant.
 */
export const LIBRARY_REVIEW_DAYS = 180;

/** A related link must stay inside the workspace, or name a tutorial in this catalog. */
export function relatedLinkProblem(link: RelatedLink): string | null {
  if (!link.label.trim() || link.label.length > 60) return "Each related link needs a label of up to 60 characters.";
  if (link.href.startsWith("tutorial:")) return tutorialById(link.href.slice("tutorial:".length)) ? null : `There is no tutorial "${link.href.slice(9)}".`;
  if (!/^\/app(\/[A-Za-z0-9\-_/]*)?(\?[A-Za-z0-9\-_=&]*)?$/.test(link.href)) return "Related links must be a workspace page (starting /app) or tutorial:<id>.";
  return null;
}

/** Whether a help guide's last review is too old for the support assistant to rely on. */
export function reviewDue(reviewedOn: string, now: number): boolean {
  const at = Date.parse(`${reviewedOn}T00:00:00Z`);
  return !Number.isFinite(at) || now - at > LIBRARY_REVIEW_DAYS * 86_400_000;
}

/**
 * Publishing a written guide without a walkthrough in a real account is allowed only after staff confirm
 * each of these, in the staff console. It is shown to owners as a written guide checked against the
 * platform's documentation, never as a verified walkthrough, and it can carry no video.
 */
export const WRITTEN_CRITERIA = [
  "Every step matches the platform's current help article, opened on the day of this review.",
  "The role and plan requirements are copied from the article, or say plainly that they are unknown.",
  "The limitations say what was not followed in a real account.",
  "The field mapping matches what Selestial's importer does with this export.",
  "No video or narration is attached.",
] as const;
/** A written guide must have been checked against its sources this recently to be published. */
export const WRITTEN_MAX_AGE_DAYS = 120;

const CLIENT_MAPPING = [
  { from: "Name, or First Name and Last Name", to: "Client name (first and last names are joined)" },
  { from: "Email / E-mails", to: "Email" },
  { from: "Phone / Mobile / Main Phone", to: "Phone" },
  { from: "Street, City, State, ZIP", to: "Property address (only when all four are present)" },
  { from: "The other system's client ID", to: "ID in the old system, so a second import skips clients already brought in" },
];
const CLIENT_ERRORS = [
  { problem: "Selestial says the spreadsheet can't be read.", fix: "Older Excel (.xls) and Numbers files aren't read. Open the file, save it as Excel (.xlsx) or CSV, and add it again." },
  { problem: "Columns weren't matched.", fix: "On the mapping step, choose the column for each detail yourself. Selestial's guesses are suggestions." },
  { problem: "Some clients were skipped as possible duplicates.", fix: "Review each one: add it anyway only if it's a different client." },
  { problem: "Clients came in without a property.", fix: "A property is created only with street, city, state and ZIP. Add the missing parts in the file and import again; clients already imported are skipped." },
];

const SUPPORT: TutorialAction = { kind: "support", label: "Get migration help" };
const UPLOAD_CLIENTS: TutorialAction = { kind: "upload", label: "Upload your client file", target: "clients" };
const UPLOAD_RECORDS: TutorialAction = { kind: "upload", label: "Upload the file you downloaded", target: "records" };


const JOBBER_CLIENT_EXPORT: Source = { title: "Jobber: Export client information", url: "https://help.getjobber.com/hc/en-us/articles/115009619328-Export-Client-Information", updated: "2026-10-29" };
const JOBBER_REPORTS: Source = { title: "Jobber: Reports basics", url: "https://help.getjobber.com/en/articles/reports-basics", updated: "2026-10-29" };
const HCP_EXPORT: Source = { title: "Housecall Pro: How to Import & Export Jobs and Customers", url: "https://help.housecallpro.com/en/articles/6797101-how-to-import-export-jobs-and-customers", updated: "2026-07-21" };
const HCP_JOB_LIST: Source = { title: "Housecall Pro: Job & Estimate List Reporting", url: "https://help.housecallpro.com/en/articles/8241575-customers-create-jobs-estimates-reports", updated: "2026-07-16" };
const BK_CUSTOMERS: Source = { title: "BookingKoala: How to export customer data", url: "https://help.bookingkoala.com/help/how-to-export-customer-data" };
const BK_PROVIDERS: Source = { title: "BookingKoala: How to export provider data", url: "https://help.bookingkoala.com/help/how-to-export-provider-data" };
const BK_CHANGELOG: Source = { title: "BookingKoala changelog (Booking CSV export)", url: "https://feedback.bookingkoala.com/changelog/" };

const CHECKED = "2026-11-20";
/** Re-read against the help article on this date (the steps were unchanged). */
const RECHECKED = "2026-11-22";
const GHL_EXPORT: Source = { title: "HighLevel: How to Export Contacts to a CSV in HighLevel", url: "https://help.gohighlevel.com/support/solutions/articles/48001238482-contacts-export-as-csv-upgrade", updated: "2025-12-24" };

const BASE_TUTORIALS: Tutorial[] = [
  // ── Selestial itself ───────────────────────────────────────────────────────────────────────────
  {
    id: "setup-company",
    // Setup guide 1 of 6 (the others are in setup.ts).
    order: 1,
    short: "set up your company",
    platform: "spreadsheet",
    task: "company_setup",
    title: "Set up your company and find your first result",
    purpose: "Tell Selestial what it needs to know, then open the first piece of work it drafts for you.",
    prerequisites: ["You are the Owner of the company."],
    role: "An Owner.",
    plan: null,
    steps: [
      "Enter your company name and check the time zone. Bookings, reminders and deadlines follow this clock.",
      "Pick the agents you want help from. Or open Or tell us in your own words, and add what Selestial suggests.",
      "Give your website and Selestial reads its pages for you. No website? Choose I don't have a website.",
      "Check what it found, or say where you're based, then choose what you clean.",
      "Answer each agent's questions, one at a time. If prices aren't settled, choose I'll finish pricing later. Do the rest later skips the other agents' questions.",
      "Look at what they'll make. Press a sheet to read it, and choose Edit details to correct something.",
      "Choose Build my workspace. It prepares private drafts only: nothing is published, sent or spent.",
      "Open a draft from the results. Later, find them all on Home, under Ready for your review.",
      "When you're ready to take bookings, open Settings, then Company profile, and add the ZIP codes you serve and your booking hours.",
    ],
    format: "Nothing to download.",
    limitations: ["The company in the video, Juniper Cleaning Co., is fictional.", "Prices in a new draft are examples. Confirm or replace them before you publish.", "Saving booking hours and ZIP codes changes which new bookings are accepted. Each cleaner's own availability still applies."],
    sources: [{ title: "Selestial setup (in product)", url: "/app/setup" }],
    docsCheckedOn: "2026-12-26",
    interfaceVerifiedOn: "2026-12-26",
    contentVersion: 4,
    defaultState: "published",
    placements: ["welcome", "help"],
    action: { kind: "open", label: "Set up services", href: "/app/services" },
    transcript: "What do I need to tell Selestial, before it can help me? Less than you'd think. Let's set up a cleaning company, and get to a first piece of work you can open.\n\nStart with your company name, the way your customers know it. Then look at the time zone. Selestial reads it from your device. Change it if your business runs on a different clock.\n\nHere's why that matters. Book a clean for nine in the morning, and it's nine on your company's clock. Reminders and deadlines follow it too. With the wrong time zone, all of it runs an hour early, or an hour late.\n\nAgree to the terms, and choose Create company.\n\nSelestial's agents each take one kind of work. So pick the work you want help with. This owner needs quotes answered, and jobs covered. That's Sales, and Dispatch. Not sure who you need? Say it in your own words, and Selestial suggests who can help.\n\nYou'll get help with both. But one is prepared first, so choose the one that would change your week. For this owner, that's answering leads and preparing quotes.\n\nNext, your website. Enter it, and choose Read it. Selestial shows you what it found, and uses it only after you choose That's right. We don't have one yet, and that's fine. Choose I don't have a website.\n\nThen, where you're based. Your name and time zone are already here, so just check them. And the kinds of cleaning you do. We look after homes, and small offices too.\n\nNow each agent asks its own questions, one at a time. Sales goes first. If your prices aren't settled, choose I'll finish pricing later. It won't hold you up. Say how often you'd like customers to come back, and how you price a clean. Then how new customers reach you, and the areas you serve. Skip anything you're not sure of. Dispatch has questions too, and those can wait. Choose Do the rest later.\n\nBefore anything is prepared, you see what each agent will make. Press a sheet to read it. Here's what we clean, what a customer will be asked, and one decision still open: our rates.\n\nNow, one detail is wrong. We also clean in Pflugerville, and it isn't here. Choose Edit details. It takes you back through your answers. Continue to the one that's wrong, and change it. This line helps Sales answer, do you come to me? It doesn't limit who can book. That's set by the ZIP codes in your company profile.\n\nPress the sheet again. There it is. Now check what you're agreeing to. Setup only prepares private drafts. It publishes, sends, and spends nothing. If you don't have a plan yet, this page shows the plans that cover your team, and the price, before you pay. When that looks right, choose Build my workspace.\n\nIn a few moments, there's real work to look at. Open Everything they made. Seven drafts are ready for you to review. And two decisions are waiting on you. Dispatch can't cover a visit until you add cleaners and set up texting.\n\nLet's open one. This is our Standard clean, drafted from the answers we just gave. It says what's included, and it has a price. But it's an example price, and the page tells you so. It isn't live until you check it, and publish it. So that's our next decision. Is this what we charge?\n\nYou can stop here. Everything is saved. Return to setup, and choose Open my workspace. This is Home, and it's where you'll start from now on. Your drafts and decisions wait under Ready for your review. Choose Open beside any of them, and you're back in that draft. If your company is already in Selestial, begin right here, on Home. While setup is still open, choose Open setup to go back to your answers.\n\nYour turn. From Home, open the first item under Ready for your review. Then finish this sentence: before this goes live, I need to decide… Next, we'll check a price together.",
    media: siteMedia("setup-company", 3, 248.2),
  },
  {
    id: "setup-services",
    order: 2,
    short: "set up your services",
    platform: "spreadsheet",
    task: "company_setup",
    title: "Build a service and check what a customer will pay",
    purpose: "Test a home you've already priced, fix what doesn't match, and publish when the price is right.",
    prerequisites: ["Your company is set up."],
    role: "An Owner or a Manager.",
    plan: null,
    steps: [
      "Open Services and press a card that says Finish it. Selestial can write services from your setup, or you can add your own.",
      "Open Included to check the tasks and what isn't included. Open Team to check how long it takes.",
      "Open Price. To charge a different way, choose Another way. For offices you look at first, choose After you look.",
      "Beside the price, set the rooms of a home you've already priced. Try more shows every line of the total.",
      "If the total is wrong, change the amount that's off. It saves by itself. Then add one extra in Try more and check that only one line changed.",
      "Go back to the service and choose Finish it, say yes to the prices, then choose Check it. Read what's different, say why, and hold Hold to publish.",
      "Check the top of the service: it says live. Customers can book it online only after you also publish a booking form that offers it.",
    ],
    format: "Nothing to download.",
    limitations: ["The company in the video, Juniper Cleaning Co., is fictional, and so are its prices.", "The video was recorded before Services got its new look. The steps here are how it works now.", "Only an Owner can publish. A Manager sends it to the Owner.", "A service at $0 cannot be booked. Set a price before you publish."],
    sources: [{ title: "Selestial services (in product)", url: "/app/services" }],
    docsCheckedOn: "2026-12-24",
    interfaceVerifiedOn: "2026-12-24",
    contentVersion: 2,
    defaultState: "published",
    placements: ["services.home", "help"],
    action: { kind: "open", label: "Open Services", href: "/app/services" },
    transcript: "How do I make sure Selestial quotes a clean the way I price it? Test it on a home you already know the price of. Here's how.\n\nOpen Services. These are the drafts from setup. None of them can be booked yet. We'll start with the Standard clean, for homes. Choose Finish.\n\nFirst, a warning. These amounts are examples. Selestial doesn't know your market, so it won't publish them until you say they're right. We'll come back to this. Close it, and look at the service itself.\n\nStart with what the price buys. What's included, room by room, and just as important, what isn't. Further down, how long it takes. Two hours of cleaner time for a small home, and more for each extra room. That's what your schedule will hold.\n\nNow, how you charge. We price homes by bedrooms and bathrooms, so we'll stay with that. The base price covers one bedroom and one bathroom. Each extra room adds its own amount.\n\nYour business may work differently. If every clean costs the same, choose Fixed price. If size is what matters, choose Size bands. And if you price offices after a walkthrough, open More ways to price, and choose Custom quote. Customers ask for a price, instead of booking one.\n\nHere's the test. Think of a home you've already priced. Ours has three bedrooms and two bathrooms, and we charge one ninety-five. The preview already shows a three bedroom, two bathroom home. It says one eighty-five. That's ten dollars short. How it adds up shows you why. The rooms are right. It's the base price that's low.\n\nSo change the base price, from one twenty, to one thirty. And now it matches: one ninety-five. That's our price, for a home we know.\n\nNow change one thing. Open Try an example job, and add the inside of the oven. The total goes up to two thirty. Look at the lines. The clean is still one ninety-five. The oven is thirty-five, once. If a charge appears here that you'd never ask for, this is where you catch it.\n\nThat's the whole check. Base price, plus two more bedrooms, plus one more bathroom. Then the extra, by itself. Every line should be one you'd be happy to explain on the phone.\n\nIf your prices aren't ready, leave the service as a draft. The booking form from your setup asks customers to request a quote, so nobody sees an example price.\n\nWhen the price is right, choose Review and publish. These are the amounts only you can confirm, extras and discounts included. Read each one. Then turn on These prices are right for my market. Say why you're making the change, and choose Publish.\n\nRead this before you choose Publish. New quotes and new visits will use this price. But customers can't book it online yet. Publishing a service never publishes a booking form. That's a separate decision, with its own approval. Here's how to check. At the top, live version one, used for new quotes and visits.\n\nSo remember the order. A draft is only yours. Publish the service, and your quotes use the price. Publish a booking form that offers it, and then customers can book.\n\nYour turn. Pick a home you've already priced, and enter it in Try an example job. Match the total. Then add one extra, and check that only one line changed. Next, we'll bring in your clients.",
    media: siteMedia("setup-services", 2, 210.1),
  },
  // ── Spreadsheet and Selestial (verified in Selestial itself) ──────────────────────────────────
  {
    id: "spreadsheet-prepare-clients",
    platform: "spreadsheet",
    task: "spreadsheet_prep",
    title: "Prepare a client spreadsheet for Selestial",
    purpose: "Get a .csv file of your clients that Selestial can read, with one client on each row.",
    prerequisites: ["Your client list in Excel, Google Sheets, Numbers or another spreadsheet."],
    role: "Anyone who can edit the spreadsheet. In Selestial, an Owner or Manager imports it.",
    plan: null,
    steps: [
      "Download Selestial's client template, or open your own spreadsheet.",
      "Keep one header row at the top, with one column for each detail: name, email, phone, street, city, state and ZIP.",
      "Put each client on their own row. A client with no address is still imported, without a property.",
      "Remove totals, blank rows and notes above the header.",
      "Save or download the sheet as CSV (.csv). In Google Sheets: File, Download, Comma-separated values.",
      "Return to Selestial and upload the file you just saved.",
    ],
    format: "A .csv file under 5 MB, up to 1,000 clients per file.",
    limitations: [
      "Selestial reads Excel (.xlsx) and CSV files. Save an older .xls or a .numbers file as one of those first.",
      "A property is created only when street, city, state and ZIP are all present.",
      "Importing a phone number or email is not permission to text or email that person.",
    ],
    sources: [{ title: "Selestial client import (in product)", url: "/app/setup?step=records" }],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: CHECKED,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["setup.source", "import.clients.upload", "import.clients.empty", "import.clients.unsupported", "import.clients.missing_columns", "import.properties.missing", "help"],
    action: { kind: "template", label: "Download the client template", href: "/templates/selestial-clients.csv", filename: "selestial-clients.csv" },
    transcript: null,
    media: null,
    mapping: CLIENT_MAPPING,
    errors: CLIENT_ERRORS,
  },
  {
    id: "spreadsheet-prepare-team",
    platform: "spreadsheet",
    task: "team",
    title: "Prepare a cleaner list for Selestial",
    purpose: "Get a .csv file of your cleaners that the cleaner import can read.",
    prerequisites: ["A list of your cleaners: name, and a phone or email for each."],
    role: "In Selestial, an Owner or Manager imports cleaners.",
    plan: null,
    steps: [
      "Download Selestial's cleaner template.",
      "Fill in one cleaner per row: name, employee or contractor, phone, email, service areas and skills.",
      "Separate several service areas or skills in one cell with a semicolon.",
      "Save the sheet as CSV (.csv).",
      "Return to Selestial, open Cleaners, Import, and choose the file.",
    ],
    format: "A .csv file, or rows pasted straight into the import.",
    limitations: ["Each new cleaner starts onboarding. Nobody is contacted because they were imported."],
    sources: [{ title: "Selestial cleaner import (in product)", url: "/app/cleaners/import" }],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["import.team", "help"],
    action: { kind: "template", label: "Download the cleaner template", href: "/templates/selestial-cleaners.csv", filename: "selestial-cleaners.csv" },
    transcript: null,
    media: null,
  },
  {
    id: "spreadsheet-prepare-records",
    platform: "spreadsheet",
    task: "appointments",
    title: "Prepare appointments, recurring service or history as a spreadsheet",
    purpose: "Get a .csv of visits, schedules or past invoices that Selestial can match to your clients.",
    prerequisites: ["Your clients are already imported, so each row can be matched to one."],
    role: "In Selestial, an Owner or Manager imports records.",
    plan: null,
    steps: [
      "Import your clients first.",
      "Download the template for what you are bringing in: appointments, recurring service or history.",
      "Give every row the client's name, and their email or phone, exactly as in your client list.",
      "Write dates as YYYY-MM-DD and times as HH:MM, for example 2026-12-03 and 09:30.",
      "Save the sheet as CSV (.csv), then upload it in Selestial.",
    ],
    format: "A .csv file under 5 MB, up to 1,000 rows per file.",
    limitations: ["Rows that match no client are listed for you to fix; they are never guessed.", "Imported appointments and schedules are kept for review. Nothing is booked or sent until you set it up."],
    sources: [{ title: "Selestial records import (in product)", url: "/app/setup?step=records" }],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["import.appointments", "import.recurring", "import.history", "help"],
    action: { kind: "template", label: "Download the appointments template", href: "/templates/selestial-appointments.csv", filename: "selestial-appointments.csv" },
    transcript: null,
    media: null,
  },
  {
    id: "selestial-fix-import-errors",
    platform: "spreadsheet",
    task: "import_errors",
    title: "Fix common import errors",
    purpose: "Understand why a row was held back and correct it in your file.",
    prerequisites: ["A file you have already checked in Selestial."],
    role: "An Owner or Manager.",
    plan: null,
    steps: [
      "Read the reason under each held-back row.",
      "\"It has no name\": choose the column that holds the client's name, or fill it in your file.",
      "\"The email doesn't look like an email address\": correct it, or clear the cell.",
      "\"May be an existing client\": leave it out, or tick Add anyway if it really is someone new.",
      "Fix the file, choose it again, and check it. Rows already imported are never added twice.",
    ],
    format: "The same .csv file, corrected.",
    limitations: ["Selestial never edits your file. Corrections happen in your spreadsheet."],
    sources: [{ title: "Selestial client import (in product)", url: "/app/setup?step=records" }],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: CHECKED,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["import.clients.missing_columns", "help"],
    action: SUPPORT,
    transcript: null,
    media: null,
  },
  {
    id: "selestial-review-imported",
    platform: "spreadsheet",
    task: "review",
    title: "Check your imported records",
    purpose: "Confirm what came in before any agent starts work.",
    prerequisites: ["At least one finished import."],
    role: "An Owner or Manager.",
    plan: null,
    steps: [
      "Read the import summary: how many were added, left as they were, and not imported.",
      "Open Clients and spot-check a few: name, contact details and property address.",
      "Open a client with a recurring schedule and read the schedule note brought from your old system.",
      "Fix anything wrong on the client itself. Importing again never adds the same client twice.",
    ],
    format: "Nothing to download.",
    limitations: ["Finishing setup starts no agent. Agents start only when you choose Start my agents."],
    sources: [{ title: "Selestial setup review (in product)", url: "/app/setup?step=review" }],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["migration.review", "help"],
    action: { kind: "open", label: "Open your clients", href: "/app/clients" },
    transcript: null,
    media: null,
  },

  // ── Jobber (steps from Jobber's help center; interface to be verified in a demo account) ───────
  {
    id: "jobber-export-clients",
    platform: "jobber",
    task: "customers",
    title: "Export your clients from Jobber",
    purpose: "Get a CSV of your Jobber clients, including their property addresses, to import into Selestial.",
    prerequisites: ["Sign in to Jobber on a computer.", "Have access to the email address you sign in to Jobber with."],
    role: "An admin user. Team members with the Reports permission can export some client data.",
    plan: "Jobber says client exporting is available on select plans.",
    steps: [
      "In Jobber, click Clients in the side navigation.",
      "In the top right corner, click More Actions.",
      "Select Export Clients.",
      "Under Choose export format, select CSV.",
      "Click Export. Jobber emails the file to you.",
      "Open the email, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent by email.",
    limitations: [
      "Each CSV holds up to 1,500 rows. A larger client list arrives as several files in the same email: import each one.",
      "Choosing tags exports only clients that have every selected tag.",
    ],
    sources: [JOBBER_CLIENT_EXPORT],
    mapping: CLIENT_MAPPING,
    errors: [{ problem: "Several files arrived in Jobber's email.", fix: "Jobber puts up to 1,500 rows in each file. Import each file; clients already imported are skipped." }, ...CLIENT_ERRORS],
    docsCheckedOn: RECHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["setup.source", "import.clients.upload", "import.clients.empty", "import.clients.unsupported", "import.properties.missing", "help"],
    action: UPLOAD_CLIENTS,
    transcript: null,
    media: null,
  },
  {
    id: "jobber-export-visits",
    platform: "jobber",
    task: "appointments",
    title: "Export upcoming visits from Jobber",
    purpose: "Get a CSV of your scheduled Jobber visits, with dates, clients and service addresses.",
    prerequisites: ["Import your Jobber clients first, so each visit can be matched to a client."],
    role: "An admin, or a user with View full client and property info, View all clients, View all jobs, Show pricing and View reports.",
    plan: "Jobber says reports are available on select plans.",
    steps: [
      "In Jobber, select Insights in the side navigation, then Reports.",
      "Under Work reports, select Visits.",
      "Set the date filter to the upcoming weeks you want to bring in.",
      "Click Export to CSV and choose all columns.",
      "Open the email from Jobber, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent to the email you sign in with.",
    limitations: ["Scheduled duration is in hours as a decimal (0.5 is half an hour)."],
    sources: [{ title: "Jobber: Visits report", url: "https://help.getjobber.com/en/articles/visits-report/", updated: "2026-10-29" }, JOBBER_REPORTS],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["import.appointments", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },
  {
    id: "jobber-export-recurring",
    platform: "jobber",
    task: "recurring",
    title: "Export recurring jobs from Jobber",
    purpose: "Get a CSV of your recurring Jobber jobs with each one's visit frequency and schedule dates.",
    prerequisites: ["Import your Jobber clients first."],
    role: "An admin, or a user with View all jobs, View reports and Show pricing.",
    plan: "Jobber says reports are available on select plans.",
    steps: [
      "In Jobber, select Insights in the side navigation, then Reports.",
      "Under Work reports, select Recurring jobs.",
      "Click Columns and make sure Visit frequency, Schedule start date and Schedule end date are shown.",
      "Click Export to CSV.",
      "Open the email from Jobber, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent to the email you sign in with.",
    limitations: ["Job costing is not in this report."],
    sources: [{ title: "Jobber: Recurring Jobs Report", url: "https://help.getjobber.com/hc/en-us/articles/20440772134807-Recurring-Jobs-Report", updated: "2026-11-12" }, JOBBER_REPORTS],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["import.recurring", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },
  {
    id: "jobber-export-invoices",
    platform: "jobber",
    task: "history",
    title: "Export invoices from Jobber",
    purpose: "Get a CSV of past Jobber invoices to keep as each client's history in Selestial.",
    prerequisites: ["Import your Jobber clients first."],
    role: "An admin, or a user with the Reports permission.",
    plan: "Jobber says reports are available on select plans.",
    steps: [
      "In Jobber, select Insights in the side navigation, then Reports.",
      "Under Financial reports, select Invoices.",
      "Choose the date range you want to keep.",
      "Click Email CSV.",
      "Open the email from Jobber, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent to the email you sign in with.",
    limitations: ["History is kept for reference only. Selestial does not collect or re-send these invoices."],
    sources: [{ title: "Jobber: Invoice and payment reports", url: "https://help.getjobber.com/en/articles/invoice-and-payment-reports", updated: "2026-10-29" }, JOBBER_REPORTS],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["import.history", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },

  // ── Housecall Pro ────────────────────────────────────────────────────────────────────────────
  {
    id: "hcp-export-customers",
    platform: "housecall_pro",
    task: "customers",
    title: "Export your customers from Housecall Pro",
    purpose: "Get a CSV of your Housecall Pro customers to import into Selestial.",
    prerequisites: ["Sign in to Housecall Pro on a computer.", "Have access to your email."],
    role: "Only employees listed as Admins can export the Customers list.",
    plan: null,
    steps: [
      "In Housecall Pro, select Customers in the left navigation bar.",
      "Click Actions on the right side.",
      "Select Export.",
      "Confirm your email address, then click Send file.",
      "Open the email from notifications@housecallpro.com, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent by email.",
    limitations: ["If the email has not arrived within an hour, check your spam folder."],
    sources: [HCP_EXPORT],
    mapping: CLIENT_MAPPING,
    errors: [{ problem: "The export email didn't arrive.", fix: "Housecall Pro sends it from notifications@housecallpro.com. Check spam after an hour, and that you're an Admin." }, ...CLIENT_ERRORS],
    docsCheckedOn: RECHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["setup.source", "import.clients.upload", "import.clients.empty", "import.clients.unsupported", "import.properties.missing", "help"],
    action: UPLOAD_CLIENTS,
    transcript: null,
    media: null,
  },
  {
    id: "hcp-export-jobs",
    platform: "housecall_pro",
    task: "appointments",
    title: "Export scheduled jobs from Housecall Pro",
    purpose: "Get a CSV of your upcoming Housecall Pro jobs to bring their dates into Selestial.",
    prerequisites: ["Import your Housecall Pro customers first."],
    role: "Only employees listed as Admins can export the Jobs list.",
    plan: null,
    steps: [
      "In Housecall Pro, click Jobs in the left navigation bar.",
      "Click Edit columns and include the customer, the scheduled date and the address.",
      "Click Filter, set the scheduled date to the upcoming weeks, then click Apply.",
      "Click Actions in the top right, then Export, then Send file.",
      "Open the email, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent to the email you sign in with.",
    limitations: ["The export follows the columns and filters you chose on the Jobs list."],
    sources: [HCP_JOB_LIST, HCP_EXPORT],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["import.appointments", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },
  {
    id: "hcp-export-recurring",
    platform: "housecall_pro",
    task: "recurring",
    title: "Export recurring jobs from Housecall Pro",
    purpose: "Get a CSV of your Housecall Pro jobs that shows which ones recur.",
    prerequisites: ["Import your Housecall Pro customers first."],
    role: "Only employees listed as Admins can export the Jobs list.",
    plan: null,
    steps: [
      "In Housecall Pro, click Jobs in the left navigation bar.",
      "Click Edit columns and turn on Recurring, along with the customer and scheduled date.",
      "Click Actions in the top right, then Export, then Send file.",
      "Open the email, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent to the email you sign in with.",
    limitations: ["Housecall Pro's help center does not describe how often each job repeats in the export. Check each schedule in Selestial before setting it up."],
    sources: [HCP_JOB_LIST],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["import.recurring", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },
  {
    id: "hcp-export-invoices",
    platform: "housecall_pro",
    task: "history",
    title: "Export jobs and invoices from Housecall Pro",
    purpose: "Get a CSV of past Housecall Pro jobs and invoices to keep as each customer's history.",
    prerequisites: ["Import your Housecall Pro customers first."],
    role: "Only employees listed as Admins can export the Jobs list.",
    plan: null,
    steps: [
      "In Housecall Pro, click Jobs in the left navigation bar.",
      "Click Filter, set the completed date range you want to keep, then click Apply.",
      "Click Actions in the top right, then Export, then Send file.",
      "Open the email, download the CSV, then return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, sent by email. Jobs and invoices come in the same file.",
    limitations: ["History is kept for reference only. Selestial does not collect or re-send these invoices."],
    sources: [HCP_EXPORT, HCP_JOB_LIST],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["import.history", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },

  // ── GoHighLevel (steps from HighLevel's help center; interface to be verified in an account) ───────
  {
    id: "ghl-export-contacts",
    platform: "gohighlevel",
    task: "customers",
    title: "Export your contacts from GoHighLevel",
    purpose: "Get a CSV of your HighLevel contacts to import into Selestial as clients.",
    prerequisites: ["Sign in to the HighLevel sub-account your clients are in, on a computer.", "Show the name, email, phone and address columns in your Contacts table: the export holds only the columns shown."],
    role: "HighLevel says only admin users can export contacts, and only Agency Admins and Location Admins can download completed exports.",
    plan: null,
    steps: [
      "In your HighLevel sub-account, open Contacts, then Smart Lists.",
      "Tick the contacts to export, or use Select All Contacts.",
      "Optional: click Manage Fields and choose the columns to include.",
      "Click More, then Export (or the three dots beside + Add Contact, then Export).",
      "Confirm in the export window and click Export. HighLevel prepares the file in the background.",
      "When it's ready, open Contacts, then Bulk Actions, and download the file with the down-arrow icon.",
      "Return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV, downloaded from Contacts › Bulk Actions. HighLevel keeps finished exports for 30 days.",
    limitations: [
      "The file holds only the columns visible in your Contacts table, so column names vary. Check each match on Selestial's mapping step.",
      "HighLevel's article doesn't say the export carries do-not-disturb or text opt-out status. Importing never counts as permission to text: anyone who opted out stays opted out only if you record it in Selestial.",
      "Notes longer than 255 characters are cut short in the export.",
      "Not yet followed in a real HighLevel account.",
    ],
    sources: [GHL_EXPORT],
    mapping: [
      { from: "First Name and Last Name", to: "Client name (joined)" },
      { from: "Email", to: "Email" },
      { from: "Phone", to: "Phone" },
      { from: "Address, City, State, Postal Code (if shown in your table)", to: "Property address (only when all four are present)" },
      { from: "Tags, custom fields", to: "Not imported. Leave them unmatched." },
    ],
    errors: [
      { problem: "The file has no address columns.", fix: "Show the address columns in your Contacts table (or choose them in Manage Fields) and export again." },
      { problem: "Export isn't offered.", fix: "HighLevel lets only admin users export. Ask an admin of the sub-account." },
      ...CLIENT_ERRORS,
    ],
    docsCheckedOn: "2026-11-22",
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "ready_for_review",
    placements: ["setup.source", "import.clients.upload", "import.clients.empty", "import.clients.unsupported", "import.clients.missing_columns", "help"],
    action: UPLOAD_CLIENTS,
    transcript: null,
    media: null,
  },

  // ── BookingKoala (help center could not be read from Selestial's servers; to be verified) ──────
  {
    id: "bk-export-customers",
    platform: "bookingkoala",
    task: "customers",
    title: "Export your customers from BookingKoala",
    purpose: "Get a CSV of your BookingKoala customers to import into Selestial.",
    prerequisites: ["Sign in to your BookingKoala admin dashboard on a computer."],
    role: "To be confirmed in a BookingKoala account.",
    plan: null,
    steps: [
      "In BookingKoala, open Customers, then Customers.",
      "Click Export.",
      "Choose the customers to include (for example active customers) and the fields to export.",
      "Export, then download the file from the link BookingKoala emails you.",
      "Return to Selestial and upload the file you just downloaded.",
    ],
    format: "CSV. BookingKoala's changelog says exports are emailed with a download link.",
    limitations: ["Not yet checked against BookingKoala's own help article or a real account."],
    sources: [BK_CUSTOMERS, BK_CHANGELOG],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["setup.source", "import.clients.upload", "import.clients.empty", "import.clients.unsupported", "help"],
    action: UPLOAD_CLIENTS,
    transcript: null,
    media: null,
  },
  {
    id: "bk-export-providers",
    platform: "bookingkoala",
    task: "team",
    title: "Export your providers from BookingKoala",
    purpose: "Get a CSV of your BookingKoala providers to import as cleaners.",
    prerequisites: ["Sign in to your BookingKoala admin dashboard on a computer."],
    role: "To be confirmed in a BookingKoala account.",
    plan: null,
    steps: [
      "In BookingKoala, open Providers, then Providers.",
      "Click Export and choose the providers and fields.",
      "Download the file, then return to Selestial, open Cleaners, Import, and choose it.",
    ],
    format: "CSV.",
    limitations: ["Not yet checked against BookingKoala's own help article or a real account."],
    sources: [BK_PROVIDERS],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["import.team", "help"],
    action: { kind: "upload", label: "Import your cleaners", target: "team" },
    transcript: null,
    media: null,
  },
  {
    id: "bk-export-bookings",
    platform: "bookingkoala",
    task: "appointments",
    title: "Export bookings from BookingKoala",
    purpose: "Get BookingKoala's booking CSV, with each booking's date, customer and occurrence.",
    prerequisites: ["Import your BookingKoala customers first."],
    role: "To be confirmed in a BookingKoala account.",
    plan: null,
    steps: ["To be written once the booking export is found and followed in a BookingKoala account."],
    format: "CSV. BookingKoala's changelog lists Booking Start/End Date Time, Location Details, Occurrence and City among its columns.",
    limitations: ["BookingKoala's help center does not say where the booking export is. Not verified."],
    sources: [BK_CHANGELOG],
    docsCheckedOn: CHECKED,
    interfaceVerifiedOn: null,
    contentVersion: 1,
    defaultState: "draft",
    placements: ["import.appointments", "import.recurring", "help"],
    action: UPLOAD_RECORDS,
    transcript: null,
    media: null,
  },
];

/**
 * Tasks a platform has no documented export for. The owner is told so plainly and offered the spreadsheet
 * route instead of a tutorial that would not work.
 */
export const NO_EXPORT: Partial<Record<Platform, Partial<Record<Task, string>>>> = {
  jobber: { team: "Jobber's help center has no export for team members. Use the cleaner template instead." },
  housecall_pro: { team: "Housecall Pro's help center has no export for employees. Use the cleaner template instead." },
};

export const TUTORIALS: Tutorial[] = [...BASE_TUTORIALS, ...SETUP_TUTORIALS, ...LIBRARY_GUIDES];

/** The help library: Selestial's own how-to and troubleshooting guides (library.ts). */
export const LIBRARY: Tutorial[] = TUTORIALS.filter((tutorial) => tutorial.library !== undefined);

/** The six setup guides in series order: Set up your company and Build your services and pricing (above), then setup.ts. */
export const SETUP_SERIES: Tutorial[] = TUTORIALS.filter((tutorial) => tutorial.order !== undefined).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

const BY_ID = new Map(TUTORIALS.map((tutorial) => [tutorial.id, tutorial]));

export function tutorialById(id: string): Tutorial | undefined {
  return BY_ID.get(id);
}

/** Which platform a placement is about, from what the owner chose or the file they gave. */
export function matches(tutorial: Tutorial, placement: Placement, platform: Platform | null): boolean {
  if (!tutorial.placements.includes(placement)) return false;
  if (placement === "help") return true;
  // A setup guide teaches Selestial itself, whatever system the owner came from.
  if (tutorial.platform === "selestial") return true;
  // Selestial's own tutorials (fixing errors, reviewing) fit any source; export tutorials only their own.
  if (tutorial.platform === "spreadsheet") return platform === null || platform === "spreadsheet" || tutorial.task === "import_errors" || tutorial.task === "review" || tutorial.task === "team";
  return tutorial.platform === platform;
}
