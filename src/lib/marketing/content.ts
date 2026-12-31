/**
 * Every word on the public site. Screens read from here so copy changes in one place.
 *
 * Nothing here states a customer result. Every product picture is labelled as an example with fictional
 * records. What an agent or plan includes is decided in catalog.ts from the product's own definitions;
 * this file only describes it. docs/website/00-refresh-audit.md lists the claims held back.
 */
import { FREE_TRIAL } from "../../../convex/lib/billing/publicCatalog";
import { ACTIONS, PERSON_ONLY } from "../../../convex/lib/permissionCatalog";
import { ALL_AGENTS, BONUS_AGENTS, INCLUDED_AGENTS, PLAN_FACTS, agentDisplayName, listNames, type AgentId as CatalogAgentId } from "./catalog";

export const TAGLINE = "AI office team for cleaning companies.";

export const SITE_DESCRIPTION =
  "Selestial is AI office software for cleaning companies. It helps you respond to leads, hire cleaners and cover call-outs, and you decide what needs approval.";

/** Where "Book a call" lives: the second way in, for owners who want to talk first. */
export const BOOK_CALL_PATH = "/book-a-call";
/** The operations assessment's old address. It redirects to the booking page, keeping its query. */
export const ASSESSMENT_PATH = "/assessment";
/** Where "Sign up" goes: the account page on the app host (the public host redirects it there, src/lib/hosts.ts). */
export const SIGNUP_PATH = "/signup";
/**
 * "Sign up" from the pricing card: account creation, then straight to Plan & Usage with Operate's price shown to
 * confirm (src/components/app/settings/billing.tsx). The chosen plan rides in `next`, which sign-up keeps through
 * every step (src/lib/auth/routes.ts safeNext); nothing is bought until the Owner confirms the exact charge.
 */
export const OPERATE_SIGNUP_PATH = `/signup?next=${encodeURIComponent("/app/settings/billing?plan=operate")}`;

/**
 * "Try 7 days free", the primary call to action (the Owner's decisions of December 25 and 31, 2026): account creation, then
 * Plan & Usage, where Launch and Operate each show their trial, price and first charge date to confirm.
 */
export const TRIAL_SIGNUP_PATH = `/signup?next=${encodeURIComponent("/app/settings/billing")}`;

/** Any agent. Kept under both names other pages import. */
export type AgentId = CatalogAgentId;
export type PlanAgentId = CatalogAgentId;

/** The primary call to action, everywhere it appears. The note says where it leads before the click. */
export const PRIMARY_CTA = { label: `Try ${FREE_TRIAL.days} days free`, note: "On Launch or Operate. Card required.", short: `Try ${FREE_TRIAL.days} days free` } as const;
/** The second way in, beside or under the primary one. */
export const SECONDARY_CTA = { label: "Book a call", lead: "Prefer to talk first?" } as const;

export const NAV = {
  cta: PRIMARY_CTA.short,
  openMenu: "Open menu",
  skipToContent: "Skip to content",
} as const;

export const EXAMPLE_LABEL = "Example";
export const EXAMPLE_RECORDS = "Example with fictional records";

/**
 * The homepage's anchors. Ids are stable: older links (/#philosophy, /#problem, /#how-agents-work) land on the nearest
 * one. Some sit on a collapsed detail (coordination, platform, connections); src/components/marketing/disclosure.tsx
 * opens it when the address points there.
 */
export const HOME_SECTIONS = {
  who: "who-its-for",
  demo: "see-it-work",
  seen: "what-they-see",
  control: "control",
  agents: "agents",
  coordination: "how-it-works",
  results: "results",
  platform: "platform",
  setup: "setup",
  connections: "connections",
  pricing: "pricing",
  faq: "faq",
  why: "why-it-acted",
  final: "early-access",
} as const;

const numberWord = (count: number) => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][count] ?? String(count);
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const HERO = {
  /** The pill above the headline. "First" is the Owner's claim (December 25, 2026); change it here if it stops being true. */
  pill: "The first agentic AI platform for cleaning companies",
  /** Two beats on two lines: what the owner wants, and what Selestial is. */
  headline: ["Grow your cleaning company.", "Your AI team runs the office."],
  /** What Selestial is, in one plain category every page and llms.txt repeat, then what it's for. */
  supporting: "Selestial is AI office software for cleaning companies. It helps teams respond to leads, hire cleaners and cover last-minute schedule changes.",
  control: "You set the prices and decide what needs your approval.",
  primaryCta: PRIMARY_CTA.short,
  primaryNote: PRIMARY_CTA.note,
  secondaryCta: "Watch Demo",
  /**
   * The early-user bonus agent, from the billing catalog. Shown beside the plan it comes with, not in the hero. Null when
   * the plan on sale already includes every bonus agent (Quality joined Operate on December 19, 2026), so nothing is
   * promised as a bonus that every buyer gets anyway.
   */
  badge: BONUS_AGENTS.length
    ? {
        label: "Early-user bonus",
        text: `${agentDisplayName(BONUS_AGENTS[0])} reviews each finished visit’s checklist and photos`,
        short: `${agentDisplayName(BONUS_AGENTS[0])} reviews job photos`,
        href: `/agents/${BONUS_AGENTS[0]}`,
      }
    : null,
  /**
   * Cleaning companies that run on Selestial, named at the Owner's direction (December 11, 2026).
   * Each logo is the company's own: Bay Area Cleaning Pros' from its site's header, NovaraCleaning's from its owner.
   * `accent` is the part of the wordmark its own logo colors. Names and logos belong to their owners.
   */
  usedBy: {
    label: "Used by",
    companies: [
      { name: "Bay Area Cleaning Pros", logo: "/customers/bayareacleaningpros.svg", accent: { text: "Pros", color: "#7B13D4" } },
      { name: "NovaraCleaning", logo: "/customers/novaracleaning.png" },
    ],
  },
  /** Live integrations with their own logo (checked by content.test.ts), shown with setup. Names and logos belong to their owners. */
  worksWith: { label: "Works with", ids: ["gmail", "google-calendar", "quo", "highlevel", "square", "stripe", "google-sheets"] },
} as const;

