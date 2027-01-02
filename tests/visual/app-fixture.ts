/**
 * Made-up records for the operator visual harness (tests/visual/app.mjs). Every name, address and number here is
 * invented: example.com addresses and 555 numbers, no real company, customer, cleaner or applicant. The shapes follow
 * what the Convex functions return (convex/overview.ts, convex/clients.ts, convex/lib/eventWords.ts) so the real
 * screens draw them as they would draw live answers.
 */
import { bookingAnswers } from "./booking-fixture";
import { profileAnswers } from "./profile-fixture";
import { DEFAULT_SMS_QUIET, SMS_CATEGORIES, preferenceView, smsOn } from "../../convex/lib/notify/preferences";
import { entitlementsOf } from "../../convex/lib/billing/entitlements";
import { CHAT_MODELS, DEFAULT_CHAT_MODEL, MAKER_NAMES } from "../../convex/lib/ai/chatModels";
import { healthOf, noticeOf } from "../../convex/lib/integrationHealth";
import { standing, type DealFacts } from "../../convex/lib/sales/board";
import type { IntegrationId } from "../../convex/lib/integrations";

export const NOW = Date.UTC(2026, 11, 14, 15, 0); // Monday 9:00 in Chicago
const MIN = 60_000;
const HOUR = 60 * MIN;
const id = (prefix: string, n: number | string) => `${prefix}_${n}`;

const work = (agent: string, name: string, state: string, title: string, next: string, status = "open", extra: Record<string, unknown> = {}) => ({
  agent,
  name,
  responsibility: `${name} work.`,
  state,
  counts: { open: state === "working" ? 2 : state === "needs_you" ? 1 : 0, waiting: state === "waiting" ? 2 : 0, needsDecision: state === "needs_you" ? 1 : 0 },
  lines: title ? [{ taskId: id("task", agent), title, status, dueAt: NOW + 3 * HOUR, nextAction: next, waitingOn: status === "waiting" ? "customer" : null, followUpAt: status === "waiting" ? NOW + 20 * HOUR : null, ...extra }] : [],
});

const RESPONSIBILITY: Record<string, string> = {
  marketing: "Prepares campaigns, posts and ads for you to review.",
  prospector: "Finds commercial accounts and prepares the first approach.",
  sales: "Answers new leads, quotes from your published prices, follows up and books.",
  retention: "Handles concerns after a visit and asks for feedback.",
  dispatch: "Keeps every scheduled visit covered: offers, confirmations, reminders and replacements.",
  quality: "Reviews completed visits against your standard and verifies corrections.",
  "customer-care": "Answers clients’ requests from the record and coordinates changes.",
  recruiter: "Answers applicants, collects what’s missing and schedules interviews.",
};

const departments = [
  {
    id: "growth",
    name: "Growth",
    purpose: "",
    summary: "Sales is following up with 4 leads.",
    agents: [
      work("marketing", "Marketing", "clear", "", ""),
      work("prospector", "Prospector", "clear", "", ""),
      work("sales", "Sales", "waiting", "Follow up with Priya Shah about a biweekly quote", "Send the revised quote", "waiting"),
      work("retention", "Retention", "working", "Check in with the Okafor household after a missed visit", "Call before noon"),
    ],
  },
  {
    id: "operations",
    name: "Operations",
    purpose: "",
    summary: "Dispatch is covering 2 visits.",
    agents: [
      work("dispatch", "Dispatch", "needs_you", "Cover Thursday’s deep clean at 418 Alder Street", "Choose a replacement cleaner", "needs_decision"),
      work("quality", "Quality", "working", "Review photos from the Lakeview move-out", "Compare against the checklist"),
      work("customer-care", "Care", "clear", "", ""),
    ],
  },
  {
    id: "team",
    name: "Team",
    purpose: "",
    summary: "Recruiter has 3 applicants moving.",
    agents: [work("recruiter", "Recruiter", "working", "Schedule interviews for two house cleaner applicants", "Send interview times")],
  },
];

/** The same team in the states an operator can meet (tests/visual/app.mjs `?state=`): each is a whole answer, never a mix. */
export function teamState(name: string, answers: Record<string, unknown>) {
  const team = departments.map((department) => ({ ...department, agents: department.agents.map((agent) => ({ ...agent })) }));
  const each = (change: (agent: (typeof team)[number]["agents"][number]) => void) => team.forEach((department) => department.agents.forEach(change));
  const none = { open: 0, waiting: 0, needsDecision: 0 };
  if (name === "paused") each((agent) => (agent.agent === "sales" || agent.agent === "dispatch") && (agent.state = "paused"));
  if (name === "all-paused") each((agent) => (agent.state = "paused"));
  // An afternoon: last night is over with, so the header is what the agents did today.
  if (name === "afternoon") answers["overview:night"] = null;
  // A new company: nothing done, nothing booked, nothing to decide.
  if (name === "new") {
    answers["overview:night"] = null;
    answers["overview:schedule"] = { ...(answers["overview:schedule"] as object), visits: [] };
  }
  if (name === "clear" || name === "new") {
    each((agent) => Object.assign(agent, { state: "clear", counts: none, lines: [] }));
    answers["overview:decisions"] = [];
    answers["details:activity"] = [];
  }
  if (name === "long") {
    each((agent) => agent.lines.forEach((line) => (line.title = "Reschedule Maximiliana-Konstantina Papadopoulou-Featherstonehaugh’s post-construction clean at 1184 Northwest Winnetka Boulevard")));
    answers["overview:decisions"] = (answers["overview:decisions"] as (typeof decisions)[number][]).map((row) => ({ ...row, title: `${row.title} for Maximiliana-Konstantina Papadopoulou-Featherstonehaugh at 1184 Northwest Winnetka Boulevard` }));
  }
  if (name === "desk") {
    answers["overview:decisions"] = desk;
    answers["approvals:trusted"] = [{ action: "sales.reply_and_quote", agent: "sales", agentName: "Sales", label: "Reply, collect details and send a quote from the rules", approvedInARow: 9 }];
  }
  if (name === "many") {
    const [first] = answers["overview:decisions"] as (typeof decisions)[number][];
    answers["overview:decisions"] = Array.from({ length: 14 }, (_, n) => ({ ...first!, ref: { kind: "approval", id: id("decision", 20 + n) }, title: `Offer visit ${n + 1} to Grace Kim`, deadline: NOW + (n - 1) * HOUR }));
  }
  if (name === "loading") return void delete answers["overview:team"];
  answers["overview:team"] = { departments: team };
}

const event = (n: number, minutes: number, agent: string | null, label: string, text: string, ref: unknown = null, kind = agent ? "agent" : "member") => ({
  id: id("event", n),
  at: NOW - minutes * MIN,
  type: "task.done",
  actor: { kind, label, agent },
  text,
  described: true,
  ref,
});

const activity = [
  event(1, 8, "recruiter", "Recruiter", "scheduled an interview with Jordan Ellis for Wednesday at 2:00 PM.", { kind: "task", id: "task_recruiter" }),
  event(2, 14, "dispatch", "Dispatch", "offered Thursday’s deep clean at 418 Alder Street to Maria Lopez.", { kind: "job", id: "job_1" }),
  event(3, 26, "sales", "Sales", "sent Priya Shah a biweekly quote for $164 per visit.", { kind: "task", id: "task_sales" }),
  event(4, 41, "quality", "Quality", "flagged two missed baseboards in the Lakeview move-out photos.", { kind: "task", id: "task_quality" }),
  event(5, 58, "retention", "Retention", "noted that the Okafor household skipped two visits in a row.", null),
  event(6, 75, null, "Rae Owner", "approved a $40 refund for the Chen account.", null),
  event(7, 92, "dispatch", "Dispatch", "confirmed Grace Kim for tomorrow’s 9:00 AM standard clean.", { kind: "job", id: "job_2" }),
  event(8, 130, "recruiter", "Recruiter", "screened a new application from Sam Rivera.", null),
];

const decision = (n: number, agent: string, agentName: string, department: string, title: string, situation: string, recommended: string | null, hours: number, context: { label: string; value: string }[] = []) => ({
  ref: { kind: n % 2 ? "approval" : "task", id: `decision${String(n).padStart(6, "0")}` },
  agent,
  agentName,
  department,
  title,
  situation,
  recommended,
  authorizes: recommended ? "Dispatch will send the offer and update the schedule." : null,
  ifWaiting: hours < 4 ? "If nobody decides, the visit stays uncovered." : null,
  deadline: NOW + hours * HOUR,
  context: context.map((row) => ({ ...row, ref: null })),
  objective: null,
  canDecide: true,
  carriesOut: Boolean(recommended),
  run: [],
  reasons: recommended ? { skip: [{ code: "not_now", label: "Not now" }] } : null,
  oneByOne: false,
  shows: null as unknown,
});

const decisions = [
  decision(1, "dispatch", "Dispatch", "Operations", "Choose a replacement cleaner", "Maria can’t make Thursday’s deep clean at 418 Alder Street. Two cleaners are free that morning.", "Offer the visit to Grace Kim, who has cleaned this home twice.", 3, [
    { label: "Visit", value: "Thu, Dec 17 · 9:00 AM" },
    { label: "Client", value: "Hannah Morales" },
  ]),
  decision(2, "sales", "Sales", "Growth", "Approve a first-visit discount", "Priya Shah asked for a lower first visit before starting biweekly service.", "Take 15% off the first visit only.", 26, [{ label: "Quote", value: "$164 per visit" }]),
  decision(3, "recruiter", "Recruiter", "Team", "Decide on Jordan Ellis", "Jordan passed screening and the interview. References are in.", null, 50),
];

/** Approvals with every kind of thing an agent can put on the desk (`state=desk`). */
const deskOf = (n: number, agent: string, agentName: string, title: string, authorizes: string, hours: number, shows: unknown) => ({ ...decision(n, agent, agentName, "Growth", title, "Maria asked by text this morning. The price is from your published services.", title, hours), ref: { kind: "approval", id: `decision${String(n).padStart(6, "0")}` }, authorizes, shows });
const desk = [
  deskOf(31, "sales", "Sales", "Reply to Maria about the fridge", "Sending this text to Maria, once.", 3, { kind: "message", channel: "text", to: "Maria Reyes", subject: null, body: "Hi Maria! Yes, we do. It’s $35 extra. Shall I add it to Friday?", asked: "Do you do inside the fridge?" }),
  deskOf(32, "sales", "Sales", "Approve Erin’s first-visit price", "Using this price for the first visit only.", 8, { kind: "price", who: "Erin Lane", what: "First visit", totalCents: 16500, wasCents: 18500, per: null }),
  deskOf(33, "recruiter", "Recruiter", "Ask Dana to choose an interview time", "One email with a page of open times, then the confirmation and one reminder.", 30, { kind: "interview", who: "Dana Cole", times: [NOW + 26 * HOUR, NOW + 28 * HOUR, NOW + 50 * HOUR, NOW + 53 * HOUR] }),
  deskOf(34, "dispatch", "Dispatch", "Offer Thursday to Priya", "One offer to Priya by text. The visit moves only if she accepts.", 5, { kind: "visit", cleaner: "Priya Shah", customer: "Hannah Morales", service: "Deep clean", startsAt: NOW + 27 * HOUR, endsAt: NOW + 30 * HOUR, payCents: 7500, answerMinutes: 120 }),
  deskOf(35, "recruiter", "Recruiter", "Send Jordan’s offer", "Sending this offer to Jordan. Your agreement and onboarding come after.", 40, { kind: "offer", who: "Jordan Ellis", role: "Cleaner", pay: "$25.00 an hour", engagement: "contractor" }),
  deskOf(36, "prospector", "Prospector", "Send the first email to Cedar Dental", "Sending this one email from your mailbox.", 44, { kind: "message", channel: "email", to: "pat@cedardental.example.com", subject: "Evening cleaning near Cedar Dental", body: "Hi Pat,\n\nWe clean offices near Cedar Dental and have two evening crews free. Would a quick walkthrough help?\n\nRae, Harbor Clean Co.", asked: null }),
  { ...decision(3, "recruiter", "Recruiter", "Team", "Decide on Jordan Ellis", "Jordan passed screening and the interview. References are in.", null, 50), shows: null },
];

