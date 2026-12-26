/**
 * The three pages for a kind of cleaning: /commercial, /residential and /short-term-rentals. Everything here is in the
 * product today; src/lib/marketing/service-pages.test.ts holds the plan lines to the billing catalog and keeps out what
 * isn't built. Each page's sign-up link carries its kind of cleaning, which setup offers as an answer and never applies.
 */
import type { CleanKind } from "../app/clean-suggestion";
import type { ResourceId } from "../resources/content";
import type { AgentPageId } from "./agent-pages";

export const SERVICE_PAGE_IDS = ["commercial", "residential", "short-term-rentals"] as const;
export type ServicePageId = (typeof SERVICE_PAGE_IDS)[number];
export const servicePagePath = (id: ServicePageId) => `/${id}`;

export type ServicePage = {
  id: ServicePageId;
  kind: CleanKind;
  name: string;
  eyebrow: string;
  headline: string;
  lead: string;
  secondary: { label: string; resource: ResourceId };
  /** The picture in the hero: one job, as the product shows it. Made up, and labelled so. */
  example: { title: string; note: string; columns: { title: string; rows: string[] }[]; foot: string };
  steps: { title: string; body: string; agent: AgentPageId }[];
  yours: string[];
  plan: string;
  notYet: string;
};

export const SERVICE_PAGES: Record<ServicePageId, ServicePage> = {
  commercial: {
    id: "commercial",
    kind: "commercial",
    name: "Commercial cleaning",
    eyebrow: "For commercial cleaning and janitorial companies",
    headline: "Bid on buildings and keep every crew working from the same scope.",
    lead: "Turn a walkthrough into a priced proposal. Once the client accepts, your crew gets the right checklist for each visit.",
    secondary: { label: "Estimate a commercial bid", resource: "commercial-cleaning-bid-calculator" },
    example: {
      title: "One office, two nights",
      note: "The client agreed one scope. Each visit gets only what’s due.",
      columns: [
        { title: "Wednesday", rows: ["Empty trash", "Clean restrooms", "Clean glass"] },
        { title: "First Friday", rows: ["Empty trash", "Clean restrooms", "Dust surfaces", "Detail floors"] },
      ],
      foot: "Floors are due on the first Friday of each month. If you’re closed that day, you decide when they’re done.",
    },
    steps: [
      { title: "Walk the building", body: "Count rooms, fixtures and bins on your phone, with photos. What you didn’t count stays blank.", agent: "sales" },
      { title: "Price it from your own costs", body: "Your hours, your pay and your supplies. See the price that covers your direct costs beside the one that covers overhead too.", agent: "sales" },
      { title: "Send one clear proposal", body: "The client sees each task and its days, asks for changes, or accepts from their phone.", agent: "sales" },
      { title: "Give each visit its own checklist", body: "Monthly and quarterly work shows up on the right night and stays owed until it’s done.", agent: "dispatch" },
    ],
    yours: ["The price, and any discount", "What the agreement says", "Any change to what the client agreed"],
    plan: "Walkthroughs, proposals, agreements and recurring service are on Launch and Operate. Bid estimates and a checklist for each visit are on Operate.",
    notYet: "Several branches with their own teams aren’t available yet.",
  },
  residential: {
    id: "residential",
    kind: "residential",
    name: "House cleaning",
    eyebrow: "For house cleaners and maid services",
    headline: "Quote faster, fill the week and keep your regulars.",
    lead: "New leads get a price from your own rates and a time that works. Recurring cleans go on the calendar ahead of time, and Dispatch looks for cover when someone calls out.",
    secondary: { label: "Price a house cleaning", resource: "house-cleaning-price-calculator" },
    example: {
      title: "One new customer",
      note: "From a question to a regular clean.",
      columns: [
        { title: "They ask", rows: ["3 bedrooms, 2 bathrooms", "Every two weeks", "Tuesday mornings"] },
        { title: "They get", rows: ["A price from your rates", "Two open times", "A link to say yes"] },
      ],
      foot: "Once they book, every second Tuesday goes on the calendar.",
    },
    steps: [
      { title: "Answer every lead", body: "Sales quotes from the prices you publish and follows up if they go quiet.", agent: "sales" },
      { title: "Keep recurring cleans booked", body: "Weekly, every two weeks or monthly. Visits are made ahead, and a skipped one stays skipped.", agent: "dispatch" },
      { title: "Cover a call-out", body: "Dispatch texts cleaners who are free and qualified. If nobody says yes, it comes back to you.", agent: "dispatch" },
      { title: "Notice who might leave", body: "Retention spots customers who cancel or complain and drafts what to say.", agent: "retention" },
    ],
    yours: ["Discounts outside the limit you set", "Refunds and complaints", "Who you hire"],
    plan: "Quotes, recurring cleans and finding cover are on Launch and Operate. Retention is on Operate.",
    notYet: "Selestial doesn’t invent prices. When a home needs a look first, it says so.",
  },
  "short-term-rentals": {
    id: "short-term-rentals",
    kind: "short_term_rental",
    name: "Short-term rental turnovers",
    eyebrow: "For short-term rental turnover companies",
    headline: "Plan every turnover around the next guest.",
    lead: "Each turnover has a time it must be finished by. Selestial plans around it, finds the crew and asks for the photos.",
    secondary: { label: "Get a turnover checklist", resource: "cleaning-checklists" },
    example: {
      title: "One Saturday turnover",
      note: "Out by eleven, ready by three.",
      columns: [
        { title: "The window", rows: ["Checkout 11:00 AM", "Crew arrives 11:15 AM", "Must be done by 3:00 PM"] },
        { title: "The proof", rows: ["Beds made, with photos", "Supplies restocked", "Checklist finished"] },
      ],
      foot: "If nobody accepts the job, it comes back to you to decide.",
    },
    steps: [
      { title: "Agree one rate per turnover", body: "The host accepts a standing rate. Each turnover is booked from a real stay.", agent: "sales" },
      { title: "Work back from check-in", body: "A job that can’t finish in time isn’t booked as if it could.", agent: "dispatch" },
      { title: "Ask for the missing photo", body: "Quality checks the crew’s report against that property’s standard.", agent: "quality" },
      { title: "Handle the host’s texts", body: "Care takes a new door code or a late checkout and passes it on.", agent: "customer-care" },
    ],
    yours: ["Your rate for each property", "What the host is told when something’s wrong", "Extra charges"],
    plan: "Turnover rates, booking and finding a crew are on Launch and Operate. Quality and Care are on Operate.",
    notYet: "Bookings don’t arrive from Airbnb or Vrbo on their own. You or the host add each turnover.",
  },
};

/** "Start free trial" from one of these pages: the usual sign-up, remembering what this visitor cleans. */
export const servicePageSignup = (id: ServicePageId) => `/signup?next=${encodeURIComponent(`/app/settings/billing?clean=${SERVICE_PAGES[id].kind}`)}`;