/**
 * The strip above the header. One message, written from the billing catalog, with no counter or deadline.
 * The id changes with the offer, so a visitor who closed an older message sees a new one.
 */
export const ANNOUNCEMENT = {
  id: `early-offer-${PLAN_FACTS.early.price}-${PLAN_FACTS.early.months}`,
  label: "Early access",
  // Who, which plan, how much, for how long and the price after, on every public page (tests/e2e/smoke.mjs).
  text: `First ${PLAN_FACTS.early.places} companies on ${PLAN_FACTS.early.appliesTo}: ${PLAN_FACTS.early.price}/month for your first ${PLAN_FACTS.early.months} months, then ${PLAN_FACTS.price}.`,
  short: `${PLAN_FACTS.early.appliesTo}: ${PLAN_FACTS.early.price}/month, first ${PLAN_FACTS.early.months} months.`,
  link: { href: "/#pricing", label: "See pricing" },
  dismiss: "Dismiss announcement",
} as const;

/**
 * The hero picture: one job changing hands over one evening, in order. The same Oak Street visit opens the walkthrough
 * (scenarios.ts "cancellation"); names, times and the address match it. Every name is made up.
 */
export const HERO_JOB = {
  label: EXAMPLE_RECORDS,
  title: "Thursday’s 9 AM clean is covered.",
  visit: "Oak Street · Thursday, 9 AM",
  service: "Standard clean",
  /** In the order they happen, on Wednesday evening. Priya accepts at 6:12 PM on every screen of the page (screens.ts). */
  callout: { from: "Text from Jo, cleaner", when: "6:05 PM", text: "So sorry — I can’t make Thursday’s 9 AM at Oak Street." },
  dispatch: { agent: "dispatch", name: "Dispatch", text: "Checks who’s free, cleared for the job and next in your offer order." },
  offer: { to: "Text to Priya, cleaner", when: "6:06 PM", text: "Cover needed. Standard clean, Thursday at 9:00 AM.", accepted: "Priya accepted" },
  result: { to: "On your schedule", when: "6:12 PM", text: "Priya has it. The customer’s time didn’t change." },
  fallback: "Dispatch sends cover offers on its own only when you set them to Act and notify me. If nobody accepts, the visit comes back to you, still on the schedule.",
} as const;

/** The scripted scenarios live in scenarios.ts; this is the section around them. */
export const DEMO = {
  id: HOME_SECTIONS.demo,
  headline: "What’s waiting on your phone?",
  lead: "Pick a message to see what Selestial handles and when it needs you.",
  note: "Examples with fictional records. Nothing is sent.",
  /** The visible choices, in order, then "More examples" for the rest. Ids are scenarios.ts ids. The first is the default. */
  featured: [
    { id: "cancellation", label: "Cleaner called out" },
    { id: "inquiry", label: "New quote" },
    { id: "reschedule", label: "Change a visit" },
  ],
  more: "More examples",
  moreHint: "Choose an example",
  controls: { play: "Play", pause: "Pause", replay: "Replay", previous: "Previous step", next: "Next step" },
  panels: { incoming: "The message", now: "What Selestial did", context: "What it used", steps: "Every step", handoffs: "Who handled it", output: "The result", quote: "The quote Sales sent" },
  details: "See what was checked",
  outcome: "Outcome",
  stepOf: (step: number, total: number) => `Step ${step} of ${total}`,
  waiting: "Appears when this step is reached",
  scenarioLabel: "Examples",
} as const;

/** Per agent: what it carries, what stays with the owner, and what it needs set up. Kept short on purpose. */
export const AGENT_SUMMARY: Record<AgentId, { does: string; staysWithYou: string; setup: string; connections: string[] }> = {
  marketing: {
    does: "Plans campaigns from your open capacity, services and reviews, drafts the ads, offer and a month of posts, and prepares a launch package for Meta or Google.",
    staysWithYou: "Approving, and every dollar. Ads spend only inside an ad-spend authorization you give.",
    setup: "Your services and service area in Selestial.",
    connections: ["google-drive", "google-business-profile"],
  },
  prospector: {
    does: "Finds suitable businesses in your service area, verifies the person who buys cleaning, writes to them from your own mailbox, answers basic questions and hands qualified interest to Sales.",
    staysWithYou: "The industries it approaches, its monthly credit limit and its permission to write. Pricing, walkthroughs and closing stay with Sales.",
    setup: "Published commercial services, your service area, and a mailbox for outreach.",
    connections: ["gmail"],
  },
  sales: {
    does: "Answers inquiries by text and email, asks only what your price needs, quotes from your published services, follows up, and books accepted quotes around real capacity.",
    staysWithYou: "Discounts outside your band, and custom or commercial prices.",
    setup: "Published services and prices.",
    connections: ["texting-number", "quo", "highlevel", "gmail", "google-ads", "google-local-services-ads"],
  },
  retention: {
    does: "Follows service concerns to an outcome the customer confirms, keeps recurring plans running, prepares renewals, and sends return offers to eligible former customers.",
    staysWithYou: "Refunds or compensation above your limit, and return offers until you allow them.",
    setup: "Customer history in Selestial, booked or imported.",
    connections: ["texting-number", "gmail", "google-business-profile"],
  },
  dispatch: {
    does: "Offers visits to eligible cleaners in your order, takes acceptances from a text link, finds cover when someone drops, and follows each visit’s reported status.",
    staysWithYou: "Reassigning a confirmed visit, declaring a no-show, and any gap it can’t fill in time.",
    setup: "Cleaners with availability, and a texting number for offers.",
    connections: ["texting-number", "quo", "google-calendar"],
  },
  quality: {
    does: "Reviews each finished visit against the standard that applied, asks the cleaner once for missing evidence, investigates concerns and checks corrections.",
    staysWithYou: "Closing the visit, every finding, and any safety, damage or conduct concern.",
    setup: "Checklists and photo requirements for your services.",
    connections: ["google-drive"],
  },
  "customer-care": {
    does: "Answers clients’ texts and email from their visits, plans and invoices, has each change done by the agent that owns it, and keeps the client informed until it’s resolved.",
    staysWithYou: "Late-change fees, refunds and contract changes, and anything urgent or unsafe.",
    setup: "Your change notice and Care’s playbook.",
    connections: ["texting-number", "highlevel", "gmail"],
  },
  recruiter: {
    does: "Works your hiring inbox: screens against requirements you publish, invites applicants, schedules interviews, prepares offers, and runs onboarding to readiness.",
    staysWithYou: "What each role requires, what it offers, and how much of the hiring you hand over.",
    setup: "A hiring role and its requirements.",
    connections: ["gmail", "google-calendar"],
  },
};