const visit = (n: number, hour: number, customer: string, place: string, service: string, state: string, cleaner: string | null, crew: string[], required = 1) => ({
  jobId: id("job", n),
  startsAt: NOW + hour * HOUR,
  endsAt: NOW + (hour + 3) * HOUR,
  customer,
  place,
  serviceType: service,
  state,
  cleaner,
  crew,
  requiredCrew: required,
  acceptedCrew: crew.length,
  respondBy: state === "awaiting_acceptance" ? NOW + 2 * HOUR : null,
});

const clientRow = (n: number, name: string, type: "person" | "business", contact: string, city: string, kind: string, services: string[], relationship: string, attention: { kind: string; text: string } | null, owner: string | null) => ({
  customerId: id("customer", n),
  name,
  type,
  primaryContact: { name: contact, email: `${contact.split(" ")[0].toLowerCase()}@example.com`, phone: `(312) 555-01${String(n).padStart(2, "0")}` },
  properties: { count: n % 3 === 0 ? 2 : 1, relevant: 1, main: { id: id("property", n), name: `${100 + n * 7} ${["Alder", "Birch", "Cedar", "Elm", "Maple"][n % 5]} Street`, city, kind, details: null } },
  services,
  plans: relationship === "active" ? [{ id: id("plan", n), kind: "recurring", state: "active", cadence: n % 2 ? "every_14_days" : "every_7_days" }] : [],
  nextVisit: null,
  lastVisit: { id: id("job", 100 + n), startsAt: NOW - (n + 2) * 24 * HOUR, service: services[0] ?? "standard", status: "completed" },
  attention,
  relationship,
  owner,
  categories: [type === "business" ? "Commercial" : "Residential"],
});

const clients = [
  clientRow(1, "Hannah Morales", "person", "Hannah Morales", "Evanston", "home", ["Standard clean"], "active", { kind: "schedule", text: "Next visit: needs a cleaner" }, "Rae Owner"),
  clientRow(2, "Lakeview Dental Group", "business", "Dr. Amir Patel", "Chicago", "office", ["Office clean", "Window wash"], "active", null, "Sam Office"),
  clientRow(3, "Priya Shah", "person", "Priya Shah", "Oak Park", "home", ["Deep clean"], "paused", { kind: "task", text: "Follow up on biweekly quote" }, null),
  clientRow(4, "The Okafor household", "person", "Chidi Okafor", "Skokie", "home", ["Standard clean"], "active", null, "Rae Owner"),
  clientRow(5, "Northshore Rentals LLC — Unit 4B and the long-named garden apartment", "business", "Alexandra Montgomery-Whitfield", "Wilmette", "short_term_rental", ["Turnover clean"], "active", { kind: "setup", text: "No service set up yet" }, null),
  clientRow(6, "Grace Chen", "person", "Grace Chen", "Chicago", "home", ["Standard clean", "Inside oven"], "active", null, "Sam Office"),
  clientRow(7, "Elm Street Yoga", "business", "Taylor Brooks", "Evanston", "commercial", ["Studio clean"], "active", null, null),
  clientRow(8, "Marcus Reed", "person", "Marcus Reed", "Chicago", "home", [], "active", null, null),
];

const company = { plan: undefined } as unknown as Parameters<typeof entitlementsOf>[0];

// Settings › Connected apps (convex/integrations.ts overview): a mix of every card state, with health and notices worked
// out by the same helpers the query uses. Invented accounts only.
const cards: Record<string, { state: "connected" | "in_progress" | "ready" | "not_set_up"; detail: string | null }> = {
  stripe: { state: "connected", detail: "Harbor Clean Co." },
  square: { state: "ready", detail: null },
  gmail: { state: "connected", detail: "office@harborclean.example.com" },
  "google-drive": { state: "ready", detail: null },
  "google-calendar": { state: "in_progress", detail: "owner@harborclean.example.com · choose what Selestial may use" },
  "google-business-profile": { state: "ready", detail: null },
  "google-ads": { state: "not_set_up", detail: null },
  "google-local-services-ads": { state: "not_set_up", detail: null },
  "google-sheets": { state: "ready", detail: null },
  "texting-number": { state: "connected", detail: "(312) 555-0142" },
  quo: { state: "ready", detail: null },
  highlevel: { state: "not_set_up", detail: null },
  "quickbooks-online": { state: "in_progress", detail: "Reconnect needed" },
};
const integrationsOverview = {
  publicApi: "https://api.example.com",
  live: Object.fromEntries(
    Object.entries(cards).map(([key, card]) => {
      const health = healthOf(card, key === "gmail" ? { failures: 0, lastSuccessAt: NOW - 4 * MIN } : undefined);
      return [key, { ...card, health, notice: noticeOf(key as IntegrationId, health), lastSuccessAt: key === "gmail" ? NOW - 4 * MIN : null }];
    }),
  ),
  requested: [{ integrationId: "xero", requestedAt: NOW - 3 * 24 * HOUR }],
};

// Sales › Pipeline (convex/pipeline.ts list): invented deals across every stage. Estimates are in cents.
// Each deal stands where the server's own rule puts it (convex/lib/sales/board.ts): `facts` is what happened to it.
const deal = (n: number, title: string, segment: DealFacts["segment"], stage: DealFacts["stage"], extra: Record<string, unknown> = {}, facts: Partial<DealFacts> = {}) => ({
  _id: id("opp", n), title, segment, stage, milestone: null, milestoneWords: null, customer: title.split(",")[0], owner: "Rae Owner",
  nextAction: null, nextActionAt: null, estimateCents: null, followUps: "on", source: "Website", draftId: null, agent: true, nextBy: null, updatedAt: NOW - n * HOUR,
  ...standing({ segment, stage, milestone: extra.milestone as DealFacts["milestone"], ...facts }), walkthroughAt: null, stillNeeded: [], ...extra,
});
const byPerson = { agent: false, owner: "Jo Park" };
const pipelineList = {
  opportunities: [
    deal(1, "Priya Shah, biweekly home clean", "residential", "quoting", { milestone: "quote_sent", milestoneWords: "Quote sent", estimateCents: 16400, nextAction: "Follow up if no reply", nextActionAt: NOW + 20 * HOUR, nextBy: "Sales" }),
    deal(2, "Northwind Offices, 3 floors", "office", "quoting", { milestone: "proposal_sent", milestoneWords: "Proposal sent", estimateCents: 420000, nextAction: "Call if no answer by Friday", nextActionAt: NOW + 96 * HOUR, ...byPerson }, { offer: "sent" }),
    deal(3, "Dana Reed, move-out clean", "residential", "qualifying", { nextAction: "Ask for square footage", nextActionAt: NOW + 2 * HOUR, nextBy: "Sales" }),
    deal(4, "Lakeview Dental Group, weekly", "commercial", "new", { source: "Phone", nextAction: "Call to qualify", nextActionAt: NOW - 3 * HOUR, agent: false }),
    deal(5, "Harbor Lofts unit 4B, turnovers", "str", "new", { source: "Referral", nextAction: "Reply with turnover checklist", nextActionAt: NOW + 6 * HOUR }),
    deal(6, "Marcus Reed, standard clean", "residential", "won", { milestoneWords: "Booked", estimateCents: 14000 }),
    deal(7, "Okafor household, deep clean", "residential", "won", { milestoneWords: "Booked", estimateCents: 26000 }),
    deal(8, "Elm Street duplex", "residential", "lost", { estimateCents: 18000, followUps: "paused" }),
    deal(9, "Riverside Church, hall and offices", "commercial", "qualifying", { walkthroughAt: NOW + 48 * HOUR, nextAction: "Bring the floor plan", ...byPerson }, { walkthrough: "open" }),
    deal(10, "Bluebird Daycare, nightly", "commercial", "quoting", { milestone: "pricing_pending", milestoneWords: "Pricing pending", estimateCents: 240000, nextAction: "Choose the price", nextActionAt: NOW + 24 * HOUR, ...byPerson }, { walkthrough: "done" }),
    deal(11, "Atlas Fitness, 5 nights", "commercial", "quoting", { milestone: "changes_requested", milestoneWords: "Changes requested", estimateCents: 310000, followUps: "paused", nextAction: "Send a version with 3 nights", nextActionAt: NOW + 24 * HOUR, ...byPerson }, { offer: "changes" }),
    deal(12, "Summit Law, 2 floors", "office", "quoting", { milestone: "agreement_pending", milestoneWords: "Agreement pending", estimateCents: 285000, nextAction: "Wait for their signature", ...byPerson }, { offer: "accepted" }),
    deal(13, "Harbor View HOA, lobby and gym", "commercial", "quoting", { milestone: "agreement_pending", milestoneWords: "Agreement signed", estimateCents: 190000, stillNeeded: ["access", "a first day"], nextAction: "Collect the fob", ...byPerson }, { offer: "accepted", signed: true }),
    deal(14, "Pine Street Clinic, weeknights", "commercial", "won", { milestoneWords: "Service started", estimateCents: 260000, ...byPerson }),
  ],
  last30: { quotes: 12, proposalsSent: 4, proposalsAccepted: 2, bookingsConfirmed: 9, bookingsWaiting: 3 },
};

