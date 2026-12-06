/**
 * Developers: the ways to connect besides the Selestial API (docs/docs-hub/00-architecture.md).
 *
 * The API itself (invite-only v1, keys, outbound webhooks) is documented at /developers by
 * src/components/developers/docs.tsx, generated from its contract (convex/lib/developer). These pages cover the
 * rest: the Google Ads lead-form endpoint (convex/googleAds.ts leadFormWebhook), the import file formats, and how
 * connected apps are authorized. The webhooks Selestial receives from its own providers (Stripe, Telnyx, Clerk and
 * the rest in convex/http.ts) are internal and are never documented here. There is no SDK.
 *
 * Every status code, limit and field below is read from the handler; docs.test.ts checks the endpoint path exists.
 */
import { CONTENT_OWNER, RELEASE_CHECKED, type DocPage } from "./model";

const BASE = {
  audience: "developers",
  plans: null,
  verifiedOn: RELEASE_CHECKED.on,
  verifiedAgainst: RELEASE_CHECKED.commit,
  owner: CONTENT_OWNER,
  visibility: "public",
  defaultState: "published",
  contentVersion: 1,
  visual: null,
  steps: [],
  verify: [],
  problems: [],
  related: [],
  keywords: [],
} satisfies Partial<DocPage>;

/** The lead-form endpoint's path on the company's connection address (convex/http.ts). */
export const LEAD_FORM_PATH = "/webhooks/google/leads";

/** A synthetic lead, in Google's lead-form delivery format. Every value is fictional. */
const SAMPLE_LEAD = `{
  "lead_id": "TeSter-123-ABCDEFGHIJKLMNOPQRSTUVWXYZ-abcdefghijklmnopqrstuvwxyz-0123456789-AaBbCcDdEe",
  "google_key": "YOUR_LEAD_KEY",
  "gcl_id": "TeSter-123-gclid",
  "campaign_id": 123456,
  "is_test": true,
  "user_column_data": [
    { "column_id": "FULL_NAME", "string_value": "Avery Sample" },
    { "column_id": "EMAIL", "string_value": "avery@example.com" },
    { "column_id": "PHONE_NUMBER", "string_value": "+15125550100" },
    { "column_id": "POSTAL_CODE", "string_value": "78701" }
  ]
}`;