/**
 * "Where could you use a hand?": customer-facing groups over the real catalog. The groups are navigation only; each
 * agent keeps its canonical department in catalog.ts, and content.test.ts checks every agent is in exactly one group.
 */
export const TEAM = {
  id: HOME_SECTIONS.agents,
  headline: "Where could you use a hand?",
  lead: `${capitalized(numberWord(ALL_AGENTS.length))} agents. Pick what’s eating your week, and see who takes it.`,
  yoursLabel: "Stays with you",
  pageLink: (name: string) => `How ${name} works`,
  groups: [
    { id: "schedule", label: "Fill my schedule", agents: ["sales", "marketing", "prospector"] },
    { id: "crew", label: "Hire cleaners and cover jobs", agents: ["recruiter", "dispatch"] },
    { id: "customers", label: "Keep customers coming back", agents: ["customer-care", "quality", "retention"] },
  ] satisfies { id: string; label: string; agents: AgentId[] }[],
  tasks: {
    sales: { task: "Replies to a new quote request with your price and open times, books the time the customer picks and follows up if they go quiet.", yours: "Discounts above your limit, and any custom or commercial price." },
    marketing: { task: "Drafts a campaign to fill next week’s open days: the offer, the ads and a lead form, ready for you to launch.", yours: "Approving it and every dollar. It launches in your own ad account." },
    prospector: { task: "Finds offices near you that buy cleaning and writes to the person who books it. When one is interested, Sales arranges a walkthrough.", yours: "Which businesses it approaches, and the final bid after the walkthrough." },
    recruiter: { task: "Screens applicants against the requirements you publish, books interviews into your open times and runs onboarding.", yours: "What each role requires, what it offers and how much of the hiring you hand over." },
    dispatch: { task: "Offers an open visit to available cleaners in your order and confirms whoever accepts by text.", yours: "Moving a confirmed visit, and any gap it can’t fill in time." },
    "customer-care": { task: "Answers a client who wants to move Friday’s clean, gets the new time confirmed and tells them it’s done.", yours: "Late-change fees, refunds, contract changes and anything urgent." },
    quality: { task: "Checks a finished visit’s checklist and photos, and asks the cleaner once for anything missing.", yours: "Closing the visit, every finding, and any damage or safety concern." },
    retention: { task: "Reaches out to a regular who stopped booking, with the return offer you approved, and hands the yes to Sales.", yours: "Return offers until you allow them, and refunds above your limit." },
  } satisfies Record<AgentId, { task: string; yours: string }>,
  /** The coordination example, behind a disclosure in this section. */
  coordination: "See how agents hand off a customer complaint",
} as const;

/** A request that crosses several agents, shown one handoff at a time. Fictional records. */
export const COORDINATION = {
  id: HOME_SECTIONS.coordination,
  eyebrow: "How the agents coordinate",
  headline: "What if a customer says we missed a spot?",
  lead: "Each step goes to the agent responsible for it, and the customer hears from one place.",
  event: { label: "What came in", title: "“The shower wasn’t cleaned yesterday.”", from: "Dana R. · text message" },
  steps: [
    { agent: "customer-care", action: "Acknowledges Dana and opens the case", detail: "No findings, refunds or promises in the reply." },
    { agent: "quality", action: "Investigates from the visit’s evidence", detail: "The checklist shows the shower checked; one required photo is missing." },
    { agent: "quality", action: "Plans a return visit", detail: "Shower only, with the photo the re-clean must show." },
    { agent: "retention", action: "Arranges it with Dana", detail: "A re-clean inside your limit; above it would come to you." },
    { agent: "dispatch", action: "Finds a cleaner for the return visit", detail: "Offered to the original cleaner first, in your order." },
    { agent: "retention", action: "Asks Dana to confirm it’s fixed", detail: "Her answer is recorded apart from Quality’s check." },
  ],
  closing: "You can follow every step in Activity, and step in at any of them.",
  controls: { play: "Play", pause: "Pause", previous: "Previous handoff", next: "Next handoff" },
} as const;

/** Permission levels, in the app's own words (src/components/app/screens/agent-permissions.tsx). */
export const LEVEL_WORDS = {
  off: { label: "Off", body: "The agent never does this." },
  propose: { label: "Ask me first", body: "The agent prepares it. You approve, change or skip it." },
  execute_and_report: { label: "Act and notify me", body: "The agent does it and tells you each time." },
  execute: { label: "Act automatically", body: "The agent does it. You can see it in Activity." },
} as const;
export type LevelId = keyof typeof LEVEL_WORDS;

const actionLabel = (key: string) => {
  const def = ACTIONS.find((action) => action.key === key);
  if (!def) throw new Error(`Unknown permission ${key}`);
  return def;
};