// Dispatch › Board (convex/dispatchViews.ts jobRow): invented visits today, one in each state a dispatcher meets.
const job = (n: number, customer: string, serviceType: string, city: string, startHour: number, hours: number, group: string, crew: { name: string; role?: string; checkedIn?: boolean }[], extra: Record<string, unknown> = {}) => {
  const startsAt = NOW + (startHour - 9) * HOUR;
  const required = (extra.requiredCrew as number | undefined) ?? Math.max(crew.length, 1);
  return {
    jobId: id("job", n), customer, serviceType, postalCode: "60614", city, status: group === "in_progress" ? "in_progress" : group === "closed" ? "completed" : "scheduled",
    startsAt, endsAt: startsAt + hours * HOUR, arrivalEndsAt: startsAt + 30 * MIN, hardDeadlineAt: null, place: ["3 beds, 2 baths", "1,800 sq ft"],
    requiredCrew: required, acceptedCrew: crew.length, openPlaces: required - crew.length, offersOut: 0, hasLead: crew.some((row) => row.role === "lead"), group,
    pendingApprovalIds: [], coverage: [], completionReportedAt: null, task: null,
    crew: crew.map((row, k) => ({ assignmentId: id("asg", `${n}_${k}`), cleanerId: id("cleaner", row.name.split(" ")[0].toLowerCase()), name: row.name, role: row.role ?? null, payCents: 9000, checkedInAt: row.checkedIn ? startsAt + 5 * MIN : null, checkInHasPosition: row.checkedIn ? true : null, late: null, contactStage: null, completion: null })),
    offers: [], ended: [], ...extra,
  };
};
const boardJobs = [
  job(1, "Grace Chen", "Standard clean", "Chicago", 8, 2, "closed", [{ name: "Maria Lopez", role: "lead", checkedIn: true }], { status: "completed" }),
  job(2, "Lakeview Dental Group", "Office clean", "Chicago", 9, 3, "in_progress", [{ name: "Ana Silva", role: "lead", checkedIn: true }, { name: "Jo Park", checkedIn: true }]),
  job(3, "Hannah Morales", "Deep clean", "Evanston", 11, 4, "offers_out", [], { requiredCrew: 1, openPlaces: 1, offersOut: 1, offers: [{ assignmentId: "asg_3_o", cleanerId: "cleaner_grace", name: "Grace Kim", role: null, kind: "initial", offeredAt: NOW - 40 * MIN, respondBy: NOW + 2 * HOUR, payCents: 14000, text: { status: "delivered" } }] }),
  job(4, "Marcus Reed", "Standard clean", "Chicago", 13, 2, "fully_staffed", [{ name: "Jo Park", role: "lead" }]),
  job(5, "Northshore Rentals, Unit 4B", "Turnover clean", "Wilmette", 14, 2, "needs_staffing", [], { requiredCrew: 1, openPlaces: 1 }),
  job(6, "Okafor household", "Deep clean", "Skokie", 15, 3, "awaiting_approval", [{ name: "Ana Silva", role: "lead" }], { requiredCrew: 2, openPlaces: 1, pendingApprovalIds: ["appr_6"] }),
];
// Dispatch › Schedule (convex/dispatchViews.ts schedule): the same visits as lanes. Jo has two visits closer together than
// the company keeps, Grace's time is held by an unanswered offer, and Maria is off this afternoon.
const everyDay = (startMinute: number, endMinute: number, days = [1, 2, 3, 4, 5]) => days.map((weekday) => ({ weekday, startMinute, endMinute }));
const scheduleJobs = [
  ...boardJobs,
  job(7, "Priya Shah", "Standard clean", "Chicago", 11, 1.75, "fully_staffed", [{ name: "Jo Park", role: "lead" }]),
  job(8, "Bright Smiles Orthodontics and Pediatric Dentistry", "Office clean", "Evanston", 11.5, 2, "offers_out", [{ name: "Maria Lopez", role: "lead" }], { requiredCrew: 3, openPlaces: 2, offersOut: 1, offers: [{ assignmentId: "asg_8_o", cleanerId: "cleaner_grace", name: "Grace Kim", role: null, kind: "backup", offeredAt: NOW - 20 * MIN, respondBy: NOW + HOUR, payCents: 9000, text: { status: "delivered" } }] }),
];
const laneOf = (cleanerId: string, name: string, windows: unknown[], timeOff: { startsAt: number; endsAt: number }[] = []) => ({
  cleanerId, name, windows, timeOff,
  commitments: scheduleJobs.flatMap((row) => [
    ...row.crew.filter((member) => member.cleanerId === cleanerId).map((member) => ({ jobId: row.jobId, assignmentId: member.assignmentId, kind: "accepted", role: member.role, startsAt: row.startsAt, endsAt: row.endsAt })),
    ...(row.offers as { cleanerId: string; assignmentId: string; role: null }[]).filter((offer) => offer.cleanerId === cleanerId).map((offer) => ({ jobId: row.jobId, assignmentId: offer.assignmentId, kind: "offered", role: offer.role, startsAt: row.startsAt, endsAt: row.endsAt })),
  ]),
});
const dispatchSchedule = {
  timezone: "America/Chicago", travelBufferMinutes: 30, jobs: scheduleJobs, truncated: false, cleanersTruncated: false, total: { total: scheduleJobs.length, atLeast: false },
  cleaners: [
    laneOf("cleaner_ana", "Ana Silva", everyDay(8 * 60, 18 * 60)),
    laneOf("cleaner_grace", "Grace Kim", everyDay(10 * 60, 15 * 60)),
    laneOf("cleaner_jo", "Jo Park", everyDay(8 * 60, 16 * 60)),
    laneOf("cleaner_maria", "Maria Lopez", everyDay(8 * 60, 18 * 60), [{ startsAt: NOW + 5 * HOUR, endsAt: NOW + 9 * HOUR }]),
    laneOf("cleaner_theo", "Theodora Papadimitriou-Castellanos", []),
  ],
};

// My notifications and Activity history. Invented people and events, for layout only.
const myNotifications = {
  email: "owner@harbor.example",
  blocked: null,
  categories: preferenceView(null, "owner").map((category) => ({ ...category, text: smsOn(null, category.category), textable: SMS_CATEGORIES.includes(category.category) })),
  textQuiet: DEFAULT_SMS_QUIET,
  recent: [
    { id: "n1", event: "approval_needed", category: "approvals", subject: "Sales wants to send a quote to Dana Reed", status: "delivered", problem: null, complained: false, at: NOW - 2 * HOUR },
    { id: "n2", event: "dispatch_escalation", category: "escalations", subject: "Nobody has taken Thursday's 9:00 AM visit yet", status: "sent", problem: null, complained: false, at: NOW - 9 * HOUR },
    { id: "n3", event: "agent_acted", category: "activity", subject: "Retention sent a check-in to Sam Ortiz", status: "failed", problem: "The mailbox is full", complained: false, at: NOW - 30 * HOUR },
  ],
};
const activityRows = [
  { id: "a1", at: NOW - 1 * HOUR, type: "company.business_settings_changed", actor: "Avery Lane", actorKind: "member", text: "changed the service area to add Towson and Parkville.", described: true },
  { id: "a2", at: NOW - 3 * HOUR, type: "notifications.changed", actor: "Avery Lane", actorKind: "member", text: "turned off activity emails.", described: true },
  { id: "a3", at: NOW - 26 * HOUR, type: "agent.settings_changed", actor: "Dispatch", actorKind: "agent", text: "", described: false },
  { id: "a4", at: NOW - 50 * HOUR, type: "member.invited", actor: "Avery Lane", actorKind: "member", text: "invited Jordan Kim as a Manager.", described: true },
];

// Recruiter applicants: the same invented people as the Recruiter unit tests.
const applicant = (id: string, name: string, stage: string, extra: Record<string, unknown> = {}) => ({
  applicationId: id,
  applicantId: `p${id}`,
  name,
  role: "House Cleaner",
  roleSeen: "House Cleaner",
  roleStatus: "open",
  source: "indeed",
  stage,
  appliedAt: NOW - 2 * 24 * HOUR,
  contact: { status: "direct", words: "Email address given in the application.", address: `${name.split(" ")[0].toLowerCase()}@example.test`, bounced: false },
  completion: { invitedAt: NOW - 2 * 24 * HOUR, startedAt: NOW - 24 * HOUR, submittedAt: stage === "invited" ? null : NOW - 12 * HOUR },
  nextAction: { by: "recruiter", what: "Send a reminder if the form is not finished", dueAt: NOW + 24 * HOUR },
  withPerson: false,
  waitingOnReply: false,
  closure: null,
  detailsRemoved: false,
  ...extra,
});
const applicantRows = [
  applicant("a1", "Maria Lopez", "invited", { nextAction: { by: "applicant", what: "Finish the application form", dueAt: NOW + 24 * HOUR }, waitingOnReply: true }),
  applicant("a2", "Dana Cole", "screening", { withPerson: true, nextAction: { by: "owner", what: "Decide whether to interview", dueAt: NOW + 24 * HOUR } }),
  applicant("a3", "Lee Wong", "interview", { nextAction: { by: "recruiter", what: "Confirm the interview time" } }),
  applicant("a4", "Sam Ortiz with a much longer name than usual", "received", { contact: { status: "relay", words: "Only a job-board relay address so far.", address: "x@indeedemail.com", bounced: false } }),
  applicant("a5", "Ava Chen", "offer_sent"),
  applicant("a6", "Noah Kim", "onboarding_handoff"),
];

// Sales quotes and proposals. Invented customers and amounts, for layout only.
const quote = (id: string, customer: string, status: string, cents: number, service: string, cadence: string | null, daysAgo: number) => ({ _id: id, draftId: `d${id}`, customer, kind: cadence ? "recurring" : "one_time", status, totalCents: cents, firstCents: cadence ? cents + 9000 : null, service, cadence, expiresAt: NOW + (7 - daysAgo) * 24 * HOUR, createdAt: NOW - daysAgo * 24 * HOUR, by: "Jordan" });
const quotes = [
  quote("q1", "Dana Whitfield", "saved", 14000, "Standard clean", "Every 2 weeks", 1),
  quote("q2", "Marcus and Priya Okonkwo-Hernandez", "sent", 32000, "Deep clean", null, 2),
  quote("q3", "Lena Brooks", "awaiting_approval", 21000, "Move-out clean", null, 3),
  quote("q4", "Theo Grant", "accepted", 12000, "Standard clean", "Every week", 6),
  quote("q5", "Rosa Diaz", "expired", 18000, "Deep clean", null, 12),
  quote("q6", "Ivy Chen", "declined", 9500, "Standard clean", null, 15),
];
const proposals = [
  { _id: "pr1", title: "Nightly janitorial, two floors", customer: "Acme Offices", template: "office", sites: 1, version: 2, status: "sent", statusWords: "Sent", setupId: null, draftId: "dp1" },
  { _id: "pr2", title: "Turnover cleaning, 6 units", customer: "Harbor Stays", template: "str", sites: 6, version: 1, status: "changes_requested", statusWords: "Changes requested", setupId: null, draftId: "dp2" },
];

