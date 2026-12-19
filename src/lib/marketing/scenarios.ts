/**
 * The homepage demonstration: seven situations, each played the way the product handles it. Every step is
 * an action the agent has in convex/lib/permissionCatalog.ts, and every "needs you" step is one the catalog
 * keeps at Ask me first (or a person-only decision). Names, times and prices are fictional.
 *
 * The demonstration is a script. It imports no backend, calls nothing, sends nothing and charges nothing;
 * src/components/marketing/scenario-demo.test.tsx checks that.
 */
import type { AgentId } from "./catalog";

export type StepKind = "action" | "message" | "wait" | "owner";

export type ScenarioStep = {
  agent: AgentId;
  text: string;
  kind?: StepKind;
  /** Context chips this step used. */
  uses?: string[];
  /** The agent this step hands a defined responsibility to. */
  handoffTo?: AgentId;
  /** What the receiving agent takes on, when it doesn't act again in this scenario. */
  receives?: string;
  /** Why a person decides, for "owner" steps. */
  why?: string;
  /** The permission this step runs under, for the test that keeps the script honest. */
  permission?: string;
};

export type Tone = "info" | "success" | "warning";

export type OutputSpec =
  | { kind: "quote" }
  | { kind: "assignment"; visit: string; address: string; candidates: { name: string; detail: string; state: string }[]; accepted: string }
  | { kind: "applicant"; name: string; role: string; stages: string[]; decision: string }
  | { kind: "reschedule"; client: string; service: string; from: string; to: string; unchanged: string[] }
  | { kind: "quality"; visit: string; checklist: string; photos: { label: string; arrivesAt: number }[]; note: string }
  | { kind: "campaign"; name: string; rows: { label: string; value: string }[]; checks: string[]; never: string }
  | { kind: "reactivation"; customer: string; rows: { label: string; value: string }[]; offer: string };