/** The control section's four examples, each a real action from convex/lib/permissionCatalog.ts. */
export const CONTROL = {
  id: HOME_SECTIONS.control,
  eyebrow: "You stay in control",
  headline: "How much should it do without you?",
  sub: "Slide it. Change your mind any time.",
  lead: "Every action an agent can take has its own setting. Almost everything a customer, cleaner or applicant would see starts on Ask me first, and you loosen it only where you’re comfortable. Client Care starts out allowed to answer clients from their own records, confirm a request or complaint arrived, and send a payment link.",
  /**
   * One customer's text, answered four ways: what Sales does with "Reply, collect details and send a quote" at each level.
   * The levels are LEVEL_WORDS; the price is the Standard clean template's own (convex/lib/services/templates.ts).
   */
  slider: {
    action: "sales.reply_and_quote",
    agent: "sales" as AgentId,
    label: "What Sales may do when a customer asks",
    start: "propose" as LevelId,
    customer: { name: "Maria", initials: "MR" },
    ask: "Do you do inside the fridge?",
    reply: "Hi Maria! Yes, we do inside the fridge. It’s $35 extra. Shall I add it?",
    stops: {
      off: { short: "It never does this.", state: "Yours to answer", note: "Maria’s text waits in your Inbox. You write back." },
      propose: { short: "It writes. You send.", state: "Waiting for you", note: null },
      execute_and_report: { short: "It sends, then tells you.", state: "Sent to Maria", note: "You get an email: Sales answered Maria." },
      execute: { short: "It sends. Look any time.", state: "Sent to Maria", note: "It’s in Activity, with the time and the reason." },
    } satisfies Record<LevelId, { short: string; state: string; note: string | null }>,
    buttons: ["Send it", "Change it"],
  },
  tiles: [
    { id: "start", title: "Start slow.", body: "Sales replies, quotes, cleaner offers and job offers all start on Ask me first." },
    { id: "each", title: "One job at a time.", body: "Let follow-ups go out. Keep quotes for yourself. You choose each one." },
    { id: "never", title: "Some things never move.", body: "A hiring offer you haven’t approved, or a discount past your limit, always comes to you." },
  ],
  details: "See every setting and what never leaves your hands",
  detailsHint: "Every action an agent can take has its own setting.",
  examples: [
    { key: "sales.follow_up", agent: "sales", situation: "A quote has gone unanswered for two days", result: "proceeds", resultLabel: "Proceeds", why: "Allowed to act automatically once you choose that." },
    { key: "sales.discount_out_of_band", agent: "sales", situation: "A customer wants 20% off; your limit is 10%", result: "waits", resultLabel: "Waits for you", why: "A discount above your limit can never go above Ask me first." },
    { key: "recruiter.advance_candidate", agent: "recruiter", situation: "An applicant did well in the interview", result: "owner", resultLabel: "Stays with you", why: "Moving a candidate forward after an interview is always your decision." },
    { key: "dispatch.run_backup_coverage", agent: "dispatch", situation: "No one accepted tomorrow’s 9:00 in time", result: "escalated", resultLabel: "Escalated", why: "When the backup steps run out, the visit comes to you with what was tried." },
  ] as const,
  actionLabel: (key: string) => actionLabel(key).label,
  ceilingOf: (key: string) => actionLabel(key).ceiling,
  personOnlyTitle: "Never an agent’s call, at any setting",
  personOnly: PERSON_ONLY.map((item) => item.label),
  ways: [
    { id: "review", title: "Review the work", body: "Approvals collect every decision in one queue; Activity shows what each agent did and why." },
    { id: "instruct", title: "Change instructions", body: "Edit an agent’s playbook, limits and permissions. New work follows the change." },
    { id: "takeover", title: "Take over", body: "Take over a conversation and the agent sends nothing more in it until you hand it back." },
    { id: "pause", title: "Pause an agent", body: "Pause one agent or all of them. Records, schedules and cleaner links keep working." },
  ],
  principle: "A sent message isn’t treated as done. Each piece of work stays open until it has a confirmed result, a next step with a date, or a decision waiting for you.",
  dial: {
    title: "Try a setting",
    actionLabel: "Action",
    levelLabel: "Permission",
    actions: ["sales.follow_up", "care.reschedule_visit", "retention.reactivation_offer", "recruiter.send_offer"].map((key) => {
      const def = actionLabel(key);
      return { key, agent: def.agent as AgentId, label: def.label, ceiling: def.ceiling as LevelId };
    }),
    ceilingNote: (label: string) => `This action can’t go above ${label}.`,
    note: "Each permission is separate. Allowing a reminder does not allow a discount or a change to an assignment.",
  },
  /** The owner's one simulated choice. The visitor picks; nothing is chosen for them and nothing is sent. */
  decision: {
    agent: "sales" as AgentId,
    label: "Needs you",
    example: "Example · nothing is sent",
    request: "Maria asked for 20% off a recurring clean.",
    limit: "Your limit is 10%.",
    why: "Sales prepared both replies and is waiting for you.",
    prompt: "Which reply should Sales send?",
    options: [
      { id: "offer", label: "Offer 10%", reply: "Hi Maria, we can take 10% off each recurring clean. Want me to set up your schedule?", record: "You approved 10%, inside your limit." },
      { id: "keep", label: "Keep my price", reply: "Thanks for asking, Maria. Our recurring cleans stay at our standard price. Want me to set up your schedule at that rate?", record: "You kept your standard price." },
    ],
    previewLabel: "Sales would send",
    reset: "Choose again",
    live: (label: string) => `You chose ${label}. Sales would send the reply shown.`,
  },
} as const;

/**
 * The platform, organized by what an owner is trying to do. Every capability named here is live in the
 * product's navigation (src/lib/app/navigation.ts). Pictures are examples with fictional records.
 */
