/**
 * The public page for each of the agents: what it is responsible for, a worked example the page plays,
 * what it handles, what it always brings back to the owner, and who it hands work to. The working
 * agents describe only what the product does today (checked against AGENT_PROFILES by the content test);
 * the coming-soon agents use the same words as their in-app coming-soon pages (src/lib/app/coming-soon.ts).
 * Every name, price and time in an example is made up, and the page says so.
 */
import type { MockKind, SceneSpec } from "@/components/agents/scene";
import { COMING_SOON } from "@/lib/app/coming-soon";

export const AGENT_PAGE_IDS = ["sales", "recruiter", "dispatch", "retention", "marketing", "prospector", "quality", "customer-care"] as const;
export type AgentPageId = (typeof AGENT_PAGE_IDS)[number];

export type AgentPage = {
  id: AgentPageId;
  name: string;
  department: "Growth" | "Operations" | "Team";
  status: "live" | "coming_soon";
  /** Short line for cards, and under the name on a page without a heading of its own. */
  headline: string;
  pitch: string;
  /**
   * The page's own main heading and introduction, for a page people reach by asking a question its short name doesn't
   * answer. The name stays what it is in navigation, cards, breadcrumbs and labels.
   */
  heading?: string;
  intro?: string;
  /** Search result words: a title before the site's " · Selestial", and a description short enough to be shown whole. */
  search: { title?: string; description: string };
  scene: SceneSpec;
  capabilities: { title: string; detail: string; mock: MockKind }[];
  /** What it always brings back to a person instead of deciding itself. */
  bringsToYou: string[];
  /** Agents it hands work to or takes work from. */
  handoffs: { agent: AgentPageId; what: string }[];
};