// Cleaners directory. Invented people, for layout only.
const cleaner = (id: string, name: string, status: string, state: string, extra: Record<string, unknown> = {}) => ({
  cleanerId: id,
  name,
  initials: name.split(" ").map((part) => part[0]).slice(0, 2).join(""),
  photoUrl: null,
  engagement: "employee",
  engagementWords: "Employee",
  subcontractor: null,
  status,
  statusWords: { onboarding: "Onboarding", ready: "Active", paused: "Paused" }[status] ?? status,
  readiness: { state, summary: state === "ready" ? "Ready for assignments" : "Not ready yet", nextStep: state === "onboarding" ? "Upload a photo ID" : null, blockers: state === "blocked" ? ["Background check", "Signed agreement", "Payout account"] : [], progress: { met: state === "ready" ? 6 : 3, total: 6 }, payoutReady: state === "ready" },
  stage: state === "onboarding" ? { key: "id", label: "Photo ID" } : null,
  serviceAreas: ["21201", "21211"],
  skills: ["Deep clean", "Move-out"],
  crews: [],
  week: "Mon–Fri",
  next: state === "ready" ? { jobId: `j${id}`, startsAt: NOW + 20 * HOUR, label: "Dana Reed · Standard clean" } : null,
  offersWaiting: 0,
  workingToday: state === "ready",
  attention: state === "blocked" ? 1 : 0,
  hasPhone: true,
  remindable: state === "onboarding" || state === "blocked",
  createdAt: NOW - 90 * 24 * HOUR,
  ...extra,
});
const cleanerRows = [
  cleaner("k1", "Ana Ruiz", "ready", "ready", { crews: [{ crewId: "cr1", name: "North team", role: "lead", kind: "permanent" }] }),
  cleaner("k2", "Bea Thompson-Okafor", "ready", "ready", { offersWaiting: 2, week: "Mon, Wed, Fri" }),
  cleaner("k3", "Chris Lee", "onboarding", "onboarding", { week: "No weekly hours yet" }),
  cleaner("k4", "Dee Morgan", "ready", "blocked", { engagement: "contractor", engagementWords: "Independent contractor" }),
  cleaner("k5", "Eli Park", "paused", "not_active"),
  cleaner("k6", "Jo Park", "ready", "ready", { workingToday: false, attention: 1 }),
  cleaner("k7", "Lena Voss", "ready", "ready", { next: null, workingToday: false }),
  cleaner("k8", "Mia Kerr", "ready", "ready", { next: null, workingToday: false, week: "Every day" }),
  cleaner("k9", "Rosa Mendez", "ready", "ready", { engagement: "contractor", engagementWords: "Independent contractor", workingToday: false }),
];
const tile = (count: number, definition: string) => ({ count, definition });
const cleanerDirectory = {
  overview: { total: 9, ready: tile(6, "Ready for assignments today."), onboarding: tile(1, "Still finishing onboarding."), attention: tile(1, "Something needs you."), working: tile(2, "Have a visit today.") },
  attention: [{ id: "at1", cleanerId: "k4", cleanerName: "Dee Morgan", kind: "missing_requirements", severity: "decide", title: "Dee Morgan can't take visits yet", detail: "Background check, signed agreement and payout account are missing.", section: "onboarding", evidence: [{ label: "Background check", requirementKey: "background" }] }],
  rows: cleanerRows,
  filters: { stages: [{ key: "id", label: "Photo ID" }], crews: [{ id: "cr1", name: "North team" }], areas: ["21201", "21211"], skills: ["Deep clean", "Move-out"], subcontractors: [] },
  capped: false,
};

/** One person's week on the board: "9-13" is a visit, "?9-13" an offer, "free", "away", "off", or "!9-13" a clash. */
const boardWeek = (id: string, plan: string[]) => {
  const row = cleanerRows.find((entry) => entry.cleanerId === id)!;
  return {
    cleanerId: id,
    name: row.name,
    initials: row.initials,
    photoUrl: null,
    ready: row.readiness.state === "ready",
    days: plan.map((word, index) => {
      const start = NOW - 9 * HOUR + index * 24 * HOUR;
      const span = /^([!?]?)(\d+)-(\d+)$/.exec(word);
      const visit = span ? { jobId: `j${id}${index}`, startsAt: start + Number(span[2]) * HOUR, endsAt: start + Number(span[3]) * HOUR, status: span[1] === "?" ? "offered" : "accepted" } : null;
      return {
        state: span ? { "": "working", "?": "asked", "!": "clash" }[span[1]] : word,
        visits: visit ? [visit] : [],
        open: word === "free" ? [{ startsAt: start + 8 * HOUR, endsAt: start + 17 * HOUR }] : [],
        clash: span?.[1] === "!" ? { jobId: visit!.jobId, startsAt: visit!.startsAt, endsAt: visit!.endsAt, label: "Office clean for Lakeview Dental, Thursday 9:00 AM", reason: "overlaps another accepted job (Deep clean for Priya Shah, Thursday 11:15 AM)" } : null,
      };
    }),
  };
};
const cleanerWeek = {
  days: Array.from({ length: 7 }, (_, index) => NOW - 9 * HOUR + index * 24 * HOUR),
  rows: [
    boardWeek("k1", ["off", "9-13", "free", "9-13", "free", "off", "off"]),
    boardWeek("k2", ["10-14", "10-14", "?9-13", "free", "free", "off", "off"]),
    boardWeek("k4", ["free", "free", "free", "free", "free", "off", "off"]),
    boardWeek("k6", ["free", "free", "9-13", "!9-12", "free", "off", "off"]),
    boardWeek("k7", ["13-17", "free", "13-17", "free", "13-17", "off", "off"]),
    boardWeek("k8", ["free", "free", "free", "free", "free", "free", "free"]),
    boardWeek("k9", ["away", "away", "13-17", "13-17", "free", "13-17", "off"]),
  ],
  capped: false,
};
const cleanerFree = cleanerRows.map((row) => ({ cleanerId: row.cleanerId, available: ["k2", "k7", "k8"].includes(row.cleanerId), reason: ["k2", "k7", "k8"].includes(row.cleanerId) ? null : row.status === "ready" ? "already has work then" : "is not active" }));

// Cleaners › Onboarding: one person at each point a manager can meet them.
const STEP_TITLES = ["Your details", "Photo ID", "Agreement", "Background check", "How you get paid", "Before your first job"];
const onboardingRow = (id: string, name: string, group: string, states: string[], extra: Record<string, unknown> = {}) => {
  const done = states.filter((state) => state === "done").length;
  const at = states.findIndex((state) => state !== "done");
  return { cleanerId: id, name, engagement: "Independent contractor", status: "onboarding", group, progress: { done, total: states.length }, steps: states.map((state, index) => ({ id: `s${index}`, title: STEP_TITLES[index], state })), nextStep: at < 0 ? null : STEP_TITLES[at], reason: group === "office_review" ? "They finished it; a person checks it before it counts." : group === "complete" ? "Every step is done. Make the engagement active when you're ready." : "They complete it from their link.", officeTasks: [], lastActivity: NOW - 26 * HOUR, issues: { allWork: at < 0 ? [] : [STEP_TITLES[at]], service: [], payOnly: states[4] === "done" ? [] : ["How you get paid"] }, eligibleForWork: at < 0, remindable: group === "cleaner_action" || group === "changes_requested", ...extra };
};
const onboardingRows = [
  onboardingRow("o1", "Dee Morgan", "office_review", ["done", "done", "done", "office_review", "todo", "todo"]),
  onboardingRow("o2", "Theo James", "complete", ["done", "done", "done", "done", "done", "done"]),
  onboardingRow("o3", "Chris Lee", "cleaner_action", ["done", "todo", "todo", "todo", "todo", "todo"], { officeTasks: ["Review and sign your agreement"] }),
  onboardingRow("o4", "Priya Nair", "changes_requested", ["done", "needs_changes", "done", "todo", "todo", "todo"], { reason: "The photo is too dark to read. Please take it again." }),
  onboardingRow("o5", "Sam Ortiz", "cleaner_action", ["todo", "todo", "todo", "todo", "todo", "todo"]),
];
const onboardingGroups = [["office_review", "Office review", "Something they sent is waiting for a person."], ["changes_requested", "Changes requested", "The office sent a step back."], ["cleaner_action", "Cleaner action", "Steps the cleaner completes from their link."], ["complete", "Complete", "Every step is done."]].map(([group, title, body]) => ({ group, title, body, count: onboardingRows.filter((row) => row.group === group).length }));

// Calendar: one Monday in Chicago. Invented visits, interviews and a deadline, for layout only.
const at = (hour: number, minute = 0) => NOW + (hour - 9) * HOUR + minute * 60_000;
const calVisit = (key: string, title: string, detail: string, start: number, hours: number, status: string, statusLabel: string, people: { id: string; name: string; state: "accepted" | "offered" | "assigned" | "away" }[], extra: Record<string, unknown> = {}) => ({
  key,
  source: { table: "jobs", id: key },
  kind: "visit",
  layer: "jobs",
  timing: "appointment",
  title,
  detail,
  startsAt: start,
  endsAt: start + hours * HOUR,
  allDay: null,
  arrivalEndsAt: null,
  timezone: "America/Chicago",
  status,
  statusLabel,
  resources: people.map((person) => ({ kind: "cleaner", ...person })),
  customerId: `c-${key}`,
  customerName: title,
  propertyId: `p-${key}`,
  agent: null,
  problems: [],
  href: null,
  googleChange: null,
  version: 1,
  ...extra,
});
const ana = { id: "k1", name: "Ana Ruiz", state: "accepted" as const };
const bea = { id: "k2", name: "Bea Thompson-Okafor", state: "accepted" as const };
const calendarItems = [
  calVisit("v1", "Dana Reed", "Standard clean · Roland Park", at(8), 2.5, "in_progress", "In progress", [ana]),
  calVisit("v2", "Marcus and Priya Okonkwo-Hernandez", "Deep clean · Hampden", at(9, 30), 3, "fully_staffed", "Fully staffed", [bea, { id: "k6", name: "Cam Diaz", state: "accepted" }]),
  calVisit("v3", "Theo Grant", "Recurring visit · Mount Vernon", at(11), 2, "offer_sent", "Offer sent", [{ id: "k3", name: "Chris Lee", state: "offered" }], { agent: "dispatch" }),
  calVisit("v4", "Harbor Stays unit 4B", "Turnover · Fells Point", at(13), 1.5, "booked", "Booked · nobody assigned", [], { problems: ["Nobody is assigned and the visit starts in 4 hours."] }),
  calVisit("v5", "Lena Brooks", "Move-out clean · Canton", at(14), 3, "fully_staffed", "Fully staffed", [ana]),
  calVisit("v6", "Rosa Diaz", "Standard clean · Federal Hill", at(10) + 24 * HOUR, 2, "fully_staffed", "Fully staffed", [bea]),
  calVisit("v7", "Ivy Chen", "Deep clean · Remington", at(13) + 2 * 24 * HOUR, 3, "partly_staffed", "Partly staffed", [ana]),
  { ...calVisit("i1", "Interview: Maria Lopez", "House Cleaner · video call", at(15, 30), 0.5, "scheduled", "Scheduled", []), source: { table: "interviews", id: "i1" }, kind: "interview", layer: "hiring", resources: [], customerId: null, customerName: null, propertyId: null, agent: "recruiter" },
  // The Owner's own Google calendars, shown beside the work (convex/calendar.ts external).
  ...([
    ["g1", "Supplier call: Eco Clean", "Harbor Clean", at(10) + 3 * 24 * HOUR, 1, null],
    ["g2", "School recital", "Family", at(17) + 24 * HOUR, 1.5, null],
    ["g3", "Busy", "Family", at(12) + 4 * 24 * HOUR, 1, null],
    ["g4", "Trade show, Austin", "Harbor Clean", at(0) + 4 * 24 * HOUR, 24, "2026-12-18"],
  ] as const).map(([id, title, on, start, hours, allDay]) => ({ ...calVisit(id, title, on, start, hours, "google", "In Google Calendar", []), key: `googleEvents:${id}`, source: { table: "googleEvents", id }, kind: "external_event", layer: "external", allDay, customerId: null, customerName: null, propertyId: null, href: title === "Busy" ? null : "https://www.google.com/calendar/event?eid=1" })),
];
const calendarRange = {
  timezone: "America/Chicago",
  role: "owner",
  layers: ["jobs", "hiring", "sales", "quality", "availability", "business", "deadlines", "external"],
  shown: ["jobs", "hiring", "sales", "quality", "availability", "business", "deadlines"],
  items: calendarItems,
  resources: {
    cleaners: [ana, bea, { id: "k3", name: "Chris Lee" }, { id: "k6", name: "Cam Diaz" }].map((person) => ({ id: person.id, name: person.name, windows: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 17 * 60 })) })),
    cleanersLimited: false,
    crews: [],
    members: [],
  },
  limits: [],
  external: { state: "connected", email: "owner@harborclean.example.com", problem: null, fetchedAt: at(8), calendars: [{ label: "Harbor Clean", problem: null }, { label: "Family", problem: null }], covers: { from: at(0) - 31 * 24 * HOUR, to: at(0) + 92 * 24 * HOUR } },
  waiting: { googleChanges: [], interviews: [], corrections: [] },
  bufferMinutes: 30,
  asOf: NOW,
};