export const PLATFORM = {
  id: HOME_SECTIONS.platform,
  eyebrow: "The workspace",
  headline: "Look around the workspace",
  lead: "The agents work from the same records your team does: your services and prices, clients and properties, cleaners, schedule, conversations and money. Change a price or a policy once, and every agent works from the new version.",
  groups: [
    {
      id: "book",
      title: "Bring in and book work",
      body: "Prices, booking pages and every conversation in one place.",
      items: [
        { id: "services", title: "Services and pricing", body: "Every quote is built from services you publish, with the price broken down line by line." },
        { id: "booking", title: "Booking pages", body: "A booking page for your website that prices from your services and offers only times you can staff." },
        { id: "inbox", title: "Inbox and calendar", body: "Customer and cleaner conversations in one inbox; visits, interviews and time off on one calendar." },
        { id: "studio", title: "Creative Studio", body: "Images and video for campaigns, from your real work, kept apart from anything generated." },
      ],
    },
    {
      id: "team",
      title: "Build and coordinate your team",
      body: "Applicants to ready cleaners, and who can work when.",
      items: [
        { id: "cleaners", title: "Cleaners and crews", body: "Availability, skills and readiness for each person and crew, kept current by the people who know." },
        { id: "onboarding", title: "Guided onboarding", body: "Each new cleaner gets a link: agreement, supplies, how jobs work and pay methods, tracked to ready." },
        { id: "links", title: "Cleaner text links", body: "Cleaners accept, decline, report a delay or check in from a text link. No app to install." },
      ],
    },
    {
      id: "deliver",
      title: "Deliver the service and close the loop",
      body: "Checklists, photos and reported status, reviewed against your standard.",
      items: [
        { id: "checklists", title: "Checklists and photos", body: "Cleaners complete the checklist and submit required photos from their visit link." },
        { id: "status", title: "Live visit status", body: "Scheduled, in progress, submitted and completed, each from its own record." },
        { id: "finance", title: "Invoices and payments", body: "Invoices, payments, deposits and team pay records, with every figure traceable." },
      ],
    },
    {
      id: "records",
      title: "Keep records, communications and decisions together",
      body: "Ask your business a question; see who decided what.",
      items: [
        { id: "chat", title: "Company Chat", body: "Ask about your business and get answers from your own records." },
        { id: "approvals", title: "Approvals", body: "Anything beyond the limits you set waits for you, with the reason attached." },
        { id: "agreements", title: "Agreements", body: "Service agreements drafted with AI, signed online and filed with the client." },
        { id: "developers", title: "Developer access", body: "An invite-only API for inquiries, applications and statuses, with signed webhooks and public reference docs." },
      ],
    },
  ],
  location: "Visit status comes from what cleaners report on their link. A location is recorded only once at check-in and check-out, when the phone provides it. There is no continuous tracking, and location is never treated as proof of work.",
} as const;

/** Featured integrations: ids from src/lib/app/integrations.ts; facts beyond `can`, `agents` and `note` are written here. */
export const INTEGRATIONS = {
  id: HOME_SECTIONS.connections,
  eyebrow: "Integrations",
  headline: "What connects, and what stays in your tools",
  lead: "Connect the accounts your business already runs on. Each agent uses only the tools it needs, for the jobs you allow. You don’t have to leave your current software on day one.",
  readLabel: "What Selestial can do",
  agentsLabel: "Used by",
  staysLabel: "Stays in",
  limitsLabel: "Limits",
  featured: [
    { id: "gmail", stays: "Gmail. Agents reply in the same thread from your address.", limit: "Outlook is not connected yet." },
    { id: "google-calendar", stays: "Google Calendar. A visit moved there is flagged for you, never changed on its own.", limit: "Events and busy times are read only from calendars you choose, and events marked private show only as Busy." },
    { id: "google-drive", stays: "Google Drive. Agents read only the files and folders you pick.", limit: null },
    { id: "google-business-profile", stays: "Google. Nothing is posted until you approve the reply.", limit: "Reply drafts and review invites; no review gating." },
    { id: "google-ads", stays: "Google Ads. Campaigns are launched and paid for in your account.", limit: "Lead forms and conversions only. Selestial changes only campaigns it created for you, inside your ad-spend authorization." },
    { id: "google-local-services-ads", stays: "Google Local Services. Leads are read about every 15 minutes.", limit: "A lead isn’t permission to text; Sales writes once consent is on file." },
    { id: "highlevel", stays: "HighLevel stays your inbox. Agents step back when your team replies there.", limit: "Messages sent through it are paid for in HighLevel." },
    { id: "quo", stays: "Quo. Your conversations stay there too.", limit: "Texts are paid for in Quo, under Quo’s registration." },
    { id: "square", stays: "Your Square account. Money goes straight to you.", limit: "No card readers, Tap to Pay or saved cards yet." },
    { id: "stripe", stays: "Your Stripe account. Selestial takes no fee.", limit: "Saved cards come later." },
    { id: "quickbooks-online", stays: "QuickBooks. Nothing is written to your books yet.", limit: "Connection only; syncing invoices and payments is being built." },
    { id: "google-sheets", stays: "Your spreadsheet. Selestial reads only the one you choose and never writes to it.", limit: "One-time, reviewed imports; no live sync." },
  ],
  allLink: "See every integration",
  note: "Names and logos belong to their owners.",
} as const;

/** How a company gets ready: the five setup stages in convex/lib/setup/path.ts, in plain words. */
export const SETUP = {
  id: HOME_SECTIONS.setup,
  headline: "Start with one job you’d like to hand off.",
  lead: "Start with one task. Selestial asks only what that task needs. On Operate, Expand and Enterprise, our team connects your tools for you.",
  /** Who connects the tools: the Owner's answer (Dec 19, 2026). Our team does it on these plans; the standalone Recruiter offer is self-serve. */
  assisted: ["Operate", "Expand", "Enterprise"],
  /** The three things an owner does first: the five stages in convex/lib/setup/path.ts, folded to the ones they act on. */
  first: [
    { stage: "outcome", title: "Choose a task", body: "Following up on quotes, covering call-outs, hiring or bringing customers back." },
    { stage: "essentials", title: "Add your prices or crew availability", body: "Whatever that task reads: your services and rates, or who can work when." },
    { stage: "result", title: "Review the first result", body: "The first reply, offer or listing waits for you before it goes out." },
  ],
  detailsLabel: "See every setup step and what’s scoped separately",
  steps: [
    { stage: "outcome", title: "Choose a first outcome", body: "More bookings, covered jobs, new cleaners, returning customers, pricing or a booking form." },
    { stage: "essentials", title: "Confirm the essentials", body: "Your services, service area, hours and the few facts every agent reads." },
    { stage: "context", title: "Connect tools or bring in records", body: "Connect your inbox or texting, or import clients and properties from your current software’s export or a spreadsheet." },
    { stage: "build", title: "Review what’s proposed", body: "Service drafts, a booking form, a hiring role or answers to common questions: each waits for your approval." },
    { stage: "result", title: "Start agent work and see results", body: "Agents begin with what you allowed. Your first tasks and results appear on Home, and you’re told when they’re ready." },
  ],
  preview: {
    title: "Your business setup",
    rows: [
      { label: "Standard clean", value: "$120 base · +$20 per bedroom", state: "Draft" },
      { label: "Booking form", value: "Prices from your services", state: "Preview" },
      { label: "Change notice", value: "24 hours", state: "Confirmed" },
      { label: "Discount band", value: "Up to 10% without asking", state: "Confirmed" },
    ],
  },
  scoped: {
    title: "Migration and custom work are scoped separately",
    body: "Standard setup covers the steps above. Moving years of history, unusual data, or custom development is quoted on its own after a call, so you know what is and isn’t included before you start. Imports bring records in quietly: imported clients get no messages until consent is on file.",
  },
} as const;

