/**
 * Every word on the public site. Screens read from here so copy changes in one place.
 *
 * Nothing here states a customer result. Every product picture is labelled as an example with fictional
 * records. What an agent or plan includes is decided in catalog.ts from the product's own definitions;
 * this file only describes it. docs/website/00-refresh-audit.md lists the claims held back.
 */
import { ACTIONS, PERSON_ONLY } from "../../../convex/lib/permissionCatalog";
import { ALL_AGENTS, BONUS_AGENTS, INCLUDED_AGENTS, PLAN_FACTS, agentDisplayName, listNames, type AgentId as CatalogAgentId } from "./catalog";

export const TAGLINE = "AI agents for cleaning company owners.";

export const SITE_DESCRIPTION =
  "Selestial gives cleaning company owners AI agents for marketing, sales, retention, dispatch, quality, customer care and recruiting. They carry the daily work forward from your own records, within the permissions you set, and bring you the decisions that matter.";

/** Where "Book a call" lives. Every primary call to action goes here. */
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

/** Any agent. Kept under both names other pages import. */
export type AgentId = CatalogAgentId;
export type PlanAgentId = CatalogAgentId;

/** The primary call to action, everywhere it appears. The note says where it leads before the click. */
export const PRIMARY_CTA = { label: "Find the right setup", note: "Book a call with our team.", short: "Book a call" } as const;

export const NAV = {
  cta: PRIMARY_CTA.short,
  openMenu: "Open menu",
  skipToContent: "Skip to content",
} as const;

export const EXAMPLE_LABEL = "Example";
export const EXAMPLE_RECORDS = "Example with fictional records";

/** The homepage's sections in order. Ids are stable: older links (/#philosophy, /#problem) land on the nearest one. */
export const HOME_SECTIONS = {
  demo: "see-it-work",
  agents: "agents",
  coordination: "how-it-works",
  control: "control",
  platform: "platform",
  connections: "connections",
  setup: "setup",
  pricing: "pricing",
  faq: "faq",
  final: "early-access",
} as const;

const numberWord = (count: number) => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][count] ?? String(count);
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const HERO = {
  eyebrow: "For cleaning company owners",
  headline: "Run your cleaning business without carrying every role yourself.",
  /**
   * The headline as the ads set it: the problem in grey, then the promise, its last part in the violet gradient.
   * `strong` and `accent` together are `headline`, word for word.
   */
  headlineParts: { muted: "Leads. Call-outs. Hiring.", strong: "Run your cleaning business", accent: "without carrying every role yourself." },
  supporting:
    "AI agents handle the follow-ups, coordination, and daily work across your business—using your records, following your standards, and bringing you the decisions that matter.",
  primaryCta: PRIMARY_CTA.label,
  primaryNote: PRIMARY_CTA.note,
  secondaryCta: "Watch the agents work",
  trust: `${capitalized(numberWord(ALL_AGENTS.length))} agents across Growth, Operations and Team. Each acts only within the permissions you set.`,
  /** The small label above the headline: the early-user bonus agent, from the billing catalog. */
  badge: {
    label: "Early-user bonus",
    text: `${agentDisplayName(BONUS_AGENTS[0])} reviews each finished visit’s checklist and photos`,
    short: `${agentDisplayName(BONUS_AGENTS[0])} reviews visit evidence`,
    href: `/agents/${BONUS_AGENTS[0]}`,
  },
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
  /** Live integrations with their own logo (checked by content.test.ts). Names and logos belong to their owners. */
  worksWith: { label: "Works with", ids: ["gmail", "google-calendar", "square", "stripe", "google-sheets", "highlevel"] },
} as const;

/**
 * The strip above the header. One message, written from the billing catalog, with no counter or deadline.
 * The id changes with the offer, so a visitor who closed an older message sees a new one.
 */
export const ANNOUNCEMENT = {
  id: `early-offer-${PLAN_FACTS.early.price}-${PLAN_FACTS.early.months}`,
  label: "Early access",
  // Who, how much, for how long and the price after, on every public page (tests/e2e/smoke.mjs).
  text: `First ${PLAN_FACTS.early.places} companies: ${PLAN_FACTS.early.price}/month for your first ${PLAN_FACTS.early.months} months, then ${PLAN_FACTS.price}.`,
  short: `${PLAN_FACTS.early.price}/month, first ${PLAN_FACTS.early.months} months.`,
  link: { href: "/#pricing", label: "See pricing" },
  dismiss: "Dismiss announcement",
} as const;