const LIVE: AgentPage[] = [
  {
    id: "sales",
    name: "Sales",
    department: "Growth",
    status: "live",
    headline: "Keep the next booking moving.",
    search: { description: "Answers new cleaning inquiries by text and email, quotes from your own prices, follows up and books the job around the team you have." },
    pitch: "Answers new inquiries by text and email, asks only what your price needs, quotes from your own services, follows up until there's an answer, and books the time the customer chooses around your capacity.",
    scene: {
      trigger: { title: "Text from a new customer", detail: "“How much for a 3 bed, 2 bath clean? We're in 78701.”" },
      work: ["Asks only what your price needs", "Prices it from your published services", "Sends a quote the customer can accept online"],
      outcomes: [
        { title: "Quote sent: $185.00", detail: "With a private link to accept" },
        { title: "Customer accepts and picks a time", detail: "From times you can actually staff" },
        { title: "Booking confirmed", detail: "Handed to Dispatch to cover" },
      ],
    },
    capabilities: [
      { title: "Every inquiry answered", detail: "Texts and emails get a reply and a clear next step, in your company's voice.", mock: "chat" },
      { title: "Quotes from your own pricing", detail: "Prices come from the services and rules you publish, not guesses.", mock: "offer" },
      { title: "Follow-ups that stop on time", detail: "Reminders go out on your schedule and stop the moment the customer answers or says no.", mock: "list" },
      { title: "A pipeline you can see", detail: "Every opportunity, its stage and its next step, from first message to booked.", mock: "pipeline" },
    ],
    bringsToYou: ["A discount beyond the limit you set", "A request outside your services or service area", "Its first messages, for one review before it works on its own"],
    handoffs: [
      { agent: "dispatch", what: "Confirmed bookings, to staff and cover" },
      { agent: "retention", what: "New customers, once the first clean is done" },
    ],
  },
  {
    id: "recruiter",
    name: "Recruiter",
    department: "Team",
    status: "live",
    headline: "Build the team your schedule needs.",
    heading: "Screen cleaner applicants and schedule interviews",
    intro: "Selestial reviews applications against your requirements, follows up for missing details and schedules interviews using your availability. You approve offers and decide when a cleaner is ready for work.",
    search: {
      title: "Cleaner hiring and onboarding software",
      description: "Screen cleaner applications against your requirements, follow up on missing answers, schedule interviews and track onboarding. You approve the offers.",
    },
    pitch: "Works your hiring inbox: reads applications against your requirements, invites good fits to finish applying, schedules interviews from your open times, prepares offers for your approval, and sees each new cleaner through onboarding until you approve them as ready.",
    scene: {
      trigger: { title: "New application in your hiring inbox", detail: "Maria · 3 years residential experience" },
      work: ["Checks it against your requirements", "Invites her to finish the application", "Books an interview from your open times"],
      outcomes: [
        { title: "Interview booked", detail: "Thursday 2pm, reminders sent" },
        { title: "Offer prepared", detail: "Sent after your approval" },
        { title: "Onboarding complete", detail: "Ready once you approve" },
      ],
    },
    capabilities: [
      { title: "A hiring inbox that sorts itself", detail: "Applications from email and your apply page land in one place, read and filed.", mock: "list" },
      { title: "Screening against your requirements", detail: "Experience, days, hours, area and your own questions, checked the same way for everyone.", mock: "checklist" },
      { title: "Interviews scheduled for you", detail: "You choose who to meet. They pick from your open times and get a reminder the day before.", mock: "week" },
      { title: "Offers and agreements", detail: "Prepared from your terms, sent only once you approve, and tracked to signature.", mock: "progress" },
      { title: "Onboarding to ready", detail: "Your onboarding checklist for each new cleaner, what's received and what's approved, and a readiness summary for you to approve.", mock: "checklist" },
    ],
    bringsToYou: ["Anyone who doesn't clearly meet what you require", "Every offer, unless you approved it ahead for the role", "Every decline made on judgment, before the applicant hears it", "Each new cleaner's readiness, unless you approved that ahead too"],
    handoffs: [{ agent: "dispatch", what: "Cleaners you approved as ready, to consider for visits" }],
  },
  {
    id: "dispatch",
    name: "Dispatch",
    department: "Operations",
    status: "live",
    headline: "Give every job a clear plan.",
    pitch: "Matches booked work with the cleaners who can do it, texts offers they accept from their phone, looks for a replacement when someone drops, and follows each visit live until it's done.",
    heading: "Find a replacement when a cleaner calls out",
    intro: "When a cleaner drops a visit, Selestial checks who is available and qualified, then texts them a job offer once you approve it. They accept from their phone. You see who accepted and which visits still need coverage.",
    search: {
      title: "Cleaner call-out coverage and dispatch software",
      description: "A cleaner calls out. Dispatch finds who is free and qualified and texts them the job. If someone accepts, it’s covered. If nobody does, it comes back to you.",
    },
    scene: {
      trigger: { title: "Tomorrow's 9am has no cleaner", detail: "14 Oak Ave · 3 hours · recurring" },
      work: ["Ranks available cleaners by your rules", "Texts the best match an offer with a link", "Moves to the next if there's no answer in time"],
      outcomes: [
        { title: "Rosa accepted by phone", detail: "From the link in the text" },
        { title: "Visit covered", detail: "The schedule updates itself" },
        { title: "Followed live tomorrow", detail: "Check-in, photos, done" },
      ],
    },
    capabilities: [
      { title: "Offers in the right order", detail: "Only cleaners who are free, qualified and cover the area. The customer's usual cleaner comes first, or set your own order.", mock: "rank" },
      { title: "Accepted from a text", detail: "Cleaners accept, decline or report a delay from a link. No app to install.", mock: "chat" },
      { title: "Gaps you can see", detail: "A visit without a cleaner stays in view until someone accepts it or you decide what to do.", mock: "calendar" },
      { title: "Live jobs", detail: "See who is on the way, on site and finished, with exceptions raised to you.", mock: "progress" },
    ],
    bringsToYou: ["Offers to cleaners, until you let them go out on their own", "A visit nobody can or will take", "Moving a cleaner who already confirmed"],
    handoffs: [
      { agent: "sales", what: "Takes confirmed bookings from Sales" },
      { agent: "retention", what: "Correction visits Retention arranges" },
    ],
  },
  {
    id: "retention",
    name: "Retention",
    department: "Growth",
    status: "live",
    headline: "Give customers a reason to stay.",
    search: { description: "Follows each customer concern to an outcome they confirm, keeps recurring plans running, and reconnects with customers who’ve gone quiet." },
    pitch: "Notices when a customer relationship needs attention, follows a concern through to an outcome the customer confirms, keeps recurring plans running, and reconnects with customers who've gone quiet.",
    scene: {
      trigger: { title: "Customer reply after a clean", detail: "“The shower wasn't cleaned.”" },
      work: ["Opens a case and checks the visit's checklist", "Proposes a correction visit for your approval", "Asks the customer to confirm it's fixed"],
      outcomes: [
        { title: "Correction booked", detail: "Handed to Dispatch" },
        { title: "Customer confirms: fixed", detail: "From their link" },
        { title: "Case closed as resolved", detail: "Recorded as it actually ended" },
      ],
    },
    capabilities: [
      { title: "Concerns followed to the end", detail: "Every complaint becomes a case with a next step, until the customer confirms the outcome.", mock: "list" },
      { title: "Recurring plans kept running", detail: "Customers skip, pause or change a visit from their own link, within your rules.", mock: "week" },
      { title: "Renewals prepared on time", detail: "Agreements coming up for renewal are prepared from their real dates, for you to decide.", mock: "calendar" },
      { title: "Quiet customers reconnected", detail: "Former customers who may be contacted get a return offer you approve, never a discount you didn't set.", mock: "offer" },
    ],
    bringsToYou: ["Any safety or damage concern", "A correction that costs you money", "A price change on a recurring plan"],
    handoffs: [
      { agent: "dispatch", what: "Correction visits to schedule" },
      { agent: "sales", what: "Customers ready for a recurring plan" },
    ],
  },
  {
    id: "quality",
    name: "Quality",
    department: "Operations",
    status: "live",
    headline: "Make your service promise measurable.",
    search: { description: "Reviews each finished clean against the standard you set, asks the cleaner once for anything missing, and checks corrections afterwards." },
    pitch: "Reviews every finished visit against the standard you set, asks the crew for anything missing, investigates concerns from the evidence, scopes corrections and checks the work afterwards, and proposes changes that stop the same problem coming back.",
    scene: {
      trigger: { title: "Visit reported done at 12 Elm St", detail: "Checklist complete · 1 of 2 after photos" },
      work: ["Applies the standard for this service and property", "Finds one required photo missing", "Asks the cleaner for it in one private link"],
      outcomes: [
        { title: "Photo arrives", detail: "The request closes by itself" },
        { title: "Review: meets the standard", detail: "A manager closes the visit" },
        { title: "Nothing assumed", detail: "A complete record is not proof of how it looked" },
      ],
    },
    capabilities: [
      { title: "Standards you write", detail: "Company defaults, per-service and per-property rules, versioned, so a later edit never changes what an earlier visit was held to.", mock: "checklist" },
      { title: "Every visit reviewed", detail: "Each finished visit is compared with the standard that applied, and anything missing is asked for once, not chased.", mock: "photos" },
      { title: "Concerns investigated fairly", detail: "Findings cite the evidence, keep conflicting accounts side by side, and never blame a person.", mock: "list" },
      { title: "Corrections checked", detail: "Scopes the re-clean for Retention and Dispatch, then checks the work against what it set, separately from what the customer says.", mock: "calendar" },
    ],
    bringsToYou: ["Any safety, damage or conduct concern", "Every finding, before it counts", "Anything outside the permissions you set"],
    handoffs: [
      { agent: "retention", what: "Customer conversations and correction visits" },
      { agent: "dispatch", what: "Correction visits to staff" },
    ],
  },
  {
    id: "customer-care",
    name: "Care",
    department: "Operations",
    status: "live",
    headline: "A reply sent is not a request resolved.",
    search: { description: "Answers clients’ texts and emails from their real visits, plans and invoices, and sees each change through with the agent that owns it." },
    pitch: "Reads each client's text or email against their real visits, plans and invoices, asks only what is missing, has the work done by the agent that owns it, and keeps the client informed until it is actually done.",
    scene: {
      trigger: { title: "Text from Dana", detail: "“Can we move Friday to Monday?”" },
      work: ["Finds Friday's visit and the change notice that applies", "Asks Dispatch's capacity for Monday times", "Offers only times the team can cover"],
      outcomes: [
        { title: "Dana picks 10:00", detail: "The time is checked again before it moves" },
        { title: "Visit moved, price unchanged", detail: "The crew is asked again for the new time" },
        { title: "Dana is told it's done", detail: "Delivery is shown as the provider reports it" },
      ],
    },
    capabilities: [
      { title: "Answers from the record", detail: "When you're coming, who's assigned, what's included and what an invoice shows, read from the visit and invoice themselves, never guessed.", mock: "chat" },
      { title: "Changes done by their owner", detail: "Moves go through Dispatch's checks, skips and pauses through the plan's own rules, complaints to Quality and Retention.", mock: "calendar" },
      { title: "Follow-through, not follow-ups", detail: "Waits on what is actually pending, tells the client what is true when something is late, and stops when a person steps in.", mock: "list" },
      { title: "Authority per action", detail: "Answers can go on their own; every change waits for you until you decide otherwise. Refunds and contract changes are never its call.", mock: "checklist" },
    ],
    bringsToYou: ["Anything urgent, unsafe or serious", "Changes inside your notice window", "Anything outside the permissions you set"],
    handoffs: [
      { agent: "dispatch", what: "Moves and coverage" },
      { agent: "quality", what: "Investigating a complaint" },
      { agent: "retention", what: "Remedies and the relationship" },
      { agent: "sales", what: "New service and quotes" },
    ],
  },
  {
    id: "marketing",
    name: "Marketing",
    department: "Growth",
    status: "live",
    headline: "Campaigns you launch yourself, built from your own records.",
    search: { description: "Plans campaigns from your open days, services and reviews, writes the ads and offer, and hands you a package to launch on Meta or Google." },
    pitch: "Plans campaigns from your open capacity, services, service area and reviews, writes the ads and the offer inside the limits you set, and hands you a launch package for Meta or Google. You approve everything. Nothing is published or spent unless you allow it, and ads spend only inside an ad-spend authorization you give.",
    scene: {
      trigger: { title: "Room on next week's schedule", detail: "Several days with a crew free" },
      work: ["Reads your capacity, services and where your customers are", "Drafts the offer, the ads and the lead form in your voice", "Checks every claim against what you confirmed"],
      outcomes: [
        { title: "Campaign ready for your approval", detail: "Every stage editable, nothing launched" },
        { title: "Launch package for Meta", detail: "Fields to copy, a checklist and a guide" },
        { title: "Bookings matched to it", detail: "From your own booking pages and inquiries" },
      ],
    },
    capabilities: [
      { title: "Campaigns in seven steps", detail: "Goal, audience, offer, channel and budget, creative, tracking and the Sales handoff, then a review before you launch.", mock: "checklist" },
      { title: "Launch packages, not autopilot", detail: "Copy-ready fields, files and a step-by-step guide for Meta Ads Manager or Google Ads. You launch it and tell Selestial the ids.", mock: "list" },
      { title: "Content you approve", detail: "A month of organic posts from your real photos, kept apart from anything generated. You post them yourself.", mock: "calendar" },
      { title: "Results from your records", detail: "Bookings and inquiries matched to each campaign's tracking code, kept apart from what the ad platform reports.", mock: "bars" },
    ],
    bringsToYou: ["Every campaign, before it can be launched", "Any claim it would make that you have not confirmed", "Spending, launching and posting: always yours"],
    handoffs: [
      { agent: "sales", what: "The leads its campaigns bring in, with what they were promised" },
      { agent: "recruiter", what: "When there isn't the crew for more work" },
    ],
  },
  {
    // Released December 17, 2026 (docs/prospector/04-launch.md). Paid lookups, address verification and sending switch on
    // as Selestial's provider approvals complete, and the page says so rather than promising them today.
    id: "prospector",
    name: "Prospector",
    department: "Growth",
    status: "live",
    headline: "Commercial conversations for the capacity you have.",
    search: { description: "Finds businesses in your service area that fit the work you can take on, learns who buys their cleaning, and prepares a first email from your mailbox." },
    pitch: "Turns the cleaning capacity you have into qualified commercial conversations. It finds suitable businesses inside your service area, works out who buys cleaning there and writes to them from your own mailbox, within the targets, limits and permission you confirm. Interested replies go to Sales with the whole conversation. Verified-address lookups and sending switch on as Selestial's provider approvals complete; until then it checks fit and reads businesses' own websites, and each account says what it is waiting for.",
    scene: {
      trigger: { title: "Room for more commercial work", detail: "Two crews free on weekday evenings" },
      work: ["Finds offices, clinics and properties in your service area", "Identifies who buys cleaning there and verifies the address", "Writes a personal first email from your own mailbox"],
      outcomes: [
        { title: "A facilities manager replies", detail: "“Can someone come by for a walkthrough?”" },
        { title: "Handed to Sales", detail: "With the account's research and the whole conversation" },
        { title: "Walkthrough booked by Sales", detail: "Sales prices it and closes it" },
      ],
    },
    capabilities: [
      { title: "Research with sources", detail: "Every fact about an account says where it came from and when. Paid lookups wait until a business passes the fit checks, and your customers and do-not-contact list are never approached.", mock: "list" },
      { title: "Replies answered and qualified", detail: "Answers basic questions only from what you approved, stops the moment someone replies, honours an opt-out at once, and hands pricing and walkthroughs to Sales.", mock: "chat" },
      { title: "Measured on conversations", detail: "Qualified positive replies, walkthroughs booked through Sales and handoffs. Revenue stays with Sales.", mock: "bars" },
      { title: "Your mailbox, your limits", detail: "You choose the industries, the monthly credit limit and the permission to write. Emails go on weekdays at a careful pace, with your business name, address and a way to opt out.", mock: "calendar" },
    ],
    bringsToYou: ["The targets, the monthly credit limit and the permission to write, before it starts", "Any change that widens who it approaches or what it spends", "Pricing, walkthroughs and proposals: those go to Sales"],
    handoffs: [
      { agent: "sales", what: "Qualified interest, with the account's research and the whole conversation" },
      { agent: "marketing", what: "Your confirmed claims, which are the only ones it makes" },
    ],
  },
];