/**
 * The weekly summary, closing the example: built from the same fictional events shown above (the Oak Street call-out,
 * the Friday quote, Maria's discount), so nothing here is a figure or a result. The summary itself is the Monday notice
 * in convex/lib/notify/catalog.ts ("digest").
 */
export const WEEKLY = {
  id: HOME_SECTIONS.results,
  headline: "What got booked? What still needs you?",
  lead: "Every Monday morning you get a summary of last week’s work and what’s waiting on you. This one follows the examples above.",
  title: "Your weekly summary",
  label: EXAMPLE_RECORDS,
  groups: [
    {
      id: "needs",
      title: "Needs you",
      tone: "needs",
      rows: [{ agent: "sales", kind: "Discount request", text: "Maria asked for 20% off a recurring clean", chip: "Your call", href: `#${HOME_SECTIONS.control}` }],
    },
    {
      id: "done",
      title: "Done",
      tone: "done",
      rows: [
        { agent: "sales", kind: "Quote sent", text: "Erin L. · $185 standard clean, 3 bed, 2 bath", chip: "Sent" },
        { agent: "sales", kind: "Visit booked", text: "Erin L. · Friday, 9 AM", chip: "Booked" },
        { agent: "dispatch", kind: "Visit covered", text: "Oak Street · Thursday, 9 AM · Priya", chip: "Covered" },
        { agent: "dispatch", kind: "Job completed", text: "Oak Street · Priya sent her checklist and photos", chip: "Completed" },
      ],
    },
    {
      id: "waiting",
      title: "Waiting on someone else",
      tone: "waiting",
      rows: [{ agent: "sales", kind: "Quote follow-up", text: "Monday’s quote has no reply yet. Sales follows up tomorrow.", chip: "Waiting" }],
    },
  ],
  note: "Covered and completed visits aren’t payments. Invoices and payments are tracked separately, in Revenue.",
  platform: "Look around the workspace behind it",
} as const;

/** Public pricing: the plan on sale (PLANS_ON_SALE in convex/lib/billing/catalog.ts). Prices come from catalog.ts. */
const includedNames = INCLUDED_AGENTS.map(agentDisplayName);
const bonusNames = BONUS_AGENTS.map(agentDisplayName);

export const PRICING = {
  id: HOME_SECTIONS.pricing,
  eyebrow: "Pricing",
  headline: "What do you want off your plate?",
  lead: "Every plan is your AI team and the office software they run on.",
  faqEyebrow: "Questions",
  faqHeadline: "What owners ask about plans.",
  plans: [
    {
      id: PLAN_FACTS.id,
      name: PLAN_FACTS.name,
      price: PLAN_FACTS.price,
      period: "/month",
      /**
       * The approved early-user offer (convex/lib/billing/earlyOffer.ts). The page is built ahead of time and
       * does not read the places left, so it says "while places last" and shows no counter; the app shows the
       * live count and never shows the early price unless it will be honored.
       */
      offer: {
        price: PLAN_FACTS.early.price,
        period: "/month",
        terms: `for your first ${PLAN_FACTS.early.months} months, then ${PLAN_FACTS.price}`,
        note: `For the first ${PLAN_FACTS.early.places} companies. While places last.`,
      },
      tagline: "Early-user plan",
      // No bonus while the plan on sale includes every bonus agent (Quality joined Operate on December 19, 2026).
      bonus: BONUS_AGENTS.length
        ? {
            id: BONUS_AGENTS[0],
            name: bonusNames[0],
            title: "Early-user bonus",
            does: "Reviews each finished visit’s checklist and photos against your standard and asks the cleaner for anything missing. Yours to keep after the 12 months.",
          }
        : null,
      agents: INCLUDED_AGENTS.map((id) => ({ id, does: AGENT_SUMMARY[id].does })),
      platform: [
        "Booking pages for your website, priced from your own services",
        "Inbox, Calendar, Clients, Cleaners, Services and Revenue",
        "Company Chat, Approvals, and Agreements with AI-guided drafting",
        "Creative Studio for campaign images and video",
        "A monthly allowance of Selestial Credits for AI work",
      ],
      summary: `Keep ${listNames(includedNames.map((name) => name.toLowerCase()))} moving from one workspace.`,
      later: ["Customer portal and your own domain for booking pages."],
    },
  ],
  allowanceNote: "The plan includes a monthly allowance of Selestial Credits. Your Usage page shows your allowance, what each piece of AI work costs, and what used it.",
  usageNote: "Text messages, calls and other outside services are measured separately from the subscription and credits, and priced openly in the app.",
  services: "Bespoke implementation, migration and custom development are scoped separately.",
  cancel: "Billed monthly. Cancel any time; the plan runs to the end of the period you paid for.",
  faqs: [
    {
      q: "Which agents are included?",
      a: `Operate includes ${listNames(includedNames)}, all released today. ${bonusNames.length ? `Early users on the ${PLAN_FACTS.early.price} price also get ${listNames(bonusNames)} at no extra cost, and keep it after the ${PLAN_FACTS.early.months} months. ` : ""}Onboarding new cleaners to readiness is part of Recruiter, and staffing their visits is part of Dispatch. Marketing prepares campaigns and posts for your approval, and ads spend only inside an ad-spend authorization you give.`,
    },
    { q: "Can I change plans later?", a: "Yes. Moving up takes effect straight away: you see what is due today, worked out by our billing provider for the rest of your month, before you pay. Moving down takes effect at your next renewal, and you see exactly what changes first." },
    { q: "What if my team is bigger than a plan allows?", a: "Each plan supports a number of office users and active cleaners. If you choose a plan while over its allowance, you pick who stays active. Nobody is deleted: their records, history and documents stay, and you can make them active again on a larger plan." },
    { q: "When will Expand open?", a: "Expand opens to companies from its waitlist first. Joining the waitlist costs nothing and commits you to nothing; we’ll let you know when it is available for a business your size." },
    { q: "What uses credits?", a: "Selestial Credits pay for defined AI work, such as one Company Chat answer, one hiring email read by AI, or one generated image. Each is charged once when it is completed. Viewing records, opening or answering a cleaner’s link, accepting a job, status changes and scheduled reminders use no credits." },
    { q: "What happens when credits run out?", a: "New AI work pauses and the Owner is told. Schedules, records, cleaner links, active jobs and everything that does not use AI keep working. Nothing is bought automatically; you can buy a top-up or wait for the monthly reset." },
    { q: "Do top-ups unlock agents?", a: "No. A top-up adds credits only. Agents and features come with the plan, and only once they are released." },
    { q: "How do monthly credits reset?", a: "Included credits reset at the start of each billing period and do not roll over. Purchased credits are used after the included ones, do not reset, and can be used while you have an active plan." },
    { q: "How is texting and calling charged?", a: "Text messages, calls and other outside services are measured separately from credits and priced openly. When AI writes a message that is then sent, the AI work and the message are shown as separate items. Texts sent through your own Quo or HighLevel account are paid for there." },
    { q: "How do starting and cancelling work?", a: "Choosing the plan shows the exact charge before you pay and takes effect once payment is confirmed. Cancelling stops the renewal, and the plan stays active until the end of the period you paid for. Payments aren’t refunded, except for our mistakes or where the law requires it." },
  ],
} as const;

