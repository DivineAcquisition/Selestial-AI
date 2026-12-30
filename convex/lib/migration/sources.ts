/**
 * Where an owner's records are now, and how to get each kind of record out of there. Shown only inside the
 * signed-in Move to Selestial flow (src/components/app/migration). These systems are migration sources, never
 * integrations: the Integrations catalog (src/lib/app/integrations.ts) must not list them, and a test keeps the
 * two apart.
 *
 * For every source and dataset the guide keeps three facts apart:
 *  - Can export from the old platform: what the platform's own help center documents (`export`). Steps are
 *    published only when they were checked against that official page; `reviewed` is the date they were checked.
 *    Anything not confirmed is marked "Steps awaiting verification" and falls back to the general CSV steps.
 *  - Can import into Selestial: what Selestial's importer actually does with that dataset (`DATASET_INFO`).
 *  - Needs manual setup: what the owner sets up in Selestial by hand, because the importer doesn't rebuild it.
 *
 * Selestial never asks for a password to another system or for card details.
 */
import type { FileKind } from "./rules";

export const SOURCES = ["jobber", "housecall_pro", "bookingkoala", "launch27", "zenmaid", "other", "spreadsheet", "assisted", "instant_shine"] as const;
export type Source = (typeof SOURCES)[number];

/** The sources an owner chooses from, in order. "spreadsheet" stays valid for migrations saved before it was folded into "other". */
export const CHOOSABLE: readonly Source[] = ["jobber", "housecall_pro", "bookingkoala", "launch27", "zenmaid", "other"];

/** The kinds of records an owner can choose to bring over. The first four are offered first. */
export const DATASETS = ["clients", "properties", "services", "upcoming", "cleaners", "recurring", "quotes", "invoices"] as const;
export type Dataset = (typeof DATASETS)[number];
export const FIRST_DATASETS: readonly Dataset[] = ["clients", "properties", "services", "upcoming"];

/** What Selestial's importer does with a dataset, whatever system it came from. */
export type ImportLevel = "imports" | "imports_held" | "review" | "reference" | "not_imported";

export const IMPORT_LABEL: Record<ImportLevel, string> = {
  imports: "Imports",
  imports_held: "Imports, held",
  review: "Imports after review",
  reference: "For reference only",
  not_imported: "Not imported",
};

export const DATASET_INFO: Record<Dataset, { label: string; kinds: FileKind[]; level: ImportLevel; imports: string; manual: string | null }> = {
  clients: {
    label: "Clients",
    kinds: ["customers"],
    level: "imports",
    imports: "Imported as clients. Certain duplicates are matched for you; the rest are shown with the reason and wait for your choice. Opt-outs are kept; no permission to text or email is created.",
    manual: null,
  },
  properties: {
    label: "Properties",
    kinds: ["properties"],
    level: "imports",
    imports: "Imported as service addresses, linked to a client only when exactly one client fits. Access notes come over for Owners and Managers.",
    manual: null,
  },
  services: {
    label: "Services",
    kinds: ["services"],
    level: "not_imported",
    imports: "Not created as Selestial services. Your service names are matched to the services you set up, so visits and schedules land on the right one.",
    manual: "Set up your services and prices in Services before importing visits or recurring work. You can paste or import a price list there.",
  },
  upcoming: {
    label: "Upcoming work",
    kinds: ["bookings"],
    level: "imports_held",
    imports: "Imported as upcoming visits and held until you release them. While held, no cleaner is assigned, nobody is messaged, nothing is charged, and a visit already on a schedule isn't booked twice.",
    manual: null,
  },
  cleaners: {
    label: "Cleaners",
    kinds: ["cleaners"],
    level: "imports_held",
    imports: "Imported as team members in onboarding, held. No invitation or text is sent until you release them.",
    manual: "Invite each cleaner and check their pay and documents in Cleaners once you release the team.",
  },
  recurring: {
    label: "Recurring schedules",
    kinds: ["recurring"],
    level: "review",
    imports: "A schedule is rebuilt only when its frequency is one Selestial repeats exactly (weekly, every 2 or 4 weeks, monthly). Anything else waits in Review & fix. Plans are held, so no future visits are booked until you release them.",
    manual: "An export that lists recurring jobs doesn't prove the repeat rule or the future visits. Check each schedule that waits for review, and set unusual ones (twice a week, every 3 weeks) up by hand.",
  },
  quotes: {
    label: "Quotes",
    kinds: ["other"],
    level: "not_imported",
    imports: "Not imported. The file is kept with your migration and listed as not transferred.",
    manual: "Send open quotes again from Selestial, or keep the export for reference.",
  },
  invoices: {
    label: "Invoices",
    kinds: ["balances", "history"],
    level: "reference",
    imports: "Only unpaid balances come over, as opening balances by old invoice number, for reference. They are never charged, sent, reminded or turned into Selestial invoices. Past visits can be kept as read-only history.",
    manual: "Collect open balances the way you do today, or send new invoices from Revenue.",
  },
};