/** The hero picture: three records an owner might open to. Every name, time and price is made up. */
export const HOME_SCREEN = {
  title: "Today",
  company: "Alpha Cleaning",
  records: [
    {
      state: "handled",
      label: "Handled",
      agent: "dispatch",
      title: "Thursday 9:00 at Oak Street is covered",
      detail: "Jo cancelled at 6:12 PM. Priya accepted the visit from her text link at 6:31 PM.",
      meta: "Customer’s time unchanged",
    },
    {
      state: "working",
      label: "Working",
      agent: "sales",
      title: "Quote for a 3-bed, 2-bath home",
      detail: "Sent at $185 from your Standard clean pricing. Follow-up set for tomorrow at 10:00 if there’s no reply.",
      meta: "Waiting on the customer",
    },
    {
      state: "decision",
      label: "Needs you",
      agent: "sales",
      title: "Maria asked for 20% off a recurring plan",
      detail: "Your discount band stops at 10%, so Sales prepared the options and is waiting for you.",
      meta: "Why you: outside your discount band",
      options: ["Offer 10%", "Keep standard price"],
    },
  ],
  /** What the decision record shows once the owner picks the first option in the hero's short animation. */
  approved: {
    label: "Approved",
    detail: "You chose 10%. Sales sent Maria the recurring offer and recorded who decided.",
    meta: "Decided by you",
    replay: "Replay",
    live: "Owner approved: offer 10%.",
  },
} as const;

/** The scripted scenarios live in scenarios.ts; this is the section around them. */
export const DEMO = {
  id: HOME_SECTIONS.demo,
  eyebrow: "See it work",
  headline: "Pick a situation. Watch it get handled.",
  lead: "Each example plays the steps an agent takes in the product: what came in, what it checked, what it did, where you came in, and the record it left. Fictional records; nothing is sent.",
  controls: { play: "Play", pause: "Pause", replay: "Replay", previous: "Previous step", next: "Next step" },
  panels: { incoming: "What came in", context: "What it used", steps: "What happened", output: "The result" },
  outcome: "Outcome",
  stepOf: (step: number, total: number) => `Step ${step} of ${total}`,
  waiting: "Appears when this step is reached",
  scenarioLabel: "Situations",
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
    staysWithYou: "Every hiring decision, every offer, and each new cleaner’s readiness.",
    setup: "A hiring role and its requirements.",
    connections: ["gmail", "google-calendar"],
  },
};

export const DEPARTMENTS_SECTION = {
  id: HOME_SECTIONS.agents,
  eyebrow: "The agents",
  headline: "Agents organized the way your business already is.",
  lead: "Each agent owns one responsibility, works from the same records, and hands work to the agent that owns the next step.",
  doesLabel: "Handles",
  staysLabel: "Stays with you",
  setupLabel: "Needs",
  worksWith: "Works with",
  pageLink: (name: string) => `How ${name} works`,
  legend: [
    { kind: "included", text: `Included in the ${PLAN_FACTS.name} plan.` },
    { kind: "early_bonus", text: `Included at no extra cost for companies on the early-user price.` },
  ],
  /** One short flow per department, played with the same handoff trail as the rest of the page. */
  flows: {
    growth: {
      title: "From open capacity to a returning customer",
      steps: [
        { agent: "marketing", label: "Campaign prepared for next week’s open days", detail: "You approve it and launch it in your ad account." },
        { agent: "sales", label: "Lead quoted and booked", detail: "Quote from your pricing; booked around real capacity." },
        { agent: "retention", label: "Follow-up after the first clean", detail: "Feedback asked; recurring plan offered at your standard price." },
      ],
    },
    operations: {
      title: "From a booked visit to a reviewed one",
      steps: [
        { agent: "dispatch", label: "Visit offered and accepted", detail: "Priya accepted from her text link." },
        { agent: "customer-care", label: "Client’s question answered", detail: "“Who’s coming Thursday?” answered from the visit record." },
        { agent: "quality", label: "Finished visit reviewed", detail: "Checklist and required photos compared with the standard." },
      ],
    },
    team: {
      title: "From an application to a cleaner you approved",
      steps: [
        { agent: "recruiter", label: "Application screened", detail: "Checked against the requirements you published." },
        { agent: "recruiter", label: "Interview booked from your open times", detail: "Reminders sent; you decide after the interview." },
        { agent: "dispatch", label: "Ready cleaner handed to Dispatch", detail: "Only after you approve readiness." },
      ],
    },
  } satisfies Record<"growth" | "operations" | "team", { title: string; steps: { agent: AgentId; label: string; detail: string }[] }>,
} as const;