/** Questions owners ask before a call, answered without promises the product can't keep. */
export const FAQ = {
  id: HOME_SECTIONS.faq,
  eyebrow: "Questions",
  headline: "Questions owners ask",
  items: [
    { q: "What if nobody accepts the job?", a: "Dispatch offers the visit to available cleaners in the order you set. If nobody accepts in time, the visit comes back to you, still on the schedule, and you can see who was asked and what each one answered. Cleaners still decide, so coverage isn’t guaranteed." },
    { q: "Can I review replies first?", a: "Yes. Sales replies and quotes start on Ask me first, and so does almost everything else a customer, cleaner or applicant would see. Client Care starts out allowed to answer clients from their own records, confirm a request or complaint arrived, and send a payment link; you can change that. You can let routine replies and follow-ups go out on their own, one action at a time, and every message is recorded." },
    { q: "What if every home has a different price?", a: "Sales quotes from the services and rates you publish, such as a base price plus bedrooms and bathrooms. It doesn’t invent prices. When a home needs a custom or commercial price, it asks you first." },
    { q: "Can I keep my current tools?", a: "Yes. HighLevel can stay your inbox, with agents replying inside it. Gmail, Google Calendar, Quo, Square and Stripe connect directly, and you can import clients from a spreadsheet or your current software’s export without changing anything there." },
    { q: "Where do I start if I still clean houses myself?", a: "Start with quotes. Add your services and prices, connect your inbox, and review the replies Sales prepares between jobs. Loosen the settings once you trust them." },
    { q: "How do I know what happened?", a: "Activity records every action with the agent, the time and the reason. Approvals lists what’s waiting for you, and a weekly summary arrives on Monday morning." },
  ],
} as const;

export const FINAL_CTA = {
  id: HOME_SECTIONS.final,
  headline: "What’s the first thing you’d hand off?",
  paragraphs: ["Start with a quote you’re still chasing or a job you’re trying to cover."],
  cta: PRIMARY_CTA.short,
  note: PRIMARY_CTA.note,
} as const;

export const BOOK_CALL_PAGE = {
  title: "Book a call",
  eyebrow: "Book a call",
  headline: "Talk with us about the right setup for your cleaning business.",
  lead: "Pick a time for a short call. We’ll walk through how your company operates, which agents fit, what setup involves, and whether anything needs migrating.",
  loading: "Loading available times…",
  fallback: "The calendar didn’t load.",
  fallbackLink: "Open the booking page instead",
  back: "Back to Selestial",
} as const;

/**
 * The operations assessment. Each option is [stored answer, the words shown]; the stored answers are the
 * lists in convex/lib/assessment.ts, and a test keeps the two in step.
 */
export const EARLY_ACCESS = {
  title: "Request an operations assessment",
  questions: [
    { name: "role", label: "What best describes you?", options: [["owner", "Owner / co-owner"], ["operations_manager", "Operations manager"], ["other", "Other"]] },
    {
      name: "businessType",
      label: "What type of cleaning business do you operate?",
      options: [["residential", "Residential"], ["commercial", "Commercial"], ["short_term_rental", "Short-term rental / turnover"], ["combination", "A combination"]],
    },
    { name: "cleaners", label: "How many cleaners actively work with your company?", options: [["just_me", "Just me"], ["1_4", "1–4"], ["5_14", "5–14"], ["15_29", "15–29"], ["30_plus", "30+"]] },
    {
      name: "monthlyCleans",
      label: "Approximately how many cleans do you complete each month?",
      options: [["under_20", "Fewer than 20"], ["20_49", "20–49"], ["50_149", "50–149"], ["150_299", "150–299"], ["300_plus", "300+"]],
    },
    {
      name: "bookingTool",
      label: "What do you currently use to manage bookings?",
      options: [["scheduling_software", "Scheduling or booking software"], ["gohighlevel", "GoHighLevel"], ["another_platform", "Another platform"], ["manual", "Spreadsheets / calendar / mostly manual"]],
    },
    {
      name: "help",
      label: "Which responsibility needs the most help?",
      options: [
        ["sales", "Responding to inquiries and following up on quotes"],
        ["recruiting", "Recruiting and onboarding cleaners"],
        ["dispatch", "Assigning jobs and finding replacement coverage"],
        ["retention", "Keeping customers and increasing recurring bookings"],
      ],
    },
    {
      name: "openTo",
      label: "If there’s a fit, what are you open to?",
      options: [["test_one_workflow", "Testing one workflow alongside my current system"], ["broader_move", "Planning a broader move to Selestial"], ["explore_later", "Exploring options for later"]],
    },
  ],
  contactTitle: "Contact details",
  fields: {
    name: "Full name",
    company: "Company name",
    email: "Email",
    phone: "Phone",
    website: "Website or business page",
  },
  /** The questions shown as a dropdown. The others are a short row of choices. */
  dropdowns: ["businessType", "cleaners", "monthlyCleans", "bookingTool"],
  choose: "Select one",
  /** Its own box, unticked. Permission to text is always the person's choice, so it is never needed to submit. */
  smsConsent: "It’s OK to text me at this number about my assessment.",
  submit: "Request My Operations Assessment",
  sending: "Sending",
  consent: "Submitting requests contact about your assessment.",
  done: { title: "Request received.", body: "We’ll be in touch about your operations assessment." },
  errors: {
    invalid: "Answer all seven questions and check your name, company name, email, phone and website or business page, then try again.",
    closed: "Assessment requests are not open yet. Please check back soon.",
    failed: "That did not go through. Please try again in a moment.",
    limited: "Too many requests came from this connection. Please try again in an hour.",
  },
} as const;