export type ExportGuide = {
  /** verified: steps checked against the platform's own help page on `reviewed`. unverified: not confirmed, so no menu steps are claimed. none: the platform's help documents no export for it. */
  status: "verified" | "unverified" | "none";
  steps: string[];
  permission: string | null;
  delivery: "download" | "email" | "unknown";
  help: { title: string; url: string } | null;
  note?: string;
};

export type SourceCard = {
  id: Source;
  name: string;
  summary: string;
  /** What does not come across, and why. */
  notSupported: string[];
  /** One guide per dataset. A dataset without a guide uses the general CSV steps. */
  guides: Partial<Record<Dataset, ExportGuide>>;
  /** When the guides were last checked against the platform's help center. Null where there is nothing to check. */
  reviewed: string | null;
  /** The main official page the steps were checked against, or null when they could not be checked. */
  verifiedFrom: { url: string; checkedOn: string } | null;
  /** A legacy read-only connection exists in Selestial for this system (convex/connectors.ts). Never offered for new connections. */
  connector: "jobber" | "housecall_pro" | null;
};

const NEVER_BY_CSV = "Saved cards, payment authorizations, subscriptions and bank details can't move through a spreadsheet. Customers add a payment method again in Selestial.";
export const NO_PASSWORDS = "Selestial never asks for your password to another system, or for card details. You export the files yourself and upload them here.";

/** The general path, for any system whose menus Selestial hasn't confirmed. */
export const GENERIC_STEPS = [
  "In your current software, look for Export, Download or Reports. It's often under Settings, or on the list page itself.",
  "Choose CSV (comma-separated values). If only Excel is offered, open the file and save it as CSV.",
  "Export one file per kind of record: clients first, then upcoming work, then anything else you chose.",
  "Upload the files here. Selestial shows what it found in each one before anything is imported.",
];

const REVIEWED = "2026-12-11";
const JOBBER_HELP = "https://help.getjobber.com/en/articles";
const unverified = (note: string): ExportGuide => ({ status: "unverified", steps: [], permission: null, delivery: "unknown", help: null, note });

const JOBBER_REPORT = (report: string, group: "Work reports" | "Financial reports", filter: string): string[] => [
  "Sign in to Jobber on the web. Reports can't be exported from the Jobber app.",
  "Select Insights, then Reports.",
  `Under ${group}, choose ${report}.`,
  filter,
  "Select Export, then All Columns.",
  "Jobber emails the CSV to the address you sign in with, usually within 15 minutes.",
];

