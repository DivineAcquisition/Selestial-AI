/**
 * The integrations a company can connect, defined once. The Integrations page (Settings › Integrations) is
 * drawn from this list, and docs/integrations/00-plan.md explains each one and the order they are built in.
 *
 * An integration is a tool an agent can use for the company. Every entry says how available it is, what
 * it lets agents do (`can`), and which agents use it. Nothing here is offered as connectable until its
 * connection is built: a built one links to where it is set up; a planned one can only be requested,
 * which records the company's interest for Selestial (convex/integrations.ts) and promises no date.
 * convex/lib/integrations.ts lists the same ids for the server; a test keeps them equal.
 *
 * Only the Owner connects or disconnects an integration (the owner's decision of November 16, 2026).
 * Anyone in the company can see what is connected.
 */
import type { AgentId } from "@/lib/app/navigation";

export type IntegrationCategory = "payments" | "leads" | "google" | "microsoft" | "reviews" | "communication" | "accounting" | "hiring" | "import";

export type IntegrationStatus =
  /** Built and ready to connect, at `href` ("#google": the card itself starts that Google tool's own connection). Its live state comes from the server. */
  | { kind: "available"; href: string; setUpWhere: string }
  /** Built into the product, switched on by a setting Selestial manages (no account to connect). */
  | { kind: "built_in"; needs: "google-maps-key" }
  /** Not built yet. `phase` is the build phase in docs/integrations/00-plan.md. */
  | { kind: "planned"; phase: number };

export type Integration = {
  id: string;
  name: string;
  category: IntegrationCategory;
  /** A few words for the condensed card; the full story is in `does`, shown when the card is opened. */
  brief: string;
  /** What it does in Selestial, in one sentence. */
  does: string;
  /** What it lets agents do, as short verb phrases. These are the tools an agent gets. */
  can: string[];
  /** The agents that use it, the one who leans on it most first. */
  agents: AgentId[];
  status: IntegrationStatus;
  /** Who pays whom, or who owns the account, when that is not obvious. */
  note?: string;
};

export const CATEGORIES: readonly { id: IntegrationCategory; label: string; lead: string }[] = [
  { id: "payments", label: "Payments", lead: "Get paid by your customers. Selestial never holds your money: it goes to the account you connect." },
  { id: "leads", label: "Lead sources", lead: "Where new customers find you. Each new lead reaches Sales the moment it arrives, so nobody waits for a reply." },
  { id: "google", label: "Google", lead: "Connect each Google tool on its own (Drive, Docs and Sheets, Calendar, Business Profile, Ads), with the Google account you choose for it, and choose exactly which files, calendars and locations it may use. Gmail is connected for the hiring inbox." },
  { id: "microsoft", label: "Microsoft 365", lead: "For companies on Microsoft instead of Google: the same jobs with Outlook and OneDrive." },
  { id: "reviews", label: "Reviews", lead: "Retention invites every customer to leave a review, never only the happy ones, and drafts replies for your approval." },
  { id: "communication", label: "Texting and calls", lead: "Texts to customers, cleaners and applicants go through one sending policy: consent, quiet hours and limits. Quality can also read the calls and texts you already have, to check each visit." },
  { id: "accounting", label: "Accounting", lead: "Invoices, payments and fees land in your books without retyping." },
  { id: "hiring", label: "Hiring", lead: "Where the Recruiter finds applicants and checks them before a first visit." },
  { id: "import", label: "Moving in", lead: "Bring your customers, properties and recurring visits from the software you use today." },
];

const planned = (phase: number): IntegrationStatus => ({ kind: "planned", phase });

