/**
 * /ai-team: the focused campaign page for booking a call (docs/marketing/ai-team-campaign.md). Every word and
 * every provider setting on that page is here, so copy and embeds change in one place.
 *
 * Product facts used below were checked on December 2, 2026 against convex/lib/departments.ts (Sales,
 * Recruiter, Dispatch, Retention and Care built), convex/lib/billing/catalog.ts (Operate is the plan on sale;
 * Marketing unreleased; Quality only in Expand or as the early-user bonus), docs/care/00-architecture.md and
 * docs/migration/00-migration.md. Nothing here states a customer result; every product picture is an example.
 */
import type { PlanAgentId } from "@/lib/marketing/content";

export const AI_TEAM_PATH = "/ai-team";
/** The booking section every primary button scrolls to. */
export const BOOKING_ANCHOR = "book";

/** iClosed's embeds, exactly as supplied (December 2, 2026). */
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
  label: "Build My AI Team",
  supporting: "Let’s discuss what your agents could take off your plate.",
} as const;

export const HERO = {
  audience: "For cleaning company owners",
  headline: "You shouldn’t have to wear every hat in your cleaning business.",
  violet: "Put AI agents to work across your operation.",
  paragraph:
    "You’re the owner—and somehow the salesperson, recruiter, dispatcher and customer support team, too. Selestial’s AI agents follow up with leads, move applicants forward, coordinate cleaners and keep customers engaged—within the standards you set.",
  benefit: "More capacity to grow. Less daily chasing. You stay in control.",
  transparency: "Selestial is AI software for your business: agents that work in your workspace, not a staffing agency or an outsourced admin team.",
} as const;

export const BOOKING = {
  video: {
    heading: "See what you can hand off to your AI team.",
    copy: "See how Selestial carries the follow-up, coordination and next steps that keep coming back to you.",
  },
  calendar: {
    heading: "Let’s put your AI team to work.",
    copy: "Tell us what’s taking your time. We’ll explore what Selestial can take on, the standards your agents would follow, and what getting started would involve.",
    expectations: ["Identify the responsibilities you want to hand over.", "See the relevant agents and workflows.", "Understand setup, control and subscription costs."],
    loading: "Loading available times…",
    failed: "The calendar didn’t load. Check your connection, or an ad blocker, and try again.",
    retry: "Try again",
    /** Shown under GoHighLevel: its own redirect opens the pre-call page after booking. */
    ghlAfter: "After you book, you’ll go straight to a short page to prepare for the call.",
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
 * One business, one morning. Each step is a connection that exists in the product: a booked visit starts
 * Dispatch's coverage (convex/jobs.ts → coverJob), and Care routes a request for work outside the booked service
 * to Sales, which owns custom scope (docs/care/00-architecture.md). Names, times and prices are made up.
 */
export const COORDINATED = {
  id: "coordinated",
  headline: "One business. A coordinated AI team.",
  intro: "One booking, followed from the first reply to the visit.",
  columns: { trigger: "What happened", owner: "Who owns the next step", action: "What the agent did", owner_needed: "What still needs you" },
  steps: [
    {
      agent: "sales",
      trigger: "A customer accepts a $185 quote and asks for Friday at 9:00.",
      action: "Sales checked Friday against your cleaners’ availability, held the time and booked the visit.",
      needs: null,
    },
    {
      agent: "dispatch",
      trigger: "The new visit needs a cleaner.",
      action: "Dispatch offered it to eligible cleaners in order. Priya accepted; coverage is confirmed.",
      needs: null,
    },
    {
      agent: "customer-care",
      trigger: "The customer texts: “Could you also clean inside the oven?”",
      action: "Care answered from the booking, and passed the extra work to Sales, which owns changes in scope.",
      needs: null,
    },
    {
      agent: "sales",
      trigger: "Inside-oven cleaning isn’t one of your published services.",
      action: "Sales prepared the request with the customer’s details and held it, because pricing new work is your call.",
      needs: "Price the oven add-on, or decline it. Care tells the customer either way.",
    },
  ] as const,
} as const;

export const CONTROL = {
  id: "control",
  headline: "Delegate the follow-through. Keep your standards.",
  copy: "Your prices. Your service areas. Your cleaner requirements. Your rules for customer changes. Give each agent permission to act on the responsibilities you choose.",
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

export const FAQ = {
  id: "questions",
  headline: "Questions owners ask first",
  items: [
    {
      q: "What can the agents do independently?",
      a: "Only what you allow. Each action has its own permission: off, propose it for your approval, act and tell you, or act on its own. A new workspace starts with agents proposing, and allowing a reminder never allows a discount or a change to an assignment. Anything beyond the limits you set waits for you.",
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
      q: "What if I already use Jobber, Housecall Pro or BookingKoala?",
      a: "Selestial runs your operation in its own workspace. A guided import brings in clients, properties, recurring plans and upcoming bookings from CSV exports of Jobber, Housecall Pro, BookingKoala or a spreadsheet; you review every record before anything is released. Read-only connections to Jobber and Housecall Pro are available too. We’ll talk through what moving over would involve for you.",
    },
    {
      q: "What happens when an agent cannot resolve something?",
      a: "It brings it to you with the reason and what it has already done: a decision above your limits, a gap in coverage it couldn’t fill, a request outside your policies. You can take over a conversation, change a decision or pause an agent at any time.",
    },
    {
      q: "What is included, and what usage costs extra?",
      a: "The Operate plan is $299 a month ($199 a month for your first 12 months for the first 25 companies, while places last). It includes Sales, Recruiter, Dispatch, Retention and Care, the workspace, and a monthly allowance of Selestial Credits for AI work. Text messages, calls and other outside services are measured separately and priced openly. When credits run out, new AI work pauses; nothing is bought automatically. Implementation and migration help beyond the guided import are scoped separately.",
    },
  ],
} as const;

export const FINAL = {
  headline: "You built a cleaning business. You shouldn’t have to be every department.",
  copy: "Let’s explore what Selestial’s AI team could take off your plate.",
} as const;

export const FOOTER = {
  note: "Selestial is AI software for cleaning companies. Product pictures on this page are examples with made-up names and figures.",
} as const;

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