export const SOURCE_CARDS: Record<Source, SourceCard> = {
  jobber: {
    id: "jobber",
    name: "Jobber",
    summary: "Jobber emails each export as a CSV. Clients come from the client list; visits, recurring jobs, quotes and invoices come from Reports.",
    notSupported: ["Payments and invoices stay in Jobber; unpaid balances come over for reference only", NEVER_BY_CSV],
    guides: {
      clients: {
        status: "verified",
        steps: ["Sign in to Jobber on the web.", "Click Clients in the side navigation.", "In the top right, click More Actions, then Export Clients.", "Choose CSV as the format, then click Export.", "Jobber emails the file when it's ready. A long client list arrives as several files of up to 1,500 clients; upload each one."],
        permission: "An admin or the account owner in Jobber.",
        delivery: "email",
        help: { title: "Export client information", url: `${JOBBER_HELP}/export-client-information` },
      },
      properties: {
        status: "verified",
        steps: ["Property addresses come in the client export. Upload that file once: Selestial reads the clients and their addresses from it."],
        permission: "An admin or the account owner in Jobber.",
        delivery: "email",
        help: { title: "Export client information", url: `${JOBBER_HELP}/export-client-information` },
      },
      services: {
        status: "verified",
        steps: ["Sign in to Jobber on the web.", "Open Pricebook, then click More Actions.", "Choose Export CSV."],
        permission: "Admins only. Only admins can open Pricebook.",
        delivery: "unknown",
        help: { title: "Pricebook", url: `${JOBBER_HELP}/pricebook` },
        note: "Jobber's help center doesn't say whether this file downloads or is emailed.",
      },
      upcoming: {
        status: "verified",
        steps: JOBBER_REPORT("Visits", "Work reports", "Set the date filter to Start within, from today to the last date you have booked."),
        permission: "An admin, or a user who can view reports, all jobs and full client details.",
        delivery: "email",
        help: { title: "Visits report", url: `${JOBBER_HELP}/visits-report` },
      },
      recurring: {
        status: "verified",
        steps: JOBBER_REPORT("Recurring jobs", "Work reports", "Set Active to the jobs still running."),
        permission: "An admin, or a user who can view all jobs and reports.",
        delivery: "email",
        help: { title: "Recurring jobs report", url: `${JOBBER_HELP}/recurring-jobs-report` },
        note: "The report has a Visit frequency column, but Jobber doesn't document the values it uses. Selestial rebuilds a schedule only when the frequency is clear; the rest wait for your review.",
      },
      quotes: {
        status: "verified",
        steps: JOBBER_REPORT("Quotes", "Work reports", "Choose a date filter, for example Sent within the last 90 days."),
        permission: "An admin, or a user who can view all quotes and reports.",
        delivery: "email",
        help: { title: "Quotes report", url: `${JOBBER_HELP}/quotes-report` },
      },
      invoices: {
        status: "verified",
        steps: JOBBER_REPORT("Invoices", "Financial reports", "Filter by Due date or Created date, and include unpaid invoices."),
        permission: "An admin, or a user who can view invoices and reports.",
        delivery: "email",
        help: { title: "Invoices report", url: `${JOBBER_HELP}/invoices-report` },
      },
      cleaners: { status: "none", steps: [], permission: null, delivery: "unknown", help: null, note: "Jobber's help center doesn't describe an export of team members. Download Selestial's team template and fill it in instead." },
    },
    reviewed: REVIEWED,
    verifiedFrom: { url: `${JOBBER_HELP}/export-client-information`, checkedOn: REVIEWED },
    connector: "jobber",
  },
  housecall_pro: {
    id: "housecall_pro",
    name: "Housecall Pro",
    summary: "Housecall Pro emails a CSV of your customers and a CSV of your jobs. Upload both and Selestial links them.",
    notSupported: ["Sub-customers (child accounts) arrive as separate customers to review", "Payments and invoices stay in Housecall Pro; unpaid balances come over for reference only", NEVER_BY_CSV],
    guides: {
      clients: {
        status: "verified",
        steps: ["Sign in to Housecall Pro as an Admin.", "Select Customers in the left navigation.", "Click Actions on the right, then Export.", "Confirm the email address and click Send file.", "Housecall Pro emails the CSV from notifications@housecallpro.com. If it hasn't arrived within an hour, check spam."],
        permission: "Admins only.",
        delivery: "email",
        help: { title: "How to import & export jobs and customers", url: "https://help.housecallpro.com/en/articles/6797101-how-to-import-export-jobs-and-customers" },
      },
      properties: unverified("Housecall Pro's help center doesn't list the columns in the customer export. Upload it, and Selestial shows whether service addresses are in it."),
      services: {
        status: "verified",
        steps: ["Click the gear icon in the lower left corner.", "Choose Price Book.", "Open the Services tab (or Materials).", "Click Export. Housecall Pro emails the CSV to your account's email address."],
        permission: "An Admin, or Office Staff with the Update company account info permission.",
        delivery: "email",
        help: { title: "Price Book: import or export services and materials", url: "https://help.housecallpro.com/en/articles/7173129-price-book-import-or-export-services-and-materials" },
      },
      upcoming: {
        status: "verified",
        steps: ["Sign in to Housecall Pro as an Admin.", "Select Jobs in the left navigation.", "Click Actions on the right, then Export.", "Verify the email address and click Send File.", "The CSV arrives by email from notifications@housecallpro.com."],
        permission: "Admins only.",
        delivery: "email",
        help: { title: "How to import & export jobs and customers", url: "https://help.housecallpro.com/en/articles/6797101-how-to-import-export-jobs-and-customers" },
      },
      recurring: unverified("Housecall Pro's help center doesn't say whether the jobs export shows how often a job repeats. Recurring jobs in that file wait for your review instead of being rebuilt as schedules."),
      invoices: unverified("Housecall Pro's help center has no invoice export and doesn't list the jobs export's columns. If unpaid balances appear in your jobs export, they can come over for reference only; payments stay in Housecall Pro."),
      quotes: unverified("Housecall Pro's help center doesn't describe an estimates export."),
      cleaners: { status: "none", steps: [], permission: null, delivery: "unknown", help: null, note: "Housecall Pro's help center doesn't describe an employee export. Download Selestial's team template and fill it in instead." },
    },
    reviewed: REVIEWED,
    verifiedFrom: { url: "https://help.housecallpro.com/en/articles/6797101-how-to-import-export-jobs-and-customers", checkedOn: REVIEWED },
    connector: "housecall_pro",
  },
  bookingkoala: {
    id: "bookingkoala",
    name: "BookingKoala",
    summary: "BookingKoala downloads your customers and your invoices as CSV files. Selestial recognizes common BookingKoala columns like Frequency and Apt.",
    notSupported: ["Payments stay in BookingKoala; unpaid invoices come over for reference only", NEVER_BY_CSV],
    guides: {
      clients: {
        status: "verified",
        steps: ["In BookingKoala, go to Customers, then Customers.", "Click the green Export button at the top right.", "Under Date Created, choose All Time.", "Under Status, choose All Customers.", "Under Fields, check Select All.", "Click Export. The CSV downloads to your computer."],
        permission: "BookingKoala's help article doesn't say which roles can export.",
        delivery: "download",
        help: { title: "How to export customer data", url: "https://help.bookingkoala.com/help/how-to-export-customer-data" },
      },
      properties: unverified("Addresses may be among the customer export's fields; BookingKoala's article shows the field list only as a picture. Upload the customer file and Selestial shows what it finds."),
      invoices: {
        status: "verified",
        steps: ["Go to Bookings, then Booking Charges, and open the Invoices tab.", "Click the grey Export button on the right of the menu.", "Choose the statuses to include. Choose Unpaid for open balances.", "Select the fields to include.", "Click Export. The file downloads to your computer."],
        permission: "BookingKoala's help article doesn't say which roles can export.",
        delivery: "download",
        help: { title: "Locating invoices in the dashboard", url: "https://help.bookingkoala.com/help/locating-invoices-in-the-dashboard" },
      },
      upcoming: unverified("BookingKoala's help center doesn't document an export of bookings, so Selestial doesn't offer steps for booking history. Ask BookingKoala's support how to export upcoming bookings, or add them in Selestial after your clients are in."),
      recurring: unverified("BookingKoala's help center doesn't document an export of recurring bookings. Recurring work you bring over waits for your review."),
      services: unverified("BookingKoala's help center doesn't document a services export."),
      quotes: unverified("BookingKoala's help center doesn't document a quotes export."),
      cleaners: unverified("BookingKoala has a help article on exporting provider data that Selestial hasn't reviewed yet. Until then, use the general steps or the team template."),
    },
    reviewed: REVIEWED,
    verifiedFrom: { url: "https://help.bookingkoala.com/help/how-to-export-customer-data", checkedOn: REVIEWED },
    connector: null,
  },
  launch27: {
    id: "launch27",
    name: "Launch27",
    summary: "Export your customers and bookings from Launch27 as CSV files and upload them here.",
    notSupported: ["Payments stay in Launch27", NEVER_BY_CSV],
    guides: {
      clients: unverified("Selestial couldn't read Launch27's help center to confirm where its customer export is. Use the general steps, or ask Launch27's support where Export is."),
      upcoming: unverified("Launch27's booking export hasn't been confirmed against its help center. Check which booking statuses your file includes before relying on it for cancelled or archived bookings."),
      recurring: unverified("It isn't confirmed whether Launch27's booking export carries the repeat rule. Recurring bookings wait for your review."),
    },
    reviewed: REVIEWED,
    verifiedFrom: null,
    connector: null,
  },
  zenmaid: {
    id: "zenmaid",
    name: "ZenMaid",
    summary: "Export your customers and appointments from ZenMaid as CSV files and upload them here.",
    notSupported: ["Payments stay in ZenMaid", NEVER_BY_CSV],
    guides: {
      clients: unverified("Selestial couldn't reach ZenMaid's help center to confirm its export menus. Use the general steps, or ask ZenMaid's support where Export is."),
      upcoming: unverified("ZenMaid's appointment export hasn't been confirmed against its help center."),
      recurring: unverified("It isn't confirmed whether ZenMaid's export carries the repeat rule. Recurring appointments wait for your review."),
    },
    reviewed: REVIEWED,
    verifiedFrom: null,
    connector: null,
  },
  other: {
    id: "other",
    name: "Other software or CSV",
    summary: "Any CSV with a header row, from another system or your own spreadsheet. Selestial maps it with you, or start from a Selestial template.",
    notSupported: ["Excel files (.xlsx) need saving as CSV first: File › Save As › CSV in Excel, or File › Download › CSV in Google Sheets. With Google Sheets connected, import a worksheet directly", NEVER_BY_CSV],
    guides: {},
    reviewed: null,
    verifiedFrom: null,
    connector: null,
  },
  spreadsheet: {
    id: "spreadsheet",
    name: "Spreadsheet",
    summary: "Your own list in Excel or Google Sheets. Save it as CSV, or start from a Selestial template.",
    notSupported: ["Excel files (.xlsx) need saving as CSV first: File › Save As › CSV in Excel, or File › Download › CSV in Google Sheets", NEVER_BY_CSV],
    guides: {},
    reviewed: null,
    verifiedFrom: null,
    connector: null,
  },
  instant_shine: {
    id: "instant_shine",
    name: "Instant Shine",
    summary: "A read-only export of your Instant Shine workspace, prepared with Selestial. Every record is checked here and you review it before anything is imported.",
    notSupported: ["Saved cards and payment methods stay in Instant Shine's Stripe account, and payments stay there until they move: nothing is charged or refunded here", "Unpaid online checkouts, delivery logs and send queues stay in Instant Shine", "Sign-ins, passwords and saved links never move"],
    guides: {},
    reviewed: null,
    verifiedFrom: null,
    connector: null,
  },
  assisted: {
    id: "assisted",
    name: "Help from Selestial",
    summary: "Send us what you have. Our team prepares the import with you, and you review every decision before anything goes live.",
    notSupported: ["Our team can't approve messages to customers or spending for you", NEVER_BY_CSV],
    guides: {},
    reviewed: null,
    verifiedFrom: null,
    connector: null,
  },
};