/** The footer. The example disclosure is about pictures only; availability is stated where each agent is. */
export const FOOTER = {
  name: "Selestial",
  tagline: TAGLINE,
  note: "Product pictures on this site are examples with fictional names, figures and records.",
  availability: `${PLAN_FACTS.name} includes ${listNames(includedNames)}.${bonusNames.length ? ` ${listNames(bonusNames)} ${bonusNames.length === 1 ? "is" : "are"} included for early users.` : ""}`,
} as const;

/** The agents as the "How the agents actually work" ads show them (src/components/app/billing/agent-card.tsx). */
/** The eight agents' own lines (components/art/marketing.tsx): what each does, in three or four words. */
export const SIGNATURES = {
  label: "The eight agents",
  does: {
    marketing: "Gets you seen",
    prospector: "Finds the offices",
    sales: "Gets the yes",
    retention: "Brings them back",
    dispatch: "Gets someone there",
    quality: "Checks the work",
    "customer-care": "Keeps them happy",
    recruiter: "Finds your people",
  },
  moments: ["It starts with", "Then", "And so", "Until"],
} as const;

/**
 * One client text with three requests. `marketing.test.tsx` reads it with the product's own reader, so the page never
 * shows a message split in a way Care does not split it. Care replies to the client; the others do their part of it.
 */
/**
 * Who Selestial serves: the three kinds of cleaning company it fully supports (convex/lib/services/spec.ts FULLY_SUPPORTED),
 * the ones it has starting services for, the sizes, and who it isn't for. Each line is something that agent
 * does today (src/lib/marketing/agent-pages.ts), and the last list is as true as the first: change it when it stops being so.
 */
export const WHO = {
  id: HOME_SECTIONS.who,
  headline: "Who Selestial is for",
  lead: "Cleaning companies, from one person to several crews. Which one are you?",
  places: [
    {
      id: "homes",
      label: "Residential",
      who: "House cleaners and maid services",
      line: "The same homes every week, and quotes all day.",
      jobs: [
        { agent: "sales", does: "Quotes a 3-bed from your own prices." },
        { agent: "dispatch", does: "Finds cover when someone calls out." },
        { agent: "retention", does: "Keeps regular customers on their plan." },
      ],
    },
    {
      id: "offices",
      label: "Commercial",
      who: "Office and janitorial companies",
      line: "Fewer customers, bigger jobs, after hours.",
      jobs: [
        { agent: "prospector", does: "Finds offices that match the targets you set." },
        { agent: "sales", does: "Books the walkthrough. The price is yours." },
        { agent: "quality", does: "Checks each visit against that site’s standard." },
      ],
    },
    {
      id: "rentals",
      label: "Short-term rental",
      who: "Rental turnover companies",
      line: "Out by eleven, ready by three.",
      jobs: [
        { agent: "dispatch", does: "Plans around the time it has to be done by." },
        { agent: "quality", does: "Asks the crew for any photo that’s missing." },
        { agent: "customer-care", does: "Takes the new door code when the host texts it." },
      ],
    },
  ],
  also: {
    title: "You might also do",
    items: ["Property management", "Post-construction", "Windows", "Carpets", "Floor care", "Event cleanup"],
    note: "Each one starts from a ready-made service. You set the prices and the checklist.",
  },
  sizes: {
    title: "Any size",
    items: [
      { label: "Solo owners", does: "Replies get written while you’re cleaning." },
      { label: "Small teams", does: "Dispatch texts for cover, so you don’t call around." },
      { label: "Multi-crew companies", does: "Every visit is held to the same standard." },
    ],
  },
  notFor: {
    title: "Not for you if",
    items: [
      "You run another trade, like lawn care or plumbing.",
      "You need bookings to arrive from Airbnb or Vrbo on their own. We don’t connect to those today.",
      "You want AI with nobody in charge. Here, you set the rules.",
    ],
  },
} as const;

export const ONE_TEXT = {
  id: "one-text",
  headline: "One text. Three\u00a0jobs. No\u00a0juggling.",
  lead: "Clients put everything in one message. Care reads it, and each part goes to the agent that does it.",
  from: "Text from a client",
  parts: [
    { agent: "dispatch", asks: "reschedule", before: "Hi! Can we ", words: "move Friday to Monday", after: "?", does: "Finds the Monday times your crew can actually cover." },
    { agent: "customer-care", asks: "access", before: "Also, ", words: "the gate code is now 4821", after: ".", does: "Updates the way in on the property, and keeps the client posted." },
    { agent: "sales", asks: "new_service", before: "And could you ", words: "quote my office too", after: "?", does: "Opens it as a new lead and works up the price." },
  ],
  note: "Care comes with Operate. You choose which changes it makes on its own and which it asks you about first. The message is an example.",
} as const;

export const AGENT_CARDS = {
  id: "how-agents-work",
  eyebrow: "Product breakdown",
  headline: { strong: "How the agents", accent: "actually work." },
  lead: "Each agent has one job, works from your records and acts only at the level you set for it.",
  agents: ["sales", "dispatch", "recruiter", "retention", "customer-care", "marketing"] as const,
  levels: "You choose: Ask me first, or Act and notify me.",
} as const;