// Finance overview: invented invoices and payments for layout only. No provider was called.
const WEEK = 7 * 24 * HOUR;
const financeOverview = {
  period: { id: "this_month", label: "December 2026", from: NOW - 13 * 24 * HOUR, to: NOW },
  metrics: {
    collected: { cents: 1_284_000, count: 41, feesCents: 37_600, feesMissing: 0 },
    refunded: { cents: 12_000, count: 1 },
    invoiced: { cents: 1_452_000, count: 47 },
    outstanding: { cents: 318_500, count: 9, processingCents: 24_000 },
    overdue: { cents: 96_000, count: 3 },
  },
  trend: [8, 7, 6, 5, 4, 3, 2, 1].map((back, index) => ({ from: NOW - back * WEEK, label: new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(NOW - back * WEEK)), collectedCents: [210000, 248000, 196000, 272000, 301000, 288000, 254000, 319000][index], invoicedCents: [236000, 251000, 228000, 290000, 312000, 296000, 281000, 334000][index] })),
  upcoming: [
    { id: "iv1", invoiceId: "iv1", number: "INV-1042", invoiceNumber: "INV-1042", customer: "Dana Reed", requestedCents: 14000, amountCents: 14000, dueAt: NOW + 2 * 24 * HOUR, stateWords: "Sent" },
    { id: "iv2", invoiceId: "iv2", number: "INV-1043", invoiceNumber: "INV-1043", customer: "Acme Offices", requestedCents: 186000, amountCents: 186000, dueAt: NOW + 6 * 24 * HOUR, stateWords: "Sent" },
  ],
  teamPay: { reviewCents: 84_000, reviewCount: 12, reviewMissing: 0, approvedUnpaidCents: 126_000, approvedCount: 18, startedCents: 0, paidInPeriodCents: 412_000, paidInPeriodCount: 9 },
  expenses: { spentCents: 64_300, spentCount: 14, reviewCount: 2, owedBackCents: 8_900 },
  findings: [],
  activity: [
    { id: "ac1", invoiceId: "iv3", title: "Payment received", customer: "Theo Grant", amountCents: 12000, at: NOW - 2 * HOUR, by: "Card" },
    { id: "ac2", invoiceId: "iv4", title: "Invoice sent", customer: "Lena Brooks", amountCents: 21000, at: NOW - 5 * HOUR, by: "Jordan" },
  ],
  stripe: { testMode: false },
  checkedAt: NOW,
  hasInvoices: true,
};

// Recruiter interviews: invented applicants, for layout only.
const interview = (id: string, applicant: string, status: string, startsAt: number | null, extra: Record<string, unknown> = {}) => ({ interviewId: id, applicationId: `a-${id}`, applicant, status, startsAt, endsAt: startsAt === null ? null : startsAt + 30 * 60_000, interviewer: startsAt === null ? null : "Avery Lane", how: startsAt === null ? null : "Phone", reschedules: 0, reminderQueuedAt: null, feedback: null, inCalendar: false, ...extra });
const interviewBoard = {
  interviews: [
    interview("i1", "Lee Wong", "confirmed", NOW + 3 * HOUR),
    interview("i2", "Maria Lopez", "confirmed", NOW + 27 * HOUR, { how: "Video call", inCalendar: true }),
    interview("i3", "Dana Cole", "awaiting_slots", null),
    interview("i4", "Sam Ortiz with a much longer name than usual", "proposed", NOW + 50 * HOUR, { reschedules: 1 }),
  ],
  slots: [
    { slotId: "sl1", interviewerId: "m1", startsAt: NOW + 48 * HOUR, endsAt: NOW + 48 * HOUR + 30 * 60_000, status: "open" },
    { slotId: "sl2", interviewerId: "m1", startsAt: NOW + 49 * HOUR, endsAt: NOW + 49 * HOUR + 30 * 60_000, status: "open" },
  ],
  offerable: 2,
  calendar: null,
  timezone: "America/Chicago",
};