export const INTEGRATIONS: readonly Integration[] = [
  // Payments
  { id: "stripe", name: "Stripe", brief: "Card and bank payments on your pay links.", category: "payments", does: "Customers pay your invoices by card or bank on your pay links, and you refund from Finance. The money goes to your own Stripe account; Selestial takes no fee.", can: ["take card payments", "take bank payments", "issue refunds"], agents: [], status: { kind: "available", href: "/app/finance/setup", setUpWhere: "Finance › Payments setup" }, note: "Your own Stripe account, connected through Stripe Connect. Saved cards come later." },
  { id: "square", name: "Square", brief: "Online card payments through Square checkout.", category: "payments", does: "Customers pay your invoices and online bookings through Square's secure checkout, and you refund from Finance. The money goes to your own Square account; Selestial takes no fee.", can: ["take online card payments", "take Apple Pay and Google Pay", "issue refunds"], agents: [], status: { kind: "available", href: "/app/finance/setup", setUpWhere: "Finance › Payments setup" }, note: "Your own Square account, connected through Square. Choose Square or Stripe for new payment requests. Tap to Pay, card readers and saved cards aren't part of it yet." },
  { id: "quickbooks-payments", name: "QuickBooks Payments", brief: "Card and bank payments that land in QuickBooks.", category: "payments", does: "Collect card and bank payments that land straight in QuickBooks.", can: ["take cards", "take bank payments", "post to QuickBooks"], agents: ["retention"], status: planned(4) },
  { id: "paypal", name: "PayPal and Venmo", brief: "Let customers pay with PayPal or Venmo.", category: "payments", does: "Let customers pay an invoice with PayPal or Venmo.", can: ["request payment", "take PayPal", "take Venmo"], agents: ["retention"], status: planned(4) },

  // Lead sources
  { id: "google-local-services-ads", name: "Google Local Services Ads", brief: "Google Guaranteed leads straight to Sales.", category: "leads", does: "Calls, messages and booking requests from your Google Guaranteed listing are read about every 15 minutes and land in Sales' pipeline as new opportunities, with returning customers recognized. A lead isn't permission to text, so Sales writes to them only once permission to contact is on file.", can: ["receive leads", "add to the Sales pipeline", "recognize returning customers"], agents: ["sales", "marketing"], status: { kind: "available", href: "#google", setUpWhere: "this card" } },
  { id: "google-ads", name: "Google Ads", brief: "Lead form leads in, booked jobs reported back.", category: "leads", does: "Leads from your Google Ads lead forms reach Sales at once, and booked jobs are reported back to Google Ads so it learns which clicks become customers.", can: ["receive form leads", "send conversions"], agents: ["sales", "marketing"], status: { kind: "available", href: "#google", setUpWhere: "this card" } },
  { id: "meta-lead-ads", name: "Meta lead ads", brief: "Facebook and Instagram leads straight to Sales.", category: "leads", does: "Leads from your Facebook and Instagram lead forms reach Sales at once, and booked jobs are reported back to Meta so your ads find more people like your customers.", can: ["receive form leads", "send conversions"], agents: ["sales", "marketing"], status: planned(6) },

  // Google
  { id: "google-drive", name: "Google Drive", brief: "Read your docs, file photos and agreements.", category: "google", does: "Agents read the price sheets, policies and scripts you pick in Google Drive. Finished visit photos and signed agreements are saved to the folders you choose, and an agreement can be saved as a Google Doc and the schedule as a Google Sheet.", can: ["read documents", "save photos", "file agreements", "export to Docs and Sheets"], agents: ["marketing", "sales", "dispatch", "quality", "recruiter"], status: { kind: "available", href: "#google", setUpWhere: "this card" } },
  { id: "google-calendar", name: "Google Calendar", brief: "Visits on your calendar, busy times respected.", category: "google", does: "Visits and interviews appear in your calendar. Busy times on the calendars you choose are skipped when Selestial offers times, and flagged when someone books over them. A visit moved in Google is flagged for you, never changed on its own.", can: ["read busy times", "add visits", "add interviews", "flag changes"], agents: ["dispatch", "recruiter"], status: { kind: "available", href: "#google", setUpWhere: "this card" } },
  { id: "gmail", name: "Gmail", brief: "Agents reply from your own address.", category: "google", does: "Connect your company's Gmail and choose what it's for: Sales, Hiring, Care & Retention or Operations. Agents reply from your own address in the same thread, and Recruiter reads hiring mail.", can: ["send as your address", "reply in the thread", "read hiring mail"], agents: ["sales", "recruiter", "retention", "customer-care"], status: { kind: "available", href: "/app/settings/integrations?tool=gmail", setUpWhere: "Connected apps" } },
  { id: "google-business-profile", name: "Google Business Profile", brief: "Review invites and drafted replies.", category: "google", does: "Retention drafts a reply to each new Google review for you to approve; nothing is posted until you do. The feedback page Retention sends after a first service invites every customer, whatever they answered, to review you on Google.", can: ["invite reviews", "read reviews", "draft replies"], agents: ["retention", "marketing"], status: { kind: "available", href: "#google", setUpWhere: "this card" } },

  // Microsoft 365
  { id: "outlook", name: "Microsoft Outlook and 365", brief: "Agents reply from your Outlook address.", category: "microsoft", does: "Connect an Outlook or Microsoft 365 inbox the way Gmail connects: agents reply from your own address in the same thread. Calendar busy times and visits to follow.", can: ["send as your address", "reply in the thread", "read busy times"], agents: ["sales", "retention", "customer-care", "dispatch", "recruiter"], note: "Coming soon. Until then, connect a Gmail inbox, or email goes from Selestial's address with your company's name.", status: planned(3) },
  { id: "onedrive", name: "OneDrive", brief: "Read your docs and file what agents make.", category: "microsoft", does: "The same as Google Drive, in OneDrive: agents read your documents from a folder you choose and file what they make.", can: ["read documents", "save photos", "file agreements", "create documents"], agents: ["marketing", "sales", "dispatch", "quality", "recruiter"], status: planned(3) },

  // Reviews (Google Business Profile reviews are in the Google group)
  { id: "yelp", name: "Yelp", brief: "See Yelp reviews and draft replies.", category: "reviews", does: "See your Yelp reviews beside the customer, and draft replies for your approval. Yelp does not allow asking customers for reviews, so Retention never does.", can: ["read reviews", "draft replies"], agents: ["retention", "marketing"], status: planned(6) },
  { id: "facebook-reviews", name: "Facebook recommendations", brief: "Recommendation invites and drafted replies.", category: "reviews", does: "Retention invites every customer to recommend you on Facebook and drafts replies to new recommendations for your approval.", can: ["ask for recommendations", "draft replies"], agents: ["retention", "marketing"], status: planned(6) },

  // Texting
  { id: "texting-number", name: "Business texting number", brief: "Your own local number, registered for you.", category: "communication", does: "Selestial gives your company its own local number and handles the carrier registration. You pick the area code.", can: ["send texts", "receive texts", "register with carriers"], agents: ["sales", "dispatch", "retention", "customer-care", "recruiter"], status: { kind: "available", href: "/app/texting", setUpWhere: "Set up business texting" }, note: "Provided by Selestial through Telnyx. No account of your own needed." },
  { id: "quo", name: "Quo (formerly OpenPhone)", brief: "Text from the Quo numbers you already have.", category: "communication", does: "Already text from Quo (formerly OpenPhone)? Connect your account and choose which numbers and agents Selestial may use. Replies and delivery updates come back to Selestial, and your conversations stay in Quo too.", can: ["send texts", "receive replies", "delivery updates"], agents: ["sales", "dispatch", "retention", "recruiter"], status: { kind: "available", href: "/app/settings/integrations/quo", setUpWhere: "Settings › Integrations › Quo" }, note: "Uses your own Quo account and its carrier registration. Texts are paid for in Quo." },

  { id: "highlevel", name: "HighLevel", brief: "Quality reads your texts, emails and call notes.", category: "communication", does: "Install Selestial's HighLevel app on your sub-account and Quality reads its texts, emails and call transcriptions as evidence, matched to visits only when the evidence shows it. Read-only: Selestial never sends through HighLevel and never fetches call recordings.", can: ["read texts and emails", "read call transcriptions", "match conversations to visits"], agents: ["quality"], status: { kind: "available", href: "/app/agents/quality/playbook", setUpWhere: "Quality › Playbook" }, note: "Your own HighLevel (LeadConnector) sub-account, installed through Selestial's HighLevel app. The Owner installs it." },

  // Accounting
  { id: "quickbooks-online", name: "QuickBooks Online", brief: "Connect your books; syncing comes next.", category: "accounting", does: "Connect your QuickBooks Online company. Selestial confirms the connection and keeps it working, and asks you to reconnect if QuickBooks ever ends it.", can: ["connect your company", "check the connection", "reconnect"], agents: [], status: { kind: "available", href: "/app/settings/integrations/quickbooks", setUpWhere: "Settings › Connected apps › QuickBooks" }, note: "Syncing customers, invoices and payments to QuickBooks is being built next. Nothing is written to QuickBooks yet." },
  { id: "xero", name: "Xero", brief: "Invoices, payments and fees in Xero.", category: "accounting", does: "Customers, invoices, payments and processing fees sync to Xero.", can: ["sync customers", "post invoices", "post payments", "post fees"], agents: [], status: planned(5) },

  // Hiring
  { id: "indeed", name: "Indeed", brief: "Post openings and receive applicants.", category: "hiring", does: "Post cleaner openings and bring applicants straight into the Recruiter.", can: ["post openings", "receive applicants"], agents: ["recruiter"], status: planned(5) },
  { id: "checkr", name: "Checkr", brief: "Background checks, with consent.", category: "hiring", does: "Run a background check, with the applicant's consent, before a cleaner's first visit.", can: ["order checks", "read results"], agents: ["recruiter"], status: planned(5) },

  // Moving in
  { id: "jobber", name: "Jobber", brief: "Keep Jobber; your team gets the context.", category: "import", does: "Keep running your business in Jobber and give your AI team the context: clients, properties, jobs with every visit, quotes, requests and invoices stay in sync. Selestial reads; nothing changes in Jobber and no one is contacted.", can: ["keep clients and properties in sync", "show Jobber visits in the Calendar", "point out quotes and visits that need you", "keep cleaners from being booked twice"], agents: ["sales", "dispatch", "retention", "customer-care"], status: { kind: "available", href: "/app/settings/jobber", setUpWhere: "Settings › Jobber" }, note: "Live sync is invite-only for now and part of Operate. A Jobber export works for everyone in Setup." },
  { id: "housecall-pro", name: "Housecall Pro", brief: "Import customers and addresses.", category: "import", does: "Bring your customers and service addresses in from Housecall Pro, with upcoming jobs noted on each client. Needs an Admin's API key; Selestial only reads.", can: ["import customers", "import properties", "note upcoming jobs"], agents: [], status: { kind: "available", href: "/app/setup?step=records", setUpWhere: "Setup › Bring in what you already have" }, note: "Housecall Pro offers its API on the MAX plan. On other plans, import its export file instead." },
  { id: "zenmaid", name: "ZenMaid", brief: "Import customers and recurring visits.", category: "import", does: "Import customers, properties and recurring visits from ZenMaid.", can: ["import customers", "import properties", "import recurring visits"], agents: [], status: planned(5) },
  { id: "launch27", name: "Launch27", brief: "Import customers and recurring bookings.", category: "import", does: "Import customers, properties and recurring bookings from Launch27.", can: ["import customers", "import properties", "import recurring bookings"], agents: [], status: planned(5) },
];

export function integrationsIn(category: IntegrationCategory): Integration[] {
  return INTEGRATIONS.filter((integration) => integration.category === category);
}

/** The integrations an agent uses. */
export function integrationsFor(agent: AgentId): Integration[] {
  return INTEGRATIONS.filter((integration) => integration.agents.includes(agent));
}
