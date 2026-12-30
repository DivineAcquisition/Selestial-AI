/**
 * /ai-team: the focused campaign page for booking a call (docs/marketing/ai-team-campaign.md). Every word and
 * every provider setting on that page is here, so copy and embeds change in one place.
 *
 * Product facts used below were checked on December 2, 2026 against convex/lib/departments.ts (Sales,
 * Recruiter, Dispatch, Retention and Care built), convex/lib/billing/catalog.ts (Operate is the plan on sale;
 * its agents, Marketing, Prospector and Quality included, are read from that catalog), docs/care/00-architecture.md and
 * docs/migration/00-migration.md. Nothing here states a customer result; every product picture is an example.
 * The one exception is CASE_STUDY below: a customer result the owner confirmed, shown only while it is approved.
 */
import type { VideoSource } from "@/lib/demo/video";
import { agentDisplayName, BONUS_AGENTS, INCLUDED_AGENTS, listNames } from "@/lib/marketing/catalog";
import type { PlanAgentId } from "@/lib/marketing/content";

import { EARLY_OFFER, PUBLIC_MONTHLY_CENTS } from "../../../convex/lib/billing/publicCatalog";

/** The agents Operate includes, from the billing catalog (convex/lib/billing/catalog.ts), never a hand-kept list. */
const INCLUDED = listNames(INCLUDED_AGENTS.map(agentDisplayName));
const COUNT_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const INCLUDED_COUNT = COUNT_WORDS[INCLUDED_AGENTS.length] ?? String(INCLUDED_AGENTS.length);
const BONUS = listNames(BONUS_AGENTS.map(agentDisplayName));

export const AI_TEAM_PATH = "/ai-team";
/** The booking section. */
export const BOOKING_ANCHOR = "book";
/**
 * The calendar card inside it, where every booking button lands: below the xl breakpoint the section's words come
 * first, about a phone screen of them, so landing on the section would leave the calendar out of sight.
 */
export const CALENDAR_ANCHOR = `${BOOKING_ANCHOR}-calendar`;

/**
 * Cal.com booking calendar configuration (replaced iClosed December 9, 2026).
 * The URL can be overridden with the NEXT_PUBLIC_CAL_BOOKING_URL env var.
 */