export const answers: Record<string, unknown> = {
  "interviews:board": interviewBoard,
  "members:list": [{ id: "m1", name: "Avery Lane", email: "avery@harbor.example", role: "owner", status: "active" }],
  "finance:overview": financeOverview,
  "financeMessages:queue": { waiting: [], recent: [], remindersOn: true, checkedAt: NOW },
  "calendar:range": calendarRange,
  "google:status": {
    canManage: true,
    ready: true,
    resources: [],
    tools: ["drive", "sheets", "calendar", "business_profile", "ads", "conversions"].map((feature) => ({
      feature,
      label: feature === "calendar" ? "Google Calendar" : feature,
      does: "",
      connection: feature === "calendar" ? { id: "gc1", email: "owner@harborclean.example.com", status: "connected", problem: null, connectedAt: at(8), lastRefreshAt: at(8) } : null,
      granted: feature === "calendar",
      missing: [],
      resources: feature !== "calendar" ? [] : ([["r1", "calendar_show", "owner@harborclean.example.com", "Harbor Clean"], ["r2", "calendar_show", "family", "Family"], ["r3", "calendar_busy", "owner@harborclean.example.com", "Harbor Clean"], ["r4", "calendar_sync", "visits", "Visits"]] as const).map(([id, kind, externalId, label]) => ({ id, kind, externalId, label, purpose: null, detail: null, access: "verified", accessNote: null, verifiedAt: at(8) })),
    })),
  },
  "google:choices": { items: [["owner@harborclean.example.com", "Harbor Clean", "owner · primary"], ["family", "Family", "owner"], ["visits", "Visits", "owner"], ["holidays", "Holidays in United States", "reader"]].map(([id, label, detail]) => ({ id, label, detail })), problem: null, fetchedAt: at(8), scope: null },
  "googleCalendar:busy": [],
  "googleCalendar:changed": [],
  "googleCalendar:overBusy": [],
  "workforce:directory": cleanerDirectory,
  "workforce:week": cleanerWeek,
  "workforce:availableIn": cleanerFree,
  "onboardingQueue:queue": { rows: onboardingRows, groups: onboardingGroups, active: 4, capped: false, mayRemind: true },
  "sales:quotes": quotes,
  "sales:drafts": [],
  "proposals:list": proposals,
  "applications:list": applicantRows,
  // A company that doesn't screen by rules: the page lists the newest at each step (convex/applicantSearch.ts state).
  "applicantSearch:state": { offered: false, ready: false, built: 0 },
  "recruiter:staffingRequests": [
    { taskId: "task_urgent", kind: "urgent_hire", title: "Urgent hire: nobody can cover Tuesday’s deep clean", what: "Everyone who works in 78701 is booked or said no.", dueAt: NOW + 5 * HOUR, about: null },
    { taskId: "task_gap", kind: "staffing_gap", title: "Staffing gap: Friday mornings", what: "Three weekly visits have one cleaner between them.", dueAt: NOW - 2 * HOUR, about: null },
  ],
  "recruiter:urgentRequest": {
    title: "Urgent hire: nobody can cover Tuesday’s deep clean", kind: "urgent_hire", status: "needs_decision", what: "Everyone who works in 78701 is booked or said no.", dueAt: NOW + 5 * HOUR, postalCode: "78701",
    outreach: { a3: "pending", a5: "approved" },
    candidates: [
      { applicationId: "a5", name: "Ava Chen", role: "House Cleaner", stage: "offer_sent", coversArea: true, qualificationGaps: [], readinessGaps: ["Not hired: the application is at \"offer sent\". A person's decision, an approved offer and its acceptance come first."] },
      { applicationId: "a3", name: "Lee Wong", role: "House Cleaner", stage: "interview", coversArea: false, qualificationGaps: [], readinessGaps: ["Not hired: the application is at \"interview\". A person's decision, an approved offer and its acceptance come first."] },
      { applicationId: "a4", name: "Sam Ortiz with a much longer name than usual", role: "House Cleaner", stage: "invited", coversArea: null, qualificationGaps: ["Has not submitted the application."], readinessGaps: ["Not hired: the application is at \"invited\". A person's decision, an approved offer and its acceptance come first."] },
    ],
  },
  // Dana, who is waiting on the owner: what Recruiter's panel at the top of Applicants reads about them.
  "applications:get": { ...applicantRows[0], conversation: [], attachments: [], interviews: [], offers: [], decisions: [], form: null, handoff: null, remindersSent: 0, contactEvidence: "Applied on the company's form", screening: { recommendation: "advance", summary: { experience: "Three years cleaning homes, two with a local company", availability: "Weekday mornings", concerns: [], suggestedNextStep: "Invite to an interview" }, results: [], missing: [], contradictions: [] }, facts: [], applicant: { location: "Skokie" } },
  "notifications:mine": myNotifications,
  "settings:activity": activityRows,
  // Ids as long as a real one: a shorter one is not a link to a record (src/lib/app/record-link.ts).
  "dispatchViews:boardPage": scheduleJobs.map((row, n) => ({ ...row, jobId: `visit${String(n + 1).padStart(27, "0")}` })),
  "dispatchViews:board": { groups: [], jobs: boardJobs, truncated: false, total: { total: boardJobs.length, atLeast: false } },
  "dispatchViews:schedule": dispatchSchedule,
  "dispatchViews:rangeTotal": { total: scheduleJobs.length, atLeast: false },
  "pipeline:list": pipelineList,
  // Chat (convex/chat.ts): a new chat with no history. Every listed model is shown as available.
  "chat:resolveContext": [],
  // First questions, as convex/lib/chat/openers.ts writes them from this made-up company's records.
  "chat:openers": ["Walk me through the 3 approvals waiting on me.", "Who can cover Lena Ortiz's visit tomorrow at 9:00 AM?", "What's happening with Priya Raman's overdue invoice?", "Draft a follow-up to Tom Becker on the quote we sent 6 days ago."],
  "chatHistory:assistant": { available: true, why: null, fix: null },
  "chatHistory:list": { rows: [], cursor: null },
  "chatHistory:pinned": [],
  "chatHistory:updates": [],
  "chat:models": { defaultKey: DEFAULT_CHAT_MODEL, options: CHAT_MODELS.map((option) => ({ key: option.key, label: option.label, maker: option.maker, makerName: MAKER_NAMES[option.maker], cost: option.cost, bestFor: option.bestFor, available: true, why: null })) },
  "chat:usage": { month: "2026-12", plan: "full", answers: 12, cap: 500, tokens: 48_000, resetsAt: Date.UTC(2027, 0, 1) },
  "knowledgeBase:workspace": { started: true, collections: [], archivedCollections: [], approved: 14, total: 16, needsReview: 2, blocking: 0, canApprove: true, canManageSources: true, role: "owner", readers: [], kinds: [], accessLevels: [] },
  "integrations:overview": integrationsOverview,
  // Settings › Assistants: made-up access and activity.
  "mcpAccess:overview": {
    address: "https://app.selestial.io/api/mcp",
    blocked: null,
    signIn: false,
    managersAllowed: false,
    idleDays: 90,
    stoppedAt: null,
    choices: [
      { scope: "objectives:read", words: "See your objectives and how each is going", writes: false },
      { scope: "capacity:read", words: "See open and booked cleaner time for the next two weeks", writes: false },
      { scope: "objectives:draft", words: "Save a draft objective for you to review. It can't start one", writes: true },
    ],
    access: [
      { id: "mcp1", kind: "token", yours: true, name: "Claude Code on my laptop", person: "Avery Lane", scopes: [{ scope: "objectives:read", words: "See your objectives and how each is going" }, { scope: "capacity:read", words: "See open and booked cleaner time for the next two weeks" }], state: "active", createdAt: NOW - 200 * HOUR, expiresAt: NOW + 500 * HOUR, revokedAt: null, lastUsedAt: NOW - 2 * HOUR },
      { id: "mcp2", kind: "token", yours: true, name: "Planning helper", person: "Avery Lane", scopes: [{ scope: "objectives:read", words: "See your objectives and how each is going" }, { scope: "objectives:draft", words: "Save a draft objective for you to review. It can't start one" }], state: "active", createdAt: NOW - 650 * HOUR, expiresAt: NOW + 40 * HOUR, revokedAt: null, lastUsedAt: null },
      { id: "mcp0", kind: "connection", yours: false, name: "Claude", person: "Marcus Hill", scopes: [{ scope: "objectives:read", words: "See your objectives and how each is going" }], state: "active", createdAt: NOW - 20 * HOUR, expiresAt: null, revokedAt: null, lastUsedAt: NOW - 3 * HOUR },
      { id: "mcp3", kind: "token", yours: true, name: "Old laptop", person: "Avery Lane", scopes: [{ scope: "objectives:read", words: "See your objectives and how each is going" }], state: "revoked", createdAt: NOW - 900 * HOUR, expiresAt: NOW + 100 * HOUR, revokedAt: NOW - 100 * HOUR, lastUsedAt: null },
    ],
    activity: [
      { id: "call1", at: NOW - 2 * HOUR, name: "Claude Code on my laptop", operation: "objective_progress", allowed: true, why: null },
      { id: "call2", at: NOW - 2.1 * HOUR, name: "Claude Code on my laptop", operation: "draft_objective", allowed: false, why: "Not part of its access" },
      { id: "call3", at: NOW - 90 * HOUR, name: "Old laptop", operation: "connect", allowed: false, why: "Access was revoked" },
    ],
    logDays: 30,
  },
  "overview:team": { departments },
  "agentChat:agents": departments.flatMap((department) => department.agents).map((agent) => ({ agent: agent.agent, name: agent.name, responsibility: RESPONSIBILITY[agent.agent], available: true, activity: agent.state === "needs_you" ? "waiting" : "idle", why: null, unread: agent.agent === "sales", feedId: null, feedPreview: null })),
  "agentReadiness:forAgent": null,
  "agentOutcomes:recent": [
    { id: "outcome_1", workflow: "cover", label: "Covering a visit", agent: "dispatch", state: "awaiting_evidence", open: true, summary: "Offered Thursday’s deep clean to Maria Lopez", attempts: 1, actionAt: NOW - 14 * MIN, outcome: null, windowEndsAt: NOW + 20 * HOUR, updatedAt: NOW - 14 * MIN },
    { id: "outcome_2", workflow: "cover", label: "Covering a visit", agent: "dispatch", state: "verified", open: false, summary: "Grace Kim accepted Tuesday’s standard clean", attempts: 1, actionAt: NOW - 95 * MIN, outcome: { kind: "accepted", at: NOW - 92 * MIN, attribution: "direct" }, windowEndsAt: NOW - HOUR, updatedAt: NOW - 92 * MIN },
  ],
  "overview:today": {
    lastChangeAt: NOW - 8 * MIN,
    briefing: [
      { text: "Six visits are on today’s schedule; one still needs a cleaner.", certainty: "confirmed", link: { kind: "view", view: "schedule_today" } },
      { text: "Sales is waiting on two quotes sent last week.", certainty: "confirmed", link: null },
    ],
    indicators: {
      jobs: { total: 6, completed: 1, inProgress: 2, upcoming: 3 },
      coverage: { needing: 6, accepted: 5, awaiting: 1, partly: 0, uncovered: 0 },
      decisions: { count: decisions.length, nextDeadline: NOW + 3 * HOUR },
      payments: { state: "not_set_up" },
    },
  },
  "overview:decisions": decisions,
  // The first decision's own record, as details.get answers it.
  "details:get": {
    ref: decisions[0].ref,
    title: decisions[0].title,
    subtitle: "Dispatch · Operations",
    responsible: { label: "You. The agent is waiting for a decision.", agent: null },
    status: { label: "Needs your decision", tone: "attention" },
    situation: [decisions[0].situation],
    context: [...decisions[0].context, { label: "Cleaner", value: "Grace Kim", ref: null }, { label: "Time to answer", value: "120 minutes", ref: null }],
    next: { action: decisions[0].authorizes, when: decisions[0].deadline, ifFails: decisions[0].ifWaiting },
    history: [event(91, 6, "dispatch", "Dispatch", "asked to offer the visit to Grace Kim.", null), event(92, 9, null, "Maria Lopez", "declined Thursday’s visit.", null)],
    job: null,
    approval: { status: "pending", canDecide: true, carriesOut: true, note: null, authorizes: decisions[0].authorizes, ifWaiting: decisions[0].ifWaiting, jobId: null, reasons: { skip: [{ code: "not_now", label: "Not now" }], change: [{ code: "someone_else", label: "Ask someone else" }] }, email: null, runtime: null },
    task: null,
  },
  "overview:decisionCount": decisions.length,
  "overview:schedule": {
    visits: [
      visit(1, -1, "Grace Chen", "Chicago", "Standard clean", "completed", "Maria Lopez", ["Maria Lopez"]),
      visit(2, 0, "Lakeview Dental Group", "Chicago", "Office clean", "in_progress", "Ana Silva", ["Ana Silva", "Jo Park"], 2),
      visit(3, 2, "Hannah Morales", "Evanston", "Deep clean", "awaiting_acceptance", "Grace Kim", []),
      visit(4, 4, "Marcus Reed", "Chicago", "Standard clean", "accepted", "Jo Park", ["Jo Park"]),
    ],
    dayStarts: [NOW - 15 * HOUR + 6 * HOUR],
  },
  "details:activity": activity,
  // Last night, as Home's header draws it on a morning after the agents worked (components/art/night.tsx).
  "overview:night": {
    from: NOW - 15 * HOUR,
    to: NOW - 2 * HOUR,
    events: [
      ["sales", "Sales", 14 * 60 + 20, "answered two new leads"],
      ["dispatch", "Dispatch", 11 * 60 + 48, "covered Friday’s visit at Lakeview Dental Group"],
      ["marketing", "Marketing", 10 * 60, "finished next week’s campaign draft"],
      ["recruiter", "Recruiter", 2 * 60 + 40, "booked an interview with Grace Kim"],
    ].map(([agent, label, minutes, text], n) => ({ id: id("event", 90 + n), at: NOW - (minutes as number) * MIN, type: "visual", actor: { kind: "agent", label, agent }, text, described: true, ref: { kind: "task", id: id("task", agent as string) } })),
  },
  "overview:week": {
    measures: [
      { key: "visits", label: "Visits completed", why: "", state: "measured", kind: "count", value: 38, previous: 34, limitation: null },
      { key: "revenue", label: "Completed revenue", why: "", state: "measured", kind: "cents", value: 612400, previous: 588000, limitation: null },
      { key: "leads", label: "New leads", why: "", state: "measured", kind: "count", value: 11, previous: 14, limitation: null },
      { key: "reviews", label: "Five-star reviews", why: "", state: "not_set_up", kind: "count", value: null, previous: null, limitation: null },
    ],
  },
  "billing:planScope": { recruiterOnly: false },
  // Home's "agents working" section: no batch of first tasks has run, so an Owner sees the card that starts one.
  // Without an answer the section stayed on its loading skeleton in every Home capture.
  "activation:current": { activation: null, focus: null },
  "billing:entitlements": entitlementsOf(company),
  "overview:sidebar": {
    decisions: decisions.length,
    dispatch: { paused: false, withYou: 1, inProgress: 2, waiting: 1, unfilled: 1, unfilledWithinDay: 0, awaitingAnswer: 1 },
    sales: { paused: false, withYou: 1, running: 0, waiting: 2 },
    retention: { paused: false, serious: 0, withYou: 0, overdue: 0, underway: 1, waiting: 0 },
    quality: { paused: false, serious: 0, withYou: 0, overdue: 0, underway: 1, waiting: 0 },
    care: { paused: false, urgent: 0, withYou: 0, overdue: 0, underway: 0, waiting: 0 },
  },
  "supportRequests:overview": { attention: 0 },
  "clients:overview": {
    counts: { all: 128, residential: 96, residential_recurring: 71, residential_one_time: 25, commercial: 22, office: 9, str: 10, prospects: 14, archived: 31 },
    cap: 999,
    attention: [
      { kind: "followup", label: "Needs follow-up", detail: "An open Sales or Retention task about the client.", count: 5 },
      { kind: "setup", label: "Awaiting service setup", detail: "An active client with no property or plan.", count: 3 },
      { kind: "schedule", label: "Schedule exceptions", detail: "A visit in the next 14 days without its full crew.", count: 2 },
      { kind: "issues", label: "Open service issues", detail: "An open quality review or care task.", count: 0 },
    ],
    owners: [{ id: "member_1", name: "Rae Owner" }, { id: "member_2", name: "Sam Office" }],
    needsPrepare: false,
    role: "owner",
    canManage: true,
  },
  "clients:directory": clients,
  "clients:find": [],
  'clients:find#{"companyId":"company_visual","q":"dan"}': [
    { customerId: "customer_dana", name: "Dana Lee", relationship: "active", archived: false },
    { customerId: "customer_danforth", name: "Danforth Dental Group and Orthodontics", relationship: "prospect", archived: false },
  ],
};

/** One Dispatch run part-way through, as agentRuntime.run answers it: two steps recorded, still running. */
const runStep = (index: number, minutes: number, step: Record<string, unknown>) => ({ index, text: null, tool: null, action: null, risk: null, decision: null, level: null, why: null, input: null, output: null, approvalId: null, costDollars: null, at: NOW - minutes * MIN, words: null, ...step });
export const runSteps = [
  runStep(0, 6, { kind: "model", text: "Maria can't make Thursday's deep clean at 418 Alder Street. I'll look for a free cleaner that morning." }),
  runStep(1, 5, { kind: "tool", tool: "dispatch.find_cover", decision: "read", level: "execute", words: { title: "Looked for cover on Thursday morning", detail: "Two cleaners are free from 8:00 AM: Ana Silva and Jo Park.", inputFacts: [{ label: "Visit", value: "Deep clean, 418 Alder Street" }, { label: "Starts", value: "Thu, Dec 17 at 9:00 AM" }], resultFacts: [{ label: "Free", value: "Ana Silva, Jo Park" }, { label: "Asked", value: "7 cleaners’ calendars" }] } }),
];
export const nextRunStep = runStep(2, 0, { kind: "tool", tool: "dispatch.offer_visit", decision: "proposed", level: "propose", approvalId: "approval_1", words: { title: "Asked to offer the visit to Ana Silva", detail: "Waiting for your approval", inputFacts: [{ label: "Cleaner", value: "Ana Silva" }, { label: "Message", value: "Can you take Thursday’s deep clean at 9:00 AM?" }], resultFacts: [] } });
Object.assign(answers, {
  "agentRuntime:run": { runId: "run_1", agent: "dispatch", trigger: { kind: "event", name: "assignment.declined" }, goal: "Find cover for Thursday's deep clean at 418 Alder Street after Maria declined.", status: "running", turns: 1, costDollars: 0.03, result: null, error: null, waitingOn: [], createdAt: NOW - 6 * MIN, finishedAt: null, inputTokens: 5210, outputTokens: 640, model: null, steps: runSteps } as unknown,
});