export const DEVELOPER_PAGES: DocPage[] = [
  {
    ...BASE,
    id: "dev-google-lead-forms",
    slug: "google-lead-forms",
    collection: "dev-inbound",
    title: "Receive Google Ads lead-form leads",
    summary: "Point a Google Ads lead form at the company's Selestial address. Each lead becomes a client record and an opportunity in Sales, once, even if Google delivers it again.",
    availability: { status: "available" },
    who: "The Owner makes the key. Anyone with access to the Google Ads account pastes it in.",
    prerequisites: ["The company's Owner signed in to Selestial, on Operate or Expand (not the Recruiter plan).", "A Google Ads lead form."],
    steps: [
      "In Selestial, the Owner opens Integrations, then Google Ads, and chooses Set up lead forms.",
      "Copy the URL and the key that appear. The key is shown once: Selestial keeps only a hash of it.",
      "In Google Ads, open the lead form, go to Lead delivery, and paste the URL and the key.",
      "Send Google's test data. A test lead is recorded and marked as a test; it creates no client and no opportunity.",
    ],
    verify: ["The lead appears under Leads on the Google Ads card, marked test for Google's test data.", "A real lead appears in Sales › Pipeline."],
    problems: [
      { problem: "Google reports 403.", fix: "The key isn't the company's current key. Choosing Set up again makes a new key and retires the old one: paste the new one into every form." },
      { problem: "Google reports 429.", fix: "More than 120 leads reached this company in a minute. Google retries later." },
      { problem: "A returning customer appears once, not twice.", fix: "Expected: a lead with an email or phone already on file is matched to that client." },
    ],
    sections: [
      {
        id: "request",
        title: "The request",
        blocks: [
          { kind: "table", head: ["", ""], rows: [["Method", "POST"], ["Address", `The URL shown in Selestial: the company's connection address followed by ${LEAD_FORM_PATH}`], ["Body", "JSON, as Google's lead-form delivery sends it, under 64 KB"], ["Authentication", "The google_key field must equal the company's current lead key"]] },
          { kind: "p", text: "A synthetic example. Send real leads only from Google Ads; use your own URL and key, and never put a key in a shared document." },
          { kind: "code", lang: "bash", title: "cURL", code: `curl -X POST "$SELESTIAL_LEAD_URL" \\\n  -H "Content-Type: application/json" \\\n  --data @lead.json` },
          { kind: "code", lang: "js", title: "JavaScript (fetch)", code: `const response = await fetch(process.env.SELESTIAL_LEAD_URL, {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n  body: JSON.stringify(lead), // lead.google_key holds the key\n});\nconsole.log(response.status); // 200 when stored, or already stored` },
          { kind: "code", lang: "json", title: "lead.json (fictional)", code: SAMPLE_LEAD },
        ],
      },
      {
        id: "fields",
        title: "Fields Selestial reads",
        blocks: [
          {
            kind: "table",
            head: ["Field", "Used as"],
            rows: [
              ["lead_id (required)", "The lead's identity. A lead_id already received is not stored again."],
              ["google_key (required)", "Finds the company. Never stored."],
              ["user_column_data FULL_NAME, or FIRST_NAME and LAST_NAME", "The client's name"],
              ["user_column_data EMAIL or WORK_EMAIL", "Email, and matching an existing client"],
              ["user_column_data PHONE_NUMBER or WORK_PHONE", "Phone, and matching an existing client"],
              ["user_column_data POSTAL_CODE", "ZIP, noted on the opportunity"],
              ["gcl_id", "The Google click, for reporting booked visits back to Google Ads"],
              ["campaign_id", "The campaign"],
              ["is_test", "true: stored as a test, nothing else happens"],
            ],
          },
          { kind: "p", text: "Other fields are ignored. A lead carries no permission to text or email: contact still follows the company's usual consent rules." },
        ],
      },
      {
        id: "responses",
        title: "Responses",
        blocks: [
          {
            kind: "table",
            head: ["Status", "When", "Retry?"],
            rows: [
              ["200", "Stored, or already stored (same lead_id)", "No"],
              ["400", "Not JSON, or lead_id or google_key missing", "No: fix the body"],
              ["401", "Empty body, or 64 KB or more", "No"],
              ["403", "The key isn't a company's current key", "No: use the current key"],
              ["429", "Over 120 leads a minute for the company", "Yes, later"],
              ["500", "Received but not processed", "Yes: delivering it again is safe"],
            ],
          },
        ],
      },
    ],
    openIn: { label: "Open Integrations", href: "/app/integrations" },
    next: null,
    feature: "google-lead-forms",
    routes: ["/app/integrations"],
    keywords: ["webhook", "google ads", "lead form", "leads", "lead delivery"],
  },
  {
    ...BASE,
    id: "dev-import-formats",
    slug: "import-formats",
    collection: "dev-files",
    title: "Prepare import files",
    summary: "Selestial imports CSV files for clients, cleaners, upcoming appointments, recurring service and history. Start from a template; every row is reviewed before anything is written.",
    availability: { status: "available" },
    who: "Owners and Managers import.",
    prerequisites: ["A CSV file with a header row."],
    steps: [
      "Download the template for what you're bringing in.",
      "Fill one row per record. Keep the header row.",
      "Upload it where Selestial asks for it, then review the matched columns and rows before importing.",
    ],
    verify: ["The review screen shows each row as ready, matched to an existing record, or needing a fix."],
    problems: [
      { problem: "A column wasn't recognized.", fix: "Choose what it is on the review screen. Matching is a suggestion you confirm." },
      { problem: "Appointments didn't attach to a client.", fix: "They match existing clients by email, phone or exact name. Import clients first." },
    ],
    sections: [
      { id: "templates", title: "Templates and their columns", blocks: [{ kind: "generated", id: "templates" }] },
      { id: "client-columns", title: "Column names the client import recognizes", blocks: [{ kind: "p", text: "Headers are matched without regard to case. These include the names Jobber, Housecall Pro and BookingKoala exports use." }, { kind: "generated", id: "client-columns" }] },
    ],
    openIn: { label: "Open Setup", href: "/app/setup" },
    next: { label: "Import records", href: "doc:help-import-records" },
    feature: "imports",
    routes: ["/app/setup", "/app/clients"],
    keywords: ["csv", "spreadsheet", "migration", "jobber", "housecall pro", "bookingkoala", "columns"],
  },
  {
    ...BASE,
    id: "dev-connected-apps",
    slug: "connected-apps",
    collection: "dev-integrations",
    title: "How connected apps are authorized",
    summary: "Each app is connected by the company's Owner, with the app's own sign-in or key. This is the list of what can be connected today and what each lets the agents do.",
    availability: { status: "available" },
    who: "Only the Owner connects or disconnects an app. Anyone in the company can see what is connected.",
    prerequisites: [],
    sections: [
      { id: "rules", title: "Rules for every connection", blocks: [{ kind: "list", items: ["Tokens and keys a company gives Selestial are kept sealed and never shown again.", "An app that is listed but not built can only be requested. Requesting promises no date.", "Disconnecting stops Selestial using the app. It doesn't delete what the other app holds."] }] },
      { id: "list", title: "Apps", blocks: [{ kind: "generated", id: "integrations" }] },
    ],
    openIn: { label: "Open Integrations", href: "/app/integrations" },
    next: null,
    feature: "integrations",
    routes: ["/app/integrations"],
    keywords: ["oauth", "stripe", "quickbooks", "jobber", "google", "highlevel", "quo", "square", "connect"],
  },
];