export const CAL_COM = {
  /** The full Cal.com booking URL. Set NEXT_PUBLIC_CAL_BOOKING_URL to override. */
  url: process.env.NEXT_PUBLIC_CAL_BOOKING_URL || "https://cal.com/malik-sannie-sfhzzi/30min",
  /** Cal.com username extracted from the URL or env var. */
  get username(): string {
    const url = this.url;
    const match = url.match(/cal\.com\/([^/]+)\//);
    return match?.[1] ?? "malik-sannie-sfhzzi";
  },
  /** Event slug extracted from the URL or env var. */
  get eventSlug(): string {
    const url = this.url;
    const match = url.match(/cal\.com\/[^/]+\/([^/?#]+)/);
    return match?.[1] ?? "30min";
  },
  title: "Selestial — Built Around Your Cleaning Business",
  /** Minimum height for the inline embed container. */
  height: 650,
} as const;

/**
 * iClosed's embeds (DEPRECATED December 9, 2026 — replaced by Cal.com).
 * Kept for reference; the client widget is no longer mounted.
 */
export const ICLOSED = {
  script: "https://app.iclosed.io/assets/widget.js",
  origin: "https://app.iclosed.io",
  scheduler: {
    dataUrl: "https://app.iclosed.io/e/divineacquisitionn/selestial-built-around-your-cleaning-busine",
    title: "Selestial Early Access",
    height: 620,
  },
  details: {
    dataUrl: "https://app.iclosed.io/embed",
    title: "Your call with Selestial",
    height: 340,
  },
} as const;

export const META = {
  title: "Build your AI team · Selestial",
  description: "For cleaning company owners: put Selestial’s AI agents to work on lead follow-up, recruiting, scheduling, customer messages and repeat bookings, within the standards you set. Book a call.",
} as const;

export const CTA = {
  label: "Map Out My AI Team",
} as const;

/**
 * The hero's qualifier. To change who the page speaks to, set ACTIVE_QUALIFIER to another key: one constant,
 * no experiment framework. Written in sentence case; the badge shows it in capitals.
 */
export const QUALIFIERS = {
  /** The positioning of December 12, 2026: owner-operated companies with 3–15 cleaners. Short enough for one line on a phone. */
  team: "For cleaning companies with 3–15 cleaners",
  revenue: "Running a cleaning company generating $10K+/month?",
} as const;
export const ACTIVE_QUALIFIER: keyof typeof QUALIFIERS = "team";

/**
 * Hero order (the owner's decision of December 8, 2026): qualifier, headline, VSL, subhead, CTA, supporting
 * line, proof strip. The proof strip is product facts only (checked December 8, 2026 against
 * convex/lib/departments.ts, convex/lib/permissionCatalog.ts and docs/migration/00-migration.md), never a
 * customer result.
 */
export const HERO = {
  qualifier: QUALIFIERS[ACTIVE_QUALIFIER],
  /** The positioning of December 12, 2026 ("grow without losing control"). */
  headline: "Grow your cleaning company without becoming responsible for more of its daily work.",
  /** Must be the end of `headline`: it is shown in violet, as on the Recruiter page. */
  highlight: "without becoming responsible for more of its daily work.",
  subhead:
    "Selestial’s AI agents take on applicant follow-up, cleaner coverage, quote follow-up and customer retention within the standards you set, so your business grows while the decisions stay yours.",
  supporting: "See what you can delegate, what setup requires and which plan fits your business.",
  proof: [
    { icon: "team", title: `${INCLUDED_COUNT} agents, one workspace`, body: INCLUDED },
    { icon: "shield", title: "A permission for every action", body: "Beyond your limits, it waits for you" },
    { icon: "import", title: "Guided import", body: "From your current software’s export or a spreadsheet" },
    { icon: "meter", title: "One monthly plan", body: "Texts, calls and extra AI usage priced openly" },
  ],
  transparency: "Selestial is AI software for your business: agents that work in your workspace, not a staffing agency or an outsourced admin team.",
} as const;

export const BOOKING = {
  /**
   * The access root's booking section: a working session about the owner's operation, not a product tour.
   * The questions are the ones the iClosed event is meant to ask (docs/marketing/ai-team-campaign.md); they are
   * shown as things to think about, so the page stays true whether or not iClosed has them configured.
   */
  session: {
    eyebrow: "Your working session",
    heading: "Map out your AI team with us.",
    copy: "This isn’t a generic demo. We work through your operation with you: where the follow-up, hiring and coordination still depend on you, what you could delegate first, and what setup and migration would involve.",
    covers: [
      "Where the daily work depends on you today.",
      "What your agents could take on, and under which rules.",
      "What setup and migration would involve, and how long.",
      "Which plan fits, and what usage costs.",
    ],
    questionsTitle: "Worth thinking about before the call",
    questions: [
      "What takes the most time away from running and growing your business?",
      "How many cleaners are working with you right now?",
      "How are you managing the business today: scheduling software, spreadsheets, or texts and a calendar?",
    ],
    calendarHeading: "Pick a time for your session.",
    calendarCopy: "Choose a time that suits you. The call is with the Selestial team, about your business.",
  },
  calendar: {
    heading: "Let’s put your AI team to work.",
    copy: "Tell us what’s taking your time. We’ll explore what Selestial can take on, the standards your agents would follow, and what getting started would involve.",
    expectations: ["Identify the responsibilities you want to hand over.", "See the relevant agents and workflows.", "Understand setup, control and subscription costs."],
    loading: "Loading available times…",
    failed: "The calendar didn’t load. Check your connection, or an ad blocker, and try again.",
    retry: "Try again",
  },
  /** The campaign's own sales video is not supplied yet (release dependency). Never the pre-call video. */
  preview: {
    label: "Walkthrough video coming soon",
    body: "Here’s the team you’d be talking about on the call: each agent owns one part of the work and brings you what needs your judgment.",
  },
} as const;

export type BurdenCard = { agent: PlanAgentId; name: string; pain: string; response: string };

export const BURDEN = {
  id: "the-work",
  headline: "The work keeps coming. It doesn’t all have to come back to you.",
  cards: [
    {
      agent: "sales",
      name: "Sales",
      pain: "An estimate goes unanswered. The follow-up waits until you remember.",
      response: "Sales collects cleaning requirements, prepares quotes within your pricing rules and keeps follow-up moving toward a booking your team can fulfill.",
    },
    {
      agent: "recruiter",
      name: "Recruiter",
      pain: "Applicants stop halfway through. You’re chasing forms instead of making hiring decisions.",
      response: "Recruiter carries application follow-up, interview coordination and onboarding progress. You retain control of hiring decisions.",
    },
    {
      agent: "dispatch",
      name: "Dispatch",
      pain: "A cleaner calls out. You’re finding coverage instead of running the business.",
      response: "Dispatch coordinates assignments, requests acceptance and tracks coverage—bringing unresolved gaps to your attention.",
    },
    {
      agent: "retention",
      name: "Retention",
      pain: "A regular customer disappears. Nobody notices until the schedule gets lighter.",
      response: "Retention follows up after service, tracks concerns and carries authorized outreach to customers who have gone quiet.",
    },
    {
      agent: "customer-care",
      name: "Care",
      pain: "Every customer message interrupts something else.",
      response: "Care handles supported questions using customer records, coordinates the appropriate next step and keeps the customer informed.",
    },
  ] satisfies BurdenCard[],
} as const;

/**
 * Four everyday pieces of follow-through, one per agent, each a path the product runs today (checked December 8,
 * 2026): Sales quotes within your pricing rules and follows up toward a booking (convex/lib/sales/settings.ts);
 * Recruiter reminds about unfinished applications within your sending hours (convex/crons.ts, recruiter.followUps);
 * Dispatch offers an uncovered visit to eligible cleaners in order and raises a gap it can't fill
 * (convex/lib/dispatch/crew.ts); Retention opens a re-engagement case only when a recurring service has ended or a
 * person marked the customer former, never just because time passed (convex/lib/retention/relationships.ts).
 * Names are made up.
 */
export const MOVING = {
  id: "work-moving",
  headline: "Work that keeps moving when you’re not the one pushing it.",
  intro: "Four everyday examples of the follow-through your agents carry, each within the rules you set.",
  youLabel: "Where you come in",
  flows: [
    {
      agent: "sales",
      title: "An inquiry becomes a booking",
      steps: ["A new inquiry asks for a recurring clean.", "Sales collects the details and sends a quote within your pricing rules.", "No reply yet: Sales follows up.", "The customer picks a time. The visit is booked."],
      you: "Only when the request falls outside your published services or discount rules.",
    },
    {
      agent: "recruiter",
      title: "An applicant takes the next hiring step",
      steps: ["Dana stopped halfway through your application.", "Recruiter sends a reminder within your sending hours.", "Dana finishes and picks an interview time."],
      you: "You decide whether to make an offer.",
    },
    {
      agent: "dispatch",
      title: "An uncovered visit gets covered",
      steps: ["Friday’s 9:00 visit has no cleaner assigned.", "Dispatch offers it to eligible cleaners, in the order your rules set.", "Priya accepts. Coverage is confirmed."],
      you: "Only if nobody eligible accepts in time.",
    },
    {
      agent: "retention",
      title: "A customer who stopped gets a follow-up",
      steps: ["A recurring customer’s plan ended and nothing is booked.", "Retention opens a re-engagement case with what the record says.", "Outreach goes out within your permissions and is tracked to an outcome."],
      you: "Approving any offer or credit above your limits.",
    },
  ],
} as const;

/**
 * The longer sales video, after the examples (src/components/campaign/walkthrough.tsx). The copy says only what the
 * video itself covers: who Malik is, the work each agent takes on, and the owner's standards and approvals.
 */
export const WALKTHROUGH = {
  id: "walkthrough",
  label: "The longer walkthrough",
  headline: "Built by someone who runs a cleaning company.",
  copy: "Malik built Selestial after running his own cleaning company. In five and a half minutes he covers what Sales, Recruiter, Dispatch and Quality take on, and how you choose what runs on its own and what waits for you.",
} as const;

/** The section before the work: why growth runs into the owner's own time. Uses BURDEN's cards. */
/**
 * The comparison (the positioning of December 12, 2026): what software usually promises next to the responsibility
 * Selestial's agents take on. Each right-hand line is work an agent does today (convex/lib/departments.ts). No other
 * product is named.
 */
export const COMPARE = {
  id: "compare",
  headline: "Most software helps you manage the work. Selestial takes responsibility for it.",
  intro: "Scheduling and CRM tools organize your business, but the follow-up still waits on you. Selestial’s agents carry it forward within your standards and bring you the decisions.",
  columns: { usual: "The usual software pitch", selestial: "With Selestial" },
  close: "Grow without losing control: you set the standards, the agents carry the work.",
  rows: [
    { usual: "Manage your applicants", selestial: "Delegate applicant follow-up", agent: "Recruiter" },
    { usual: "Organize your calendar", selestial: "Coordinate cleaner coverage", agent: "Dispatch" },
    { usual: "Track your estimates", selestial: "Follow up on outstanding quotes", agent: "Sales" },
    { usual: "Store customer information", selestial: "Identify and act on retention opportunities", agent: "Retention" },
    { usual: "Manage your workflows", selestial: "Give agents responsibilities within your standards", agent: "Every agent" },
  ],
} as const;

export const LIMIT = {
  id: BURDEN.id,
  headline: "Your next stage of growth needs more capacity—not more of your evenings.",
  intro: "More clients mean more quotes to chase, more cleaners to hire and more visits to cover. Today most of that follow-up, staffing and coordination still waits on you.",
} as const;

export const CONTROL = {
  id: "control",
  headline: "Delegate the follow-through. Keep control of the decisions.",
  copy: "Your agents work to your standards and stop where your rules say a person decides. Each action has its own permission, so you choose what runs on its own and what waits for you.",
  /** Each is a control the product has (permissionCatalog.ts ceilings, sales discount band, messaging monthly limit, Retention's per-action and per-day limits). */
  points: [
    { title: "Your standards", body: "Prices, service areas, cleaner requirements and the rules for customer changes." },
    { title: "Your approval rules", body: "Off, Ask me first, Act and notify me, or Act automatically. No hiring offer goes out that you haven’t approved." },
    { title: "Your spending limits", body: "Discount bands, a monthly messaging limit, and limits on what Retention may offer." },
    { title: "Your decisions on exceptions", body: "Anything outside your rules comes to you with the reason and what has already been done." },
  ],
  panelTitle: "Agent permissions",
  note: "Illustrative settings. Changing them here changes nothing in any account.",
  levels: [
    { id: "auto", label: "Act automatically" },
    { id: "notify", label: "Act and notify me" },
    { id: "wait", label: "Wait for my decision" },
    { id: "bring", label: "Bring it to me" },
  ],
  rows: [
    { id: "quote", agent: "sales", label: "Follow up on an unanswered quote", level: "notify" },
    { id: "accept", agent: "dispatch", label: "Request cleaner acceptance", level: "auto" },
    { id: "offer", agent: "recruiter", label: "Send a hiring offer", level: "wait" },
    { id: "exception", agent: "customer-care", label: "Handle an exception outside policy", level: "bring" },
  ],
  supporting: "You can see what happened, what’s in progress and what needs your decision.",
} as const;

/**
 * What setup involves, in the order the product runs it (docs/onboarding/00-plan.md and 01-activation.md,
 * docs/migration/00-migration.md). There is no committed delivery time anywhere in the code or the docs, so the page
 * says the timeline is agreed on the call and never names a number of days.
 */
export const SETUP = {
  id: "setup",
  headline: "What setup involves.",
  intro: "Setup follows the same steps for every company. How long it takes depends on what you’re moving and which workflows you start with, so we agree the timeline with you on the call.",
  steps: [
    { title: "Company context", body: "Your services, prices, service areas and policies, read from your own website where it helps and confirmed by you." },
    { title: "Integrations", body: "Connect what you already use, such as Google Calendar, Google Sheets or a Gmail hiring inbox, where a connection exists." },
    { title: "Selected workflows", body: "Choose where to start and what each agent may do. Nothing is switched on just by finishing setup." },
    { title: "Migration scope", body: "Import clients, properties, recurring plans and upcoming bookings. You review every record before anything is released." },
    { title: "Activation", body: "Start your agents on a reviewed first batch of work, within the permissions you set." },
  ],
  timing: "Timeline: agreed with you on the call, once we know your scope.",
} as const;

export const FAQ = {
  id: "questions",
  headline: "Questions owners ask first",
  items: [
    {
      q: "What can the agents do independently?",
      a: "Only what you allow. Each action has its own permission: Off, Ask me first, Act and notify me, or Act automatically. A new workspace starts with agents asking first, and allowing a reminder never allows a discount or a change to an assignment. Anything beyond the limits you set waits for you.",
    },
    {
      q: "What information do I need to provide?",
      a: "Your services and prices, service areas, hours and availability, your cleaner requirements, and the rules for changes and exceptions. Agents work from those records, so we’ll go through what to set up first on the call.",
    },
    {
      q: "Can I start with the responsibilities creating the most work?",
      a: "Yes. Each agent and each permission is switched on separately, so you can begin with the work that takes most of your time and hand over more as you gain confidence.",
    },
    {
      q: "What if I already use other scheduling software?",
      a: "Selestial runs your operation in its own workspace. A guided import brings in clients, properties, recurring plans and upcoming bookings from your current software’s CSV exports or a spreadsheet; you review every record before anything is released. We’ll talk through what moving over would involve for you.",
    },
    {
      q: "What happens when an agent cannot resolve something?",
      a: "It brings it to you with the reason and what it has already done: a decision above your limits, a gap in coverage it couldn’t fill, a request outside your policies. You can take over a conversation, change a decision or pause an agent at any time.",
    },
    {
      q: "What is included, and what usage costs extra?",
      a: `The Operate plan is $${PUBLIC_MONTHLY_CENTS.operate / 100} a month ($${EARLY_OFFER.monthlyCents / 100} a month for your first ${EARLY_OFFER.months} months for the first ${EARLY_OFFER.places} companies, while places last). It includes ${INCLUDED}${BONUS ? ` (early users also get ${BONUS})` : ""}, the workspace, and a monthly allowance of Selestial Credits for AI work. Text messages, calls and other outside services are measured separately and priced openly. When credits run out, new AI work pauses; nothing is bought automatically. Implementation and migration help beyond the guided import are scoped separately.`,
    },
  ],
} as const;

export const FINAL = {
  headline: "You built a cleaning business. You shouldn’t have to be every department.",
  copy: "Let’s explore what Selestial’s AI team could take off your plate.",
} as const;

export const FOOTER = {
  note: "Selestial is AI software for cleaning companies. Product examples on this page use made-up names and figures.",
} as const;

/**
 * A customer story, shown straight after the booking section, and ONLY while `approved` is true.
 *
 * Approved by the owner on December 8, 2026 (relayed by the coordinator), with these confirmed facts: Will Cole,
 * Mean Cleaning & Restoration, an early Selestial user; $16K in NEW monthly recurring revenue in 42 days, using
 * Selestial; name, quote and video (Wistia 6p65esjllh, 9:16) approved for this page. Only that figure was
 * confirmed: no other statistic from older write-ups may be added here without the owner's confirmation.
 *
 *   approved      set false to hide the section at once.
 *   attribution   only "selestial" lets the page say "using Selestial". "growth-partner" credits `partner` instead.
 *
 * Never call it typical or guaranteed (the disclaimer says so).
 */
export type CaseStudy = {
  approved: boolean;
  attribution: "selestial" | "growth-partner";
  /** Who the work was with when attribution is "growth-partner". */
  partner: string;
  /** The small label above the story. */
  label: string;
  person: string;
  role: string;
  business: string;
  days: number;
  stats: readonly { value: string; label: string }[];
  /** The headline's number: must be one of `stats`. */
  headlineStat: string;
  quote: string;
  video: VideoSource;
  /** The full story: an expandable panel when it has paragraphs, a link when it has an address. Hidden when empty. */
  story: { label: string; paragraphs: readonly string[]; href: string | null };
  disclaimer: string;
};

export const CASE_STUDY: CaseStudy = {
  approved: true,
  attribution: "selestial",
  partner: "Malik’s growth team",
  label: "Early Selestial user",
  person: "Will Cole",
  role: "Owner",
  business: "Mean Cleaning & Restoration",
  days: 42,
  stats: [
    { value: "$16K", label: "New monthly recurring revenue" },
    { value: "42 days", label: "From start to that result" },
  ],
  headlineStat: "$16K",
  quote:
    "Just want to take the time out to thank Malik for his patience, for just being very resourceful and having a passion for my business as much as I do. And also, with Malik, he’s very, very informative and very prompt, and there’s nothing that Malik doesn’t know when it comes to growing your business.",
  video: { kind: "wistia", mediaId: "6p65esjllh", title: "Will Cole, Mean Cleaning & Restoration", portrait: true },
  story: { label: "Read the full story", paragraphs: [], href: null },
  disclaimer: "Individual results vary. One business’s result, not typical or guaranteed: yours depends on your market, team and offer.",
};

/** The case study's headline. Says "using Selestial" only when the attribution is Selestial's own. */
export function caseStudyHeadline(study: CaseStudy): string {
  const result = `${study.person}’s cleaning business generated ${study.headlineStat} in new MRR in ${study.days} days`;
  return study.attribution === "selestial" ? `${result} using Selestial.` : `${result} working with ${study.partner}.`;
}

/** The disclaimer Meta ad landing pages carry (every page on the access host). */
export const META_DISCLAIMER =
  "This site is not a part of the Facebook™ website or Meta Platforms, Inc. Additionally, this site is not endorsed by Facebook™ or Meta in any way. FACEBOOK™ is a trademark of Meta Platforms, Inc.";

/** The access host's booking page (/book-a-call there; src/app/ai-team/book). */
export const BOOK_PAGE = {
  title: "Book your call · Selestial",
  eyebrow: "Book a call",
  headline: "Let’s put your AI team to work.",
  lead: "Pick a time that suits you. We’ll talk about the work you want to hand over, the standards your agents would follow, and what getting started would involve.",
  back: "See how Selestial works",
} as const;