/** The guide for one dataset from one source, falling back to the general CSV steps when nothing is confirmed. */
export function guideFor(source: Source, dataset: Dataset): ExportGuide & { generic: boolean } {
  const guide = SOURCE_CARDS[source].guides[dataset];
  if (guide && guide.status === "verified") return { ...guide, generic: false };
  if (guide && guide.status === "none") return { ...guide, generic: false };
  return { status: guide?.status ?? "unverified", steps: GENERIC_STEPS, permission: null, delivery: "unknown", help: null, note: guide?.note, generic: true };
}

/** The file kinds to expect for the chosen datasets, for the migration's saved `wants`. */
export function wantsFor(datasets: readonly Dataset[]): FileKind[] {
  return [...new Set(datasets.flatMap((d) => DATASET_INFO[d].kinds))];
}

/** Templates: the exact column names Selestial reads, with one example row each. */
export const TEMPLATES: Record<"customers" | "properties" | "cleaners" | "recurring" | "bookings" | "history" | "balances", { file: string; header: string[]; example: string[] }> = {
  customers: {
    file: "selestial-customers.csv",
    header: ["Customer ID", "First Name", "Last Name", "Company Name", "Customer Type", "Email", "Phone", "Street", "Apt", "City", "State", "Zip", "Notes", "Do Not Contact", "SMS Opt Out", "Email Opt Out", "Marketing Opt Out", "SMS Consent"],
    example: ["C-1001", "Dana", "Whitfield", "", "Residential", "dana@example.com", "512-555-0101", "12 Elm St", "", "Austin", "TX", "78701", "Has a friendly dog", "No", "", "", "", ""],
  },
  properties: {
    file: "selestial-properties.csv",
    header: ["Property ID", "Customer ID", "Property Name", "Street", "Apt", "City", "State", "Zip", "Property Type", "Bedrooms", "Bathrooms", "Square Feet", "Access Instructions", "Property Notes", "Site Contact", "Site Contact Phone"],
    example: ["P-2001", "C-1002", "Harbor Dental – Downtown", "400 Congress Ave", "Suite 200", "Austin", "TX", "78701", "Office", "", "2", "2400", "Lockbox 4471", "Clean after 6pm", "Maria Lopez", "512-555-0144"],
  },
  recurring: {
    file: "selestial-recurring.csv",
    header: ["Recurring ID", "Customer ID", "Property ID", "Service", "Frequency", "Next Visit", "End Date", "Start Time", "Duration", "Price", "Status", "Cleaner", "Notes"],
    example: ["R-3001", "C-1001", "", "Standard clean", "Every 2 weeks", "2027-01-08", "", "9:00 AM", "2 hours", "$140.00", "Active", "", ""],
  },
  bookings: {
    file: "selestial-bookings.csv",
    header: ["Booking ID", "Customer ID", "Property ID", "Service", "Date", "Start Time", "End Time", "Price", "Status", "Cleaner", "Recurring ID", "Notes"],
    example: ["B-4001", "C-1001", "", "Standard clean", "2027-01-08", "9:00 AM", "11:00 AM", "$140.00", "Scheduled", "", "R-3001", ""],
  },
  cleaners: {
    file: "selestial-team.csv",
    header: ["Employee ID", "First Name", "Last Name", "Email", "Phone", "Worker Type", "Skills", "Service Areas", "Availability", "Status"],
    example: ["E-1", "Maria", "Lopez", "maria@example.com", "512-555-0177", "Employee", "deep clean; move out", "78701; 78703", "Mon-Fri 8am-4pm", "Active"],
  },
  history: {
    file: "selestial-service-history.csv",
    header: ["Visit ID", "Customer ID", "Property ID", "Service", "Completed Date", "Price", "Cleaner", "Status", "Notes"],
    example: ["V-5001", "C-1001", "", "Standard clean", "2026-10-02", "$140.00", "Maria Lopez", "Completed", ""],
  },
  balances: {
    file: "selestial-opening-balances.csv",
    header: ["Invoice #", "Customer ID", "Balance Due", "Invoice Date", "Due Date", "Notes"],
    example: ["INV-1042", "C-1001", "$140.00", "2026-10-02", "2026-10-16", ""],
  },
};

/** A template as CSV text. */
export function templateCsv(kind: keyof typeof TEMPLATES): string {
  const quote = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const { header, example } = TEMPLATES[kind];
  return `${header.map(quote).join(",")}\n${example.map(quote).join(",")}\n`;
}