/** What a coming-soon agent's public page says beyond its in-app words. None today: Prospector was released December 17, 2026. */
const SOON_EXTRAS: Partial<Record<AgentPageId, Pick<AgentPage, "headline" | "bringsToYou" | "handoffs">>> = {};

/** Agents not released yet use the words of their in-app coming-soon page (src/lib/app/coming-soon.ts). */
const SOON: AgentPage[] = Object.values(COMING_SOON)
  .filter((soon): soon is NonNullable<typeof soon> => Boolean(soon) && (AGENT_PAGE_IDS as readonly string[]).includes(soon!.id))
  .map((soon) => ({
    id: soon.id as AgentPageId,
    name: soon.name,
    department: soon.department as AgentPage["department"],
    status: "coming_soon" as const,
    headline: soon.capabilities[0].title,
    pitch: soon.pitch,
    search: { description: soon.pitch },
    scene: soon.scene,
    capabilities: soon.capabilities.map(({ title, detail, mock }) => ({ title, detail, mock })),
    bringsToYou: ["Anything outside the permissions you set", "Every decision that costs you money"],
    handoffs: [],
    ...SOON_EXTRAS[soon.id as AgentPageId],
  }));

/** Whether a company gets the agent is decided by the plans on sale (src/lib/marketing/catalog.ts planLine), never by page copy. */
export const AGENT_PAGES: Record<AgentPageId, AgentPage> = Object.fromEntries([...LIVE, ...SOON].map((page) => [page.id, page])) as Record<AgentPageId, AgentPage>;

export const agentPagePath = (id: AgentPageId) => `/agents/${id}`;

/** The page's one main heading: its own, or the agent's name. */
export const agentHeading = (page: AgentPage): string => page.heading ?? page.name;

/** The search result title, before the site's own " · Selestial" (src/app/layout.tsx). An agent not released yet says so. */
export function agentSearchTitle(page: AgentPage): string {
  const soon = page.status === "coming_soon" ? " (coming soon)" : "";
  return page.search.title ? `${page.search.title}${soon}` : `${page.name}${soon} · AI agent for cleaning companies`;
}

export function agentPage(id: string): AgentPage | null {
  return (AGENT_PAGE_IDS as readonly string[]).includes(id) ? AGENT_PAGES[id as AgentPageId] : null;
}