/**
 * The plan screens (locked agent pages, the upgrade dialog, the read-only view and Staff › Effective access), from the
 * same entitlement rules the server answers with: Launch is public, Operate is public, Expand is on a waitlist.
 */
const RELEASES = { essentials: "public", operate: "public", expand: "waitlist", enterprise: "waitlist" } as const;
const launch = { plan: "essentials" } as unknown as Parameters<typeof entitlementsOf>[0];
const operate = { plan: "operate" } as unknown as Parameters<typeof entitlementsOf>[0];
export const planScreens = {
  launch: entitlementsOf(launch, {}, { releases: RELEASES }),
  operate: entitlementsOf(operate, {}, { releases: RELEASES }),
  needsPlan: entitlementsOf(company, {}, { releases: RELEASES, noPlan: "needs_plan" }),
};

const accessRow = (agent: string, name: string, state: string, reason: string, target: string | null = null) => ({ agent, name, state, executable: state === "included", reason, target });
export const effectiveAccess = {
  company: "Harbor Clean Co.",
  plan: { id: "operate", name: "Operate", monthlyCents: 29900 },
  autumnPlanId: "operate",
  lifecycle: "active",
  noPlanRule: "needs_plan",
  planRequired: true,
  sync: { at: NOW - 3 * HOUR, stale: false, problem: null },
  bonuses: [],
  agents: planScreens.operate.agents.map((row) =>
    row.agent === "prospector"
      ? accessRow(row.agent, row.name, "not_released", "Prospector is not available yet. No plan or purchase makes it available before then.")
      : accessRow(row.agent, row.name, row.state, row.state === "included" ? "On the plan" : `${row.name} isn't part of the Operate plan.`, row.plan?.name ?? null),
  ),
  features: [
    { feature: "client_triage", name: "Client inbox triage", ok: false, reason: "Client inbox triage is not available yet. No plan or purchase makes it available before then." },
    { feature: "advanced_approvals", name: "Advanced approval routing", ok: false, reason: "Advanced approval routing isn't part of the Operate plan." },
    { feature: "creative_studio", name: "Creative Studio", ok: true, reason: "On the plan" },
  ],
  limits: {
    inForceSince: NOW - 20 * 24 * HOUR,
    exemption: null,
    rows: [
      { resource: "office_users", used: 3, limit: 5, planLimit: 5 },
      { resource: "active_cleaners", used: 18, limit: 25, planLimit: 25 },
      { resource: "locations", used: 1, limit: 1, planLimit: 1 },
    ],
    objectives: { limit: 10, over: false },
  },
  releases: RELEASES,
};

/**
 * Plan & Usage › Plan for a Launch company: the team against its limits (subscriptions.teamOnPlan), and the two
 * confirmations a plan change opens (billing.intent): moving up to Operate now, and moving down to Launch at renewal
 * with what changes (billing.planChangeEffects). Amounts are made up in the shape billing returns them.
 */
const DAY_MS = 86_400_000;
const RENEWS = Date.UTC(2027, 0, 3, 15, 0);
const card = { status: "valid", details: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2029 } };
/**
 * The Buy AI credits checkout at each point a purchase can be in (components/app/billing/checkout). A made-up company
 * and the synthetic test card Visa 4242; amounts are the approved $50 pack, as a test fixture only.
 */
const topUpPreview = { currency: "usd", dueNowCents: 5_000, nextCycleCents: null, nextCycleAt: null, effectiveAt: null, activates: "on_payment", lines: [{ label: "1,000 Selestial Credits", cents: 5_000 }], lostAgents: [], lostFeatures: [], subtotalCents: 5_000, taxCents: 0 };
const packs = [
  { credits: 185, priceCents: 1_000, bonusPercent: 10 },
  { credits: 480, priceCents: 2_500, bonusPercent: 15 },
  { credits: 1_000, priceCents: 5_000, bonusPercent: 20 },
  { credits: 2_090, priceCents: 10_000, bonusPercent: 25 },
];
function creditCheckout(stage: string, state: string, extra: Record<string, unknown> = {}, view: Record<string, unknown> = {}) {
  return {
    "billing:intent": {
      id: "intent_topup",
      kind: "top_up",
      planId: null,
      quantity: 1000,
      stage,
      preview: topUpPreview,
      url: null,
      problem: null,
      offer: null,
      trialDays: null,
      promo: null,
      terms: null,
      change: null,
      card,
      payInvoiceId: null,
      form: null,
      ...extra,
      checkout: {
        state,
        origin: "usage",
        companyName: "Brightside Cleaning",
        env: "sandbox",
        reference: "SEL-7Q2K9XWA",
        createdAt: NOW - 60_000,
        sinceMs: 60_000,
        paidAt: null,
        fulfilledAt: null,
        automatic: false,
        reconciling: false,
        paidWith: { brand: "visa", last4: "4242" },
        methodKey: "visa:4242",
        taxConfirmed: true,
        formAvailable: false,
        invoice: null,
        credits: { available: 240, included: 240, purchased: 0, purchasedExpiresAt: null, syncedAt: NOW - 30_000 },
        messagingRemaining: null,
        packs,
        autoReload: { enabled: false, credits: null, belowCredits: null },
        ...view,
      },
    },
    "billing:openPurchases": [],
    "earlyOffer:mine": { kind: "none" },
  };
}
export const checkoutScreens = {
  "checkout-ready": creditCheckout("awaiting_confirmation", "ready"),
  "checkout-preparing": creditCheckout("previewing", "preparing", { preview: null }),
  "checkout-no-card": creditCheckout("awaiting_confirmation", "ready", { card: { status: "none", details: null } }, { methodKey: "none" }),
  "checkout-processing": creditCheckout("submitting", "submitting"),
  "checkout-bank": creditCheckout("payment_needed", "bank_action", { url: "https://invoice.stripe.test/confirm", problem: "Your bank asked you to approve this payment." }),
  "checkout-checking": creditCheckout("submitting", "checking", { problem: "We couldn’t confirm this with billing yet, so we don’t know whether it went through. We’re checking again, and you won’t be charged twice for it." }),
  "checkout-paid": creditCheckout("done", "paid_pending", {}, { paidAt: NOW - 20_000 }),
  "checkout-done": creditCheckout("done", "fulfilled", {}, { paidAt: NOW - 20_000, fulfilledAt: NOW - 5_000, invoice: { stripeId: "in_test_redacted", url: "https://invoice.stripe.test/credits", cents: 5_000, currency: "usd", status: "paid" }, credits: { available: 1_240, included: 240, purchased: 1_000, purchasedExpiresAt: null, syncedAt: NOW - 5_000 } }),
  "checkout-failed": creditCheckout("failed", "failed", { problem: "Your card was declined. Nothing was charged." }),
  // No card on file, with Stripe's embedded form for Autumn's Checkout Session switched on (sandbox only).
  "checkout-form-choice": creditCheckout("awaiting_confirmation", "ready", { card: { status: "none", details: null } }, { methodKey: "none", formAvailable: true, paidWith: null }),
  "checkout-form": creditCheckout("payment_needed", "pay_form", { card: { status: "none", details: null }, form: { clientSecret: "cs_test_redacted_secret_redacted", publishableKey: "pk_test_redacted", submitted: false } }, { methodKey: "none", formAvailable: true, paidWith: null }),
};

export const planChangeScreens = {
  "plan-team": {
    "subscriptions:teamOnPlan": {
      plan: "essentials",
      planName: "Launch",
      status: "in_force",
      exemptSince: null,
      rows: [
        { resource: "office_users", label: "office users", hint: "People who sign in to Selestial for your company, you included.", used: 2, limit: 2 },
        { resource: "active_cleaners", label: "active cleaners", hint: "Cleaners onboarding or ready for work. Paused and former cleaners don't count.", used: 4, limit: 5 },
        { resource: "locations", label: "locations", hint: "Each place your company runs from, with its own team and service area.", used: 1, limit: 1 },
      ],
      objectives: { running: 1, limit: 3 },
      next: { plan: "operate", name: "Operate", open: true, limits: { office_users: 5, active_cleaners: 25, locations: 1 }, objectives: 10 },
    },
  },
  "plan-upgrade": {
    "billing:intent": {
      id: "intent_upgrade",
      kind: "plan_change",
      planId: "operate",
      quantity: null,
      stage: "awaiting_confirmation",
      preview: { currency: "usd", dueNowCents: 13_333, nextCycleCents: 34_900, nextCycleAt: RENEWS, effectiveAt: null, lines: [{ label: "Operate, Dec 14 – Jan 3 (prorated)", cents: 23_267 }, { label: "Unused time on Launch", cents: -9_934 }], lostAgents: [], lostFeatures: [] },
      url: null,
      problem: null,
      offer: null,
      trialDays: null,
      promo: null,
      terms: { planName: "Operate", regularMonthlyCents: 34_900, includedCredits: 5_000, agents: ["Sales", "Retention", "Recruiter", "Dispatch", "Marketing", "Care"], firstMonthlyCents: 34_900, discountMonths: null, trialDays: null, messagingSeparate: true },
      change: { fromName: "Launch", fromMonthlyCents: 14_900, toName: "Operate", toMonthlyCents: 34_900, gains: [{ agent: "retention", name: "Retention" }, { agent: "marketing", name: "Marketing" }, { agent: "customer-care", name: "Care" }] },
      card,
      payInvoiceId: null,
      checkout: { hosted: null },
    },
    "earlyOffer:mine": { kind: "none" },
    "billing:planChangeEffects": null,
  },
  // The same purchase as checkout-ready, reached through the plan page's IntentDialog (it hands credit purchases to the checkout).
  "plan-topup": creditCheckout("awaiting_confirmation", "ready"),
  "plan-downgrade": {
    "billing:intent": {
      id: "intent_downgrade",
      kind: "plan_change",
      planId: "essentials",
      quantity: null,
      stage: "awaiting_confirmation",
      preview: { currency: "usd", dueNowCents: 0, nextCycleCents: 14_900, nextCycleAt: RENEWS, effectiveAt: RENEWS, lines: [{ label: "Nothing is charged today", cents: 0 }], lostAgents: ["Retention", "Marketing", "Care"], lostFeatures: [] },
      url: null,
      problem: null,
      offer: null,
      trialDays: null,
      promo: null,
      terms: { planName: "Launch", regularMonthlyCents: 14_900, includedCredits: 1_500, agents: ["Sales", "Recruiter", "Dispatch"], firstMonthlyCents: 14_900, discountMonths: null, trialDays: null, messagingSeparate: true },
      change: { fromName: "Operate", fromMonthlyCents: 34_900, toName: "Launch", toMonthlyCents: 14_900, gains: [] },
      card,
      payInvoiceId: null,
      atRenewal: true,
      renewsAt: RENEWS,
      checkout: { hosted: null, planActive: false },
    },
    "earlyOffer:mine": { kind: "none" },
    "billing:planChangeEffects": {
      toName: "Launch",
      lines: [
        "Retention isn't part of Launch: it stops taking on new work. Its 2 open tasks stay where they are for a person to finish. Its records stay readable and exportable.",
        "Marketing isn't part of Launch: it stops taking on new work. It has no open work. Its records stay readable and exportable.",
        "Care isn't part of Launch: it stops taking on new work. Its 1 open task stays where it is for a person to finish. Its records stay readable and exportable.",
        "You have 8 active cleaners; Launch allows 5. Nobody is removed or set inactive, but you can't add more until you're under 5.",
        "You have 3 office users; Launch allows 2. Nobody is removed or set inactive, but you can't add more until you're under 2.",
      ],
    },
  },
} as const;