export type Scenario = {
  id: string;
  /** The selector's label. */
  tab: string;
  title: string;
  department: "growth" | "operations" | "team";
  lead: AgentId;
  incoming: { channel: string; from: string; text: string };
  context: { id: string; label: string; detail: string }[];
  steps: ScenarioStep[];
  output: OutputSpec;
  /** The output appears once this step is done. */
  outputAt: number;
  /** The output's status, from the step it applies after (-1: before any step). */
  statuses: { after: number; label: string; tone: Tone }[];
  outcome: string;
};

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "inquiry",
    tab: "New quote",
    title: "A homeowner asks for a price",
    department: "growth",
    lead: "sales",
    incoming: { channel: "Text message", from: "Erin L. · new customer", text: "Hi! How much for a three-bedroom, two-bath home in 78701? Friday would be great." },
    context: [
      { id: "pricing", label: "Used your published pricing", detail: "Standard clean: $120 base, $20 per extra bedroom, $25 per extra bathroom." },
      { id: "area", label: "Checked your service area", detail: "78701 is inside the area you serve." },
      { id: "limits", label: "Applied your discount band", detail: "No discount was asked for, so no approval is needed." },
      { id: "capacity", label: "Checked cleaner availability", detail: "Friday at 9 AM and 1 PM each have a cleaner free." },
    ],
    steps: [
      { agent: "sales", text: "Read the request: 3 bedrooms, 2 bathrooms, ZIP 78701", uses: ["area"], permission: "sales.reply_and_quote" },
      { agent: "sales", text: "Matched it to Standard clean and priced it at $185 a visit", uses: ["pricing", "limits"], permission: "sales.reply_and_quote" },
      { agent: "sales", text: "Replied with the price and Friday’s open times, 9 AM or 1 PM, with a link to the full quote", kind: "message", uses: ["capacity"], permission: "sales.reply_and_quote" },
      { agent: "sales", text: "Erin picked Friday at 9 AM", kind: "wait" },
      { agent: "sales", text: "Held Friday 9 AM against real capacity and confirmed the booking", uses: ["capacity"], permission: "sales.confirm_booking" },
      { agent: "sales", text: "Handed the booking to Dispatch to staff", handoffTo: "dispatch", receives: "Staffs the booking", permission: "sales.confirm_booking" },
    ],
    output: { kind: "quote" },
    outputAt: 2,
    statuses: [
      { after: 2, label: "Sent · waiting on Erin", tone: "info" },
      { after: 3, label: "Erin picked 9 AM", tone: "info" },
      { after: 4, label: "Booked · Friday 9 AM", tone: "success" },
    ],
    outcome: "A booked Friday visit, priced from your own services. Sales replied on its own because you set quote replies to Act and notify me; on Ask me first, you’d approve the reply before it went out.",
  },
  {
    id: "cancellation",
    tab: "Cleaner called out",
    title: "Jo can’t make Thursday’s 9 AM clean",
    department: "operations",
    lead: "dispatch",
    incoming: { channel: "Text message", from: "Jo T. · cleaner", text: "So sorry — I can’t make Thursday’s 9 AM at Oak Street." },
    context: [
      { id: "availability", label: "Checked cleaner availability", detail: "Priya and Luis are free Thursday morning; Sam is not." },
      { id: "skills", label: "Matched skills to the visit", detail: "Cleared for this service and fine with pets." },
      { id: "travel", label: "Checked time between jobs", detail: "Sam’s earlier job ends too late to arrive by 9 AM." },
      { id: "order", label: "Followed your offer order", detail: "Usual cleaner first, then the nearest available." },
    ],
    steps: [
      { agent: "dispatch", text: "Released Jo from the visit and marked it uncovered", permission: "dispatch.act_on_cleaner_reply" },
      { agent: "dispatch", text: "Ranked eligible cleaners: Priya, then Luis. Ruled out Sam", uses: ["availability", "skills", "travel", "order"], permission: "dispatch.run_backup_coverage" },
      { agent: "dispatch", text: "Texted Priya an offer with a one-tap accept link", kind: "message", permission: "dispatch.send_replacement_offer" },
      { agent: "dispatch", text: "Waiting on Priya. Luis is asked next if there’s no answer in time", kind: "wait" },
      { agent: "dispatch", text: "Priya accepted. Coverage confirmed and the visit updated", permission: "dispatch.run_backup_coverage" },
    ],
    output: {
      kind: "assignment",
      visit: "Standard clean · Thursday, 9 AM",
      address: "214 Oak Street",
      candidates: [
        { name: "Priya S.", detail: "Available · 6 miles · cleared for this service", state: "Offered" },
        { name: "Luis R.", detail: "Available from 9 AM · 4 miles", state: "Next" },
        { name: "Sam W.", detail: "Not enough time between jobs", state: "Ruled out" },
      ],
      accepted: "Priya S. accepted from her text link",
    },
    outputAt: 1,
    statuses: [
      { after: -1, label: "Uncovered", tone: "warning" },
      { after: 2, label: "Offer sent", tone: "info" },
      { after: 4, label: "Covered", tone: "success" },
    ],
    outcome: "Thursday’s visit is covered by a cleaner who accepted it. If no one had accepted in time, the visit would have come to you with what was tried.",
  },
  {
    id: "application",
    tab: "Unfinished application",
    title: "A cleaner started an application but didn’t finish",
    department: "team",
    lead: "recruiter",
    incoming: { channel: "Hiring inbox", from: "Recruiter · application check", text: "Dana K. started an application on Tuesday and stopped at 3 of 6 sections." },
    context: [
      { id: "reminders", label: "Applied your reminder schedule", detail: "One reminder after two days, then stop if there’s no reply." },
      { id: "requirements", label: "Read your published requirements", detail: "Residential experience, own transport, weekday mornings." },
      { id: "times", label: "Checked your open interview times", detail: "Thursday 2:00 and Friday 10:00." },
    ],
    steps: [
      { agent: "recruiter", text: "Sent Dana one reminder with her application link", kind: "message", uses: ["reminders"], permission: "recruiter.follow_up" },
      { agent: "recruiter", text: "Dana finished the application", kind: "wait" },
      { agent: "recruiter", text: "Checked it against your requirements: all met", uses: ["requirements"], permission: "recruiter.acknowledge_and_collect" },
      { agent: "recruiter", text: "Offered your open times. Dana booked Thursday 2:00", uses: ["times"], permission: "recruiter.run_interview" },
      { agent: "recruiter", text: "Moving Dana forward after the interview", kind: "owner", why: "Hiring decisions always stay with you.", permission: "recruiter.advance_candidate" },
      { agent: "recruiter", text: "Sent Dana her onboarding link", kind: "message", permission: "recruiter.onboarding_reminder" },
    ],
    output: {
      kind: "applicant",
      name: "Dana K.",
      role: "Residential cleaner · weekday mornings",
      stages: ["Application complete", "Meets your requirements", "Interview booked · Thu 2:00", "Your decision", "Onboarding"],
      decision: "Moved forward by you",
    },
    outputAt: 1,
    statuses: [
      { after: -1, label: "Incomplete · 3 of 6", tone: "warning" },
      { after: 1, label: "Application complete", tone: "info" },
      { after: 3, label: "Interview booked", tone: "info" },
      { after: 4, label: "Approved by you · onboarding", tone: "success" },
    ],
    outcome: "An applicant who finished, met your requirements and was interviewed. The decision to move her forward was yours.",
  },
  {
    id: "reschedule",
    tab: "Change a visit",
    title: "A customer wants to move a clean",
    department: "operations",
    lead: "customer-care",
    incoming: { channel: "Text message", from: "Dana R. · client", text: "Can we move Friday’s clean to Monday morning?" },
    context: [
      { id: "visit", label: "Read the customer’s visit", detail: "Standard clean, Friday 11 AM, every two weeks." },
      { id: "notice", label: "Applied your change notice", detail: "24 hours. Friday is three days away, so no fee applies." },
      { id: "capacity", label: "Checked capacity with Dispatch", detail: "Monday 10 AM and 1 PM can be staffed." },
    ],
    steps: [
      { agent: "customer-care", text: "Found Friday’s visit and the change notice that applies", uses: ["visit", "notice"], permission: "care.acknowledge" },
      { agent: "customer-care", text: "Asked Dispatch which Monday times can be covered", handoffTo: "dispatch", permission: "care.hand_off" },
      { agent: "dispatch", text: "Returned Monday 10 AM and 1 PM", uses: ["capacity"] },
      { agent: "customer-care", text: "Offered only those times. Dana picked 10 AM", kind: "message", permission: "care.reschedule_visit" },
      { agent: "dispatch", text: "Rechecked 10 AM, moved the visit and asked the crew to accept the new time", permission: "care.reschedule_visit" },
      { agent: "customer-care", text: "Told Dana it’s done: Monday 10 AM, price unchanged", kind: "message", permission: "care.send_update" },
    ],
    output: { kind: "reschedule", client: "Dana R.", service: "Standard clean · every 2 weeks", from: "Friday 11 AM", to: "Monday 10 AM", unchanged: ["Price $185", "Same crew asked first", "No late-change fee"] },
    outputAt: 4,
    statuses: [
      { after: -1, label: "Request received", tone: "info" },
      { after: 3, label: "Time chosen", tone: "info" },
      { after: 4, label: "Visit moved", tone: "success" },
      { after: 5, label: "Resolved · Dana told", tone: "success" },
    ],
    outcome: "Resolved, not just answered: the visit moved through Dispatch’s checks, the crew was asked again, and Dana was told.",
  },
  {
    id: "evidence",
    tab: "Missing photo",
    title: "A cleaner finished the job but missed a required photo",
    department: "operations",
    lead: "quality",
    incoming: { channel: "Cleaner’s visit link", from: "Priya S. · cleaner", text: "Marked 12 Elm St done. Checklist complete · 1 of 2 required after photos." },
    context: [
      { id: "standard", label: "Applied your service standard", detail: "Deep clean at 12 Elm St: kitchen and bathroom after photos required." },
      { id: "checklist", label: "Read the visit’s checklist", detail: "12 of 12 items checked." },
      { id: "photos", label: "Checked the submitted photos", detail: "Kitchen after photo received; bathroom after photo missing." },
    ],
    steps: [
      { agent: "quality", text: "Compared the submission with the standard that applied", uses: ["standard", "checklist", "photos"], permission: "quality.review_completion" },
      { agent: "quality", text: "Found one required photo missing: bathroom, after", uses: ["photos"], permission: "quality.review_completion" },
      { agent: "quality", text: "Asked Priya for it once, through a private link", kind: "message", permission: "quality.request_cleaner_evidence" },
      { agent: "quality", text: "Waiting for the photo", kind: "wait" },
      { agent: "quality", text: "Photo received. The evidence is now complete", permission: "quality.review_completion" },
      { agent: "quality", text: "Closing the visit", kind: "owner", why: "Quality recommends; a manager closes the visit.", permission: "quality.review_completion" },
    ],
    output: {
      kind: "quality",
      visit: "Deep clean · 12 Elm St",
      checklist: "12 of 12 items",
      photos: [
        { label: "Kitchen, after", arrivesAt: -1 },
        { label: "Bathroom, after", arrivesAt: 4 },
      ],
      note: "Complete evidence shows the required steps were recorded. It isn’t proof of how the home looked; the customer’s own answer is kept separately.",
    },
    outputAt: 0,
    statuses: [
      { after: 0, label: "Reviewing", tone: "info" },
      { after: 1, label: "Needs evidence", tone: "warning" },
      { after: 4, label: "Evidence complete", tone: "success" },
      { after: 5, label: "Closed by your manager", tone: "success" },
    ],
    outcome: "The record now holds everything your standard asks for, and a person closed the visit. Nothing was assumed about how it looked.",
  },
  {
    id: "campaign",
    tab: "Fill open capacity",
    title: "You have openings on the schedule",
    department: "growth",
    lead: "marketing",
    incoming: { channel: "Marketing › Campaigns", from: "You", text: "Tuesday and Wednesday next week have a crew free. Can we fill them?" },
    context: [
      { id: "capacity", label: "Read your open capacity", detail: "Two crews free Tuesday and Wednesday next week." },
      { id: "services", label: "Used your published services", detail: "Standard and deep clean prices." },
      { id: "area", label: "Used where your customers are", detail: "Most bookings come from 78701 to 78704." },
      { id: "claims", label: "Checked claims against what you confirmed", detail: "“Insured” is confirmed; “eco products” isn’t, so it was left out." },
    ],
    steps: [
      { agent: "marketing", text: "Read capacity, services, service area and recent reviews", uses: ["capacity", "services", "area"], permission: "marketing.gather_research" },
      { agent: "marketing", text: "Drafted the goal, audience and offer inside your discount band", permission: "marketing.draft_campaign" },
      { agent: "marketing", text: "Wrote the ads and lead form in your voice, and checked every claim", uses: ["claims"], permission: "marketing.draft_campaign" },
      { agent: "marketing", text: "Built a launch package for Meta: fields to copy, files and a checklist", permission: "marketing.draft_campaign" },
      { agent: "marketing", text: "Approving the campaign", kind: "owner", why: "Every campaign waits for you before it can be launched.", permission: "marketing.draft_campaign" },
      { agent: "marketing", text: "You launch it in your own ad account. Its leads go to Sales with the offer they saw", handoffTo: "sales", receives: "Gets each lead with the offer it saw", permission: "marketing.hand_off" },
    ],
    output: {
      kind: "campaign",
      name: "Midweek openings · Austin",
      rows: [
        { label: "Goal", value: "Fill Tue–Wed next week" },
        { label: "Audience", value: "Homeowners in 78701–78704" },
        { label: "Offer", value: "$15 off a first standard clean" },
        { label: "Channel", value: "Meta lead ad" },
        { label: "Budget", value: "Set by you in Meta" },
      ],
      checks: ["Claims checked against what you confirmed", "Tracking code for your own bookings", "Lead form questions match your pricing"],
      never: "Selestial doesn’t publish, turn on or spend. You launch it.",
    },
    outputAt: 1,
    statuses: [
      { after: 1, label: "Draft", tone: "info" },
      { after: 3, label: "Ready for your approval", tone: "warning" },
      { after: 4, label: "Approved · you launch it", tone: "success" },
    ],
    outcome: "A campaign matched to the capacity you have, ready for you to launch. Nothing was published and no money was spent.",
  },
  {
    id: "reactivation",
    tab: "Win back a customer",
    title: "A past customer hasn’t booked again",
    department: "growth",
    lead: "retention",
    incoming: { channel: "Retention review", from: "Weekly customer review", text: "Sam P. had cleans every two weeks until March and hasn’t booked since." },
    context: [
      { id: "history", label: "Read the customer’s visit history", detail: "14 visits, the last in March. No open concern." },
      { id: "consent", label: "Checked permission to contact", detail: "Sam agreed to texts and hasn’t opted out." },
      { id: "offer", label: "Used your approved return offer", detail: "$20 off the first clean back, as you set it." },
    ],
    steps: [
      { agent: "retention", text: "Checked Sam is eligible: no open concern, contact permitted", uses: ["history", "consent"], permission: "retention.reactivation_offer" },
      { agent: "retention", text: "Prepared a return offer from the one you approved", uses: ["offer"], permission: "retention.reactivation_offer" },
      { agent: "retention", text: "Sending the return offer", kind: "owner", why: "Return offers wait for you until you choose to allow them.", permission: "retention.reactivation_offer" },
      { agent: "retention", text: "Sent the offer after your approval", kind: "message", permission: "retention.reactivation_offer" },
      { agent: "retention", text: "Sam replied: “Yes, every two weeks again”", kind: "wait" },
      { agent: "retention", text: "Handed Sam to Sales to book the recurring plan", handoffTo: "sales", receives: "Books the recurring plan", permission: "retention.hand_off" },
    ],
    output: {
      kind: "reactivation",
      customer: "Sam P.",
      rows: [
        { label: "Last visit", value: "March · 14 visits in all" },
        { label: "Open concerns", value: "None" },
        { label: "Contact", value: "Texts allowed" },
      ],
      offer: "$20 off the first clean back",
    },
    outputAt: 0,
    statuses: [
      { after: 0, label: "Eligible", tone: "info" },
      { after: 2, label: "Approved by you", tone: "success" },
      { after: 3, label: "Offer sent", tone: "info" },
      { after: 5, label: "With Sales to book", tone: "success" },
    ],
    outcome: "A former customer contacted only with permission, with an offer you set and approved, and handed to Sales to book.",
  },
];

/**
 * The agents a scenario passes through, in order, each with what it does on arrival, and for every step the
 * trail position it belongs to. A handoff to an agent that doesn't act again adds that agent at the end.
 */
export function trailOf(scenario: Scenario): { trail: { agent: AgentId; label: string }[]; positions: number[] } {
  const trail: { agent: AgentId; label: string }[] = [];
  const positions: number[] = [];
  scenario.steps.forEach((step, index) => {
    if (trail.at(-1)?.agent !== step.agent) trail.push({ agent: step.agent, label: step.text });
    positions.push(trail.length - 1);
    const next = scenario.steps[index + 1];
    if (step.handoffTo && next?.agent !== step.handoffTo) trail.push({ agent: step.handoffTo, label: step.receives ?? "Takes it from here" });
  });
  return { trail, positions };
}