/** A request that crosses several agents, shown one handoff at a time. Fictional records. */
export const COORDINATION = {
  id: HOME_SECTIONS.coordination,
  eyebrow: "How the agents coordinate",
  headline: "One request, several owners, one thread of work.",
  lead: "When a customer reports a problem, no single agent should guess at the whole answer. Each step goes to the agent responsible for it, and the customer hears from one place.",
  event: { label: "What came in", title: "“The shower wasn’t cleaned yesterday.”", from: "Dana R. · text message" },
  steps: [
    { agent: "customer-care", action: "Acknowledges Dana and opens the case", detail: "No findings, refunds or promises in the reply." },
    { agent: "quality", action: "Investigates from the visit’s evidence", detail: "The checklist shows the shower checked; one required photo is missing." },
    { agent: "quality", action: "Scopes a correction", detail: "Shower only, with what the re-clean must show." },
    { agent: "retention", action: "Arranges it with Dana", detail: "A re-clean inside your limit; above it would come to you." },
    { agent: "dispatch", action: "Staffs the correction visit", detail: "Offered to the original cleaner first, in your order." },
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
  headline: "Permission is given one action at a time.",
  lead: "Every action an agent can take has its own setting. New companies start with anything a customer, cleaner or applicant would see set to Ask me first, and you loosen it only where you’re comfortable.",
  examples: [
    { key: "sales.follow_up", agent: "sales", situation: "A quote has gone unanswered for two days", result: "proceeds", resultLabel: "Proceeds", why: "Allowed to act automatically once you choose that." },
    { key: "sales.discount_out_of_band", agent: "sales", situation: "A customer wants 20% off; your band stops at 10%", result: "waits", resultLabel: "Waits for you", why: "Discounts outside your band can never go above Ask me first." },
    { key: "recruiter.advance_candidate", agent: "recruiter", situation: "An applicant did well in the interview", result: "owner", resultLabel: "Stays with you", why: "Moving a candidate forward, offers and readiness are always your decision." },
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
  decision: {
    title: "Needs your decision",
    request: "A customer asked for a refund above your limit.",
    meta: "Retention · brought to you because it is above the limit you set",
    hold: "Hold to approve",
    holding: "Keep holding",
    hint: "Hold the button for a moment. This is an example and changes nothing.",
    approvedTitle: "Approved",
    approvedBody: "Retention carries it out and records who decided.",
    reset: "Reset",
    waiting: "Waiting",
    approved: "Approved",
  },
} as const;

/**
 * The platform, organized by what an owner is trying to do. Every capability named here is live in the
 * product's navigation (src/lib/app/navigation.ts). Pictures are examples with fictional records.
 */
export const PLATFORM = {
  id: HOME_SECTIONS.platform,
  eyebrow: "The workspace",
  headline: "One workspace behind every agent.",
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
  headline: "Works alongside the tools you already use.",
  lead: "Connect the accounts your business already runs on. Each agent uses only the tools it needs, for the jobs you allow. You don’t have to leave your current software on day one.",
  readLabel: "What Selestial can do",
  agentsLabel: "Used by",
  staysLabel: "Stays in",
  limitsLabel: "Limits",
  featured: [
    { id: "gmail", stays: "Gmail. Agents reply in the same thread from your address.", limit: "Outlook is not connected yet." },
    { id: "google-calendar", stays: "Google Calendar. A visit moved there is flagged for you, never changed on its own.", limit: "Busy times are read only from calendars you choose." },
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
  eyebrow: "Getting started",
  headline: "How does Selestial get ready for my business?",
  lead: "Setup asks only what your first outcome needs, and skips anything your records already answer.",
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

/** Public pricing: the plan on sale (PLANS_ON_SALE in convex/lib/billing/catalog.ts). Prices come from catalog.ts. */
const includedNames = INCLUDED_AGENTS.map(agentDisplayName);
const bonusNames = BONUS_AGENTS.map(agentDisplayName);

export const PRICING = {
  id: HOME_SECTIONS.pricing,
  eyebrow: "Pricing",
  headline: "Choose how much of your business you want to delegate.",
  lead: "Every plan is an AI team with the platform around it. The plans differ in how many agents work for you, how many credits they get, and how large a team they support.",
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
      bonus: {
        id: BONUS_AGENTS[0],
        name: bonusNames[0],
        title: "Early-user bonus",
        does: "Reviews each finished visit’s checklist and photos against your standard and asks the cleaner for anything missing. Yours to keep after the 12 months.",
      },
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
      a: `Operate includes ${listNames(includedNames)}, all released today. Early users on the ${PLAN_FACTS.early.price} price also get ${listNames(bonusNames)} at no extra cost, and keep it after the ${PLAN_FACTS.early.months} months. Onboarding new cleaners to readiness is part of Recruiter, and staffing their visits is part of Dispatch. Marketing prepares campaigns and posts for your approval, and ads spend only inside an ad-spend authorization you give.`,
    },
    { q: "Can I change plans later?", a: "Yes. Moving up takes effect straight away: you see what is due today, worked out by our billing provider for the rest of your month, before you pay. Moving down takes effect at your next renewal, and you see exactly what changes first." },
    { q: "What if my team is bigger than a plan allows?", a: "Each plan supports a number of office users and active cleaners. If you choose a plan while over its allowance, you pick who stays active. Nobody is deleted: their records, history and documents stay, and you can make them active again on a larger plan." },
    { q: "When will Expand open?", a: "Expand opens to companies from its waitlist first. Joining the waitlist costs nothing and commits you to nothing; we’ll let you know when it is available for a business your size." },
    { q: "What uses credits?", a: "Selestial Credits pay for defined AI work, such as one Company Chat answer, one hiring email read by AI, or one generated image. Each is charged once when it is completed. Viewing records, opening or answering a cleaner’s link, accepting a job, status changes and scheduled reminders use no credits." },
    { q: "What happens when credits run out?", a: "New AI work pauses and the Owner is told. Schedules, records, cleaner links, active jobs and everything that does not use AI keep working. Nothing is bought automatically; you can buy a top-up or wait for the monthly reset." },
    { q: "Do top-ups unlock agents?", a: "No. A top-up adds credits only. Agents and features come with the plan, and only once they are released." },
    { q: "How do monthly credits reset?", a: "Included credits reset at the start of each billing period and do not roll over. Purchased credits are used after the included ones, do not reset, and can be used while you have an active plan." },
    { q: "How is texting and calling charged?", a: "Text messages, calls and other outside services are measured separately from credits and priced openly. When AI writes a message that is then sent, the AI work and the message are shown as separate items. Texts sent through your own Quo or HighLevel account are paid for there." },
    { q: "How do starting and cancelling work?", a: "Choosing the plan shows the exact charge before you pay and takes effect once payment is confirmed. Cancelling stops the renewal, and the plan stays active until the end of the period you paid for." },
  ],
} as const;

/** Questions owners ask before a call, answered without promises the product can't keep. */
export const FAQ = {
  id: HOME_SECTIONS.faq,
  eyebrow: "Questions",
  headline: "What owners ask before a call.",
  items: [
    { q: "Do I have to stop using my current software or HighLevel?", a: "No. Importing from your current software’s export changes nothing there. HighLevel can stay your inbox, with agents answering inside it. Many owners start with one workflow beside their current tools." },
    { q: "Will an agent message my customers without me knowing?", a: "Not unless you allow it. Anything a customer, cleaner or applicant would see starts on Ask me first. Every message an agent sends is recorded, and you can loosen or tighten each action separately." },
    { q: "What does the agent do when it isn’t sure?", a: "It asks for what’s missing, or brings the decision to you with what it checked. It doesn’t invent prices, availability or policies; it works from the services, schedule and playbook in your workspace." },
    { q: "How do I know what happened?", a: "Activity records every action with the agent, the time and the reason. Approvals shows what is waiting for you. Each agent’s screen shows what it is working on now." },
    { q: "Does Selestial guarantee bookings or coverage?", a: "No. Agents follow up reliably and find cover in the order you set, but customers and cleaners still decide. When a visit can’t be covered in time, it comes to you." },
    { q: "Where can I read how it works in detail?", a: "The Using Selestial guides, walkthroughs and changelog are public at the Resources menu, along with the developer reference." },
  ],
} as const;

export const FINAL_CTA = {
  id: HOME_SECTIONS.final,
  headline: "Find out what your cleaning business can hand off.",
  paragraphs: [
    "Tell us how your company runs today. We’ll show you which agents fit, what setup involves, what can stay in your current tools, and whether any migration needs scoping.",
  ],
  cta: PRIMARY_CTA.label,
  note: "A short video call. Pick a time that suits you.",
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
  availability: `${PLAN_FACTS.name} includes ${listNames(includedNames)}. ${listNames(bonusNames)} ${bonusNames.length === 1 ? "is" : "are"} included for early users.`,
} as const;

/** The agents as the "How the agents actually work" ads show them (src/components/app/billing/agent-card.tsx). */
export const AGENT_CARDS = {
  id: "how-agents-work",
  eyebrow: "Product breakdown",
  headline: { strong: "How the agents", accent: "actually work." },
  lead: "Each agent has one job, works from your records and acts only at the level you set for it.",
  agents: ["sales", "dispatch", "recruiter", "retention", "customer-care", "marketing"] as const,
  levels: "You choose: Ask me first, or Act and notify me.",
} as const;