/**
 * Purchases paid on the provider's own page (components/app/billing/checkout/hosted.tsx) at each point they can be in:
 * the same made-up company, amounts and test card as above. "hosted-back-*" is the banner the Owner comes back to.
 */
const upgradeIntent = planChangeScreens["plan-upgrade"]["billing:intent"];
const autumnPage = { kind: "upgrade", page: "autumn_checkout", open: false, closesAt: null, closed: null, completed: false };
function hostedPlan(stage: string, state: string, extra: Record<string, unknown> = {}, view: Record<string, unknown> = {}) {
  return {
    "billing:intent": { ...upgradeIntent, cardCheck: null, cardCheckRequired: true, cardCheckDisclosure: false, form: null, stage, ...extra, checkout: { state, reference: "SEL-7Q2K9XWA", planActive: false, withSupport: false, hosted: autumnPage, ...view } },
    "earlyOffer:mine": { kind: "none" },
    "billing:planChangeEffects": null,
  };
}
const PAGE = "https://checkout.useautumn.com/c/co_example";
function hostedBack(state: string, extra: Record<string, unknown> = {}, top: Record<string, unknown> = {}) {
  return {
    "billing:returning": { kind: "plan_change", planId: "operate", planName: "Operate", state: state === "fulfilled" ? "confirmed" : state === "failed" ? "failed" : "confirming", problem: null, sinceMs: 5_000, url: null, ...top, hosted: { ...autumnPage, intentId: "intent_upgrade", state, stage: "done", reference: "SEL-7Q2K9XWA", planActive: false, trialEndsAt: null, invoice: null, quantity: null, withSupport: false, authenticating: false, note: null, ...extra } },
  };
}
export const hostedScreens = {
  "hosted-review": hostedPlan("awaiting_confirmation", "ready"),
  "hosted-review-no-card": hostedPlan("awaiting_confirmation", "ready", { card: { status: "none", details: null }, change: { ...upgradeIntent.change, fromName: null, fromMonthlyCents: null }, preview: { ...upgradeIntent.preview, dueNowCents: 34_900, lines: [{ label: "Operate", cents: 34_900 }] } }, { hosted: { ...autumnPage, kind: "first_plan", page: "stripe_checkout" } }),
  "hosted-review-trial": hostedPlan("awaiting_confirmation", "ready", { trialDays: 7, card: { status: "none", details: null }, change: { ...upgradeIntent.change, fromName: null, fromMonthlyCents: null }, preview: { ...upgradeIntent.preview, dueNowCents: 0, lines: [{ label: "Operate", cents: 0 }] } }, { hosted: { ...autumnPage, kind: "first_plan", page: null, startsHere: true } }),
  "hosted-card-needed": hostedPlan("card_needed", "card_needed", { card: { status: "none", details: null }, url: "https://checkout.stripe.com/c/setup/cs_test_example", problem: "Add a card to start your plan. We place a $1.00 hold to check it and release it right away. You aren't charged for it." }),
  "hosted-checking-card": hostedPlan("checking_card", "card_needed", { cardCheck: { status: "pending", strict: false, authExpiresAt: null } }),
  "hosted-page-open": hostedPlan("payment_needed", "page_open", { url: PAGE }),
  "hosted-funds-review": { ...hostedPlan("awaiting_confirmation", "ready", { kind: "messaging_top_up", planId: "messaging_top_up", quantity: 750_000, cardCheckRequired: false, change: null, terms: null, preview: { currency: "usd", dueNowCents: 7_500, nextCycleCents: null, nextCycleAt: null, effectiveAt: null, lines: [{ label: "Messaging funds", cents: 7_500 }], lostAgents: [], lostFeatures: [] } }, { hosted: { ...autumnPage, kind: "messaging" } }) },
  "hosted-back-open": hostedBack("page_open", { stage: "payment_needed", open: true }, { url: PAGE }),
  "hosted-back-paid": hostedBack("paid_pending"),
  "hosted-back-support": hostedBack("paid_pending", { withSupport: true }),
  "hosted-back-done": hostedBack("fulfilled", { planActive: true }),
  "hosted-back-trial": hostedBack("fulfilled", { planActive: true, trialEndsAt: RENEWS }),
  "hosted-back-trial-starting": hostedBack("checking", { page: null, startsHere: true }),
  "hosted-back-closed": hostedBack("failed", { stage: "failed", closed: "expired", note: "The secure payment page closed before a payment was made. Nothing was charged. Start again whenever you're ready." }),
  "hosted-back-declined": hostedBack("failed", { stage: "failed", note: "Your card was declined for a $1.00 check, so the plan wasn't started. Nothing was charged. Update your card in Plan & Usage › Billing, then try again." }),
  "hosted-credits": creditCheckout("awaiting_confirmation", "ready", {}, { hosted: { ...autumnPage, kind: "credits" }, withSupport: false }),
  "hosted-credits-open": creditCheckout("payment_needed", "page_open", { url: PAGE }, { hosted: { ...autumnPage, kind: "credits", open: true }, withSupport: false }),
};

/** Moving down: the same review as plan-downgrade once billing shows the change scheduled, and a company at the early-user price. */
const downgrade = planChangeScreens["plan-downgrade"];
export const moveDownScreens = {
  "plan-move-scheduled": { ...downgrade, "billing:intent": { ...downgrade["billing:intent"], stage: "done", checkout: { hosted: null, planActive: true } } },
  "plan-move-early": { ...downgrade, "billing:planChangeEffects": { ...downgrade["billing:planChangeEffects"], givesUpEarlyPrice: true } },
};
/** The plan cards for a company on Operate: Launch and Recruiter each say when the move would happen. */
export const operateMoves = {
  catalog: {
    plans: [
      { id: "essentials", name: "Launch", monthlyCents: 14_900, summary: "For a smaller team getting established.", onSale: true, details: { credits: 1_500, limits: { office_users: 2, active_cleaners: 5, locations: 1 }, objectives: 3, objectivesBuilt: true, features: ["Client inbox triage"] } },
      { id: "operate", name: "Operate", monthlyCents: 34_900, summary: "Delegate your daily operations.", onSale: true, details: { credits: 5_000, limits: { office_users: 5, active_cleaners: 25, locations: 1 }, objectives: 10, objectivesBuilt: true, features: ["Client inbox triage", "Creative Studio"] } },
      { id: "recruiter", name: "Recruiter", monthlyCents: 4_900, summary: "Hiring only, from applications to onboarding.", onSale: false, details: { credits: 500, limits: null, objectives: null, objectivesBuilt: true, features: [] } },
    ],
    features: [
      { feature: "client_triage", name: "Client inbox triage", built: true, expandOnly: false, here: true },
      { feature: "creative_studio", name: "Creative Studio", built: true, expandOnly: false, here: true },
    ],
  },
  moves: [{ plan: "essentials", when: "renewal" }, { plan: "recruiter", when: "renewal" }],
  renewsAt: RENEWS,
};

/** Answers for the plan-moment screens: credits running low or used up, the Recruiter plan's scope, the waitlist. */
export const planMoments: Record<string, Record<string, unknown>> = {
  "notices-empty": {
    "billing:creditIndicator": { state: "empty", message: "No credits left.", available: 0, reserved: 0, low: true },
    "billing:planScope": { recruiterOnly: true, upgradeTo: "Operate" },
  },
  "notices-low": {
    "billing:creditIndicator": { state: "ok", message: "", available: 120, reserved: 0, low: true },
  },
  "waitlist-joined": {
    "waitlist:mine": [{ plan: "expand", invited: false }],
  },
  "plan-moments": {
    "earlyOffer:mine": { kind: "none" },
    "cancellation:status": null,
  },
};

/** Plan & Usage's own answer, for the plan card: Launch, renewing, with most of the month's credits left. */
export const planMomentsData = {
  connected: true,
  plan: "essentials",
  operateTrialDays: null,
  catalog: {
    plans: [
      { id: "essentials", name: "Launch", monthlyCents: 14_900, summary: "For a smaller team getting established.", onSale: true, details: { credits: 1_500, limits: { office_users: 2, active_cleaners: 5, locations: 1 }, objectives: 3, objectivesBuilt: true, features: ["Client inbox triage"] } },
      { id: "operate", name: "Operate", monthlyCents: 34_900, summary: "Delegate your daily operations.", onSale: true, details: { credits: 5_000, limits: { office_users: 5, active_cleaners: 25, locations: 1 }, objectives: 10, objectivesBuilt: true, features: ["Client inbox triage", "Creative Studio"] } },
    ],
    agents: [
      { agent: "sales", name: "Sales", released: true, essentials: true, operate: true, expand: true, recruiter: false },
      { agent: "dispatch", name: "Dispatch", released: true, essentials: true, operate: true, expand: true, recruiter: false },
      { agent: "recruiter", name: "Recruiter", released: true, essentials: true, operate: true, expand: true, recruiter: true },
      { agent: "retention", name: "Retention", released: true, essentials: false, operate: true, expand: true, recruiter: false },
      { agent: "marketing", name: "Marketing", released: true, essentials: false, operate: true, expand: true, recruiter: false },
      { agent: "customer-care", name: "Care", released: true, essentials: false, operate: true, expand: true, recruiter: false },
      { agent: "prospector", name: "Prospector", released: true, essentials: false, operate: true, expand: true, recruiter: false },
    ],
    bothInclude: ["Approvals before anything reaches a customer", "Agent Controls"],
    features: [
      { feature: "client_triage", name: "Client inbox triage", built: true, expandOnly: false, here: true },
      { feature: "creative_studio", name: "Creative Studio", built: true, expandOnly: false, here: false },
    ],
  },
  account: {
    plan: "essentials",
    free: false,
    reserved: 40,
    credits: { granted: 1_500, used: 610, remaining: 890, nextResetAt: RENEWS },
    subscription: { periodEnd: RENEWS, endsAt: null, trialEndsAt: null, pastDue: false, scheduledPlan: null, scheduledAt: null, scheduledAutumnPlanId: null },
  },
  teamSetup: null,
};
void DAY_MS;
Object.assign(answers, profileAnswers(NOW), bookingAnswers(NOW));
