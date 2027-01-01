/**
 * The setup path: which screens and questions this owner sees. Pure, and shared by the functions and the
 * screens, so the server and the browser never disagree about what comes next.
 *
 * The journey is fixed at five stages: choose an outcome → confirm essentials → add relevant context →
 * build the workspace → review the first useful result. The number of stages never changes, so the
 * progress bar never moves backward; only the questions inside "Add relevant context" depend on the
 * outcome, and a question is asked only when nothing the company already has answers it: an earlier
 * answer, a confirmed fact, or a record (an upcoming visit, a customer, a connected inbox). When nothing
 * is left to ask, the context stage is passed through on its own.
 */
import type { Choice, FactKey } from "./facts";
import type { Priority } from "./schema";

export const STAGES = [
  { id: "outcome", label: "What you want help with" },
  { id: "essentials", label: "Your company" },
  { id: "context", label: "How it should work" },
  { id: "build", label: "Review and activate" },
  { id: "result", label: "First results" },
] as const;
export type StageId = (typeof STAGES)[number]["id"];

export type PriorityInfo = {
  id: Priority;
  title: string;
  /** One line under the choice: what it leads to. */
  hint: string;
  /** The launch agent that does this work, or null for setup the owner does with Selestial's help. */
  agent: "sales" | "dispatch" | "recruiter" | "retention" | "marketing" | "prospector" | "customer-care" | "quality" | null;
  /** What the owner gets first, in one sentence. */
  first: string;
};

export const PRIORITY_INFO: PriorityInfo[] = [
  { id: "sales", title: "Turn more inquiries into bookings", hint: "A quote or booking form, and answers to common customer questions.", agent: "sales", first: "Sales prepares your quote request or booking form and proposed answers to common questions." },
  { id: "dispatch", title: "Keep upcoming jobs covered", hint: "A coverage review of your real upcoming jobs and cleaners.", agent: "dispatch", first: "Dispatch reviews coverage for your upcoming jobs and names what is missing." },
  { id: "recruiter", title: "Find and onboard cleaners", hint: "A hiring role, application and screening questions.", agent: "recruiter", first: "Recruiter drafts your hiring role, application and screening questions." },
  { id: "retention", title: "Keep customers coming back", hint: "Follow-up opportunities found in your customer history.", agent: "retention", first: "Retention drafts a follow-up plan and message for you to review, with real counts from your records." },
  { id: "pricing", title: "Set up services and pricing", hint: "Service drafts with your prices, or help working them out.", agent: null, first: "We prepare your service drafts, with your prices or clearly marked examples." },
  { id: "booking", title: "Launch my booking form", hint: "A booking form preview, and what it needs to go live.", agent: null, first: "We prepare a booking form preview and show exactly what it needs before it can be published." },
  // The four outcomes added in December 2026 (lib/setup/outcomes.ts): `first` says exactly what their first task makes.
  { id: "marketing", title: "Plan a campaign", hint: "A private campaign brief for one of your services.", agent: "marketing", first: "Marketing prepares a private campaign brief for one of your services. Nothing is launched or posted." },
  { id: "prospector", title: "Find commercial clients", hint: "A commercial targeting strategy for you to confirm.", agent: "prospector", first: "Prospector drafts a commercial targeting strategy for you to confirm. No list is bought and nothing is sent." },
  { id: "care", title: "Handle customer requests", hint: "Your policies checked, and the decisions only you can make.", agent: "customer-care", first: "Care checks your playbook and lists the policies only you can decide. No refund is automatic." },
  { id: "quality", title: "Check completed cleans", hint: "A draft standard for a finished clean.", agent: "quality", first: "Quality drafts one company standard with a checklist for you to adjust. No job is marked approved." },
];

/**
 * The outcomes a company's plan lets it start with. A Recruiter-only plan opens Recruiter and nothing else
 * (lib/billing/catalog.ts), so setup offers only hiring there rather than a first result that is locked.
 * Without a verified plan every outcome is offered, as before.
 */
export function outcomesFor(recruiterOnly: boolean): Priority[] {
  return recruiterOnly ? ["recruiter"] : PRIORITY_INFO.map((item) => item.id);
}

/** Everything the company already has that can answer a question, so it is not asked again. */
export type Known = {
  answers: Record<string, string | string[]>;
  /** Confirmed facts only. A fact merely found on a website answers nothing. */
  facts: Partial<Record<FactKey, string | string[]>>;
  records: { upcomingJobs: number; readyCleaners: number; customers: number; completedJobs: number; activeServices: number; openInquiries: number; hiringInbox: "connected" | "broken" | "none"; openRoles: number };
};

export const NO_RECORDS: Known["records"] = { upcomingJobs: 0, readyCleaners: 0, customers: 0, completedJobs: 0, activeServices: 0, openInquiries: 0, hiringInbox: "none", openRoles: 0 };

export type Question = {
  id: string;
  /** The outcomes this question matters for. */
  for: Priority[];
  title: string;
  /** Why it is asked, in one sentence. */
  why: string;
  /** "count" is a whole number in [min, max], typed or stepped; "money" a dollar or percent amount checked against `unit`. */
  kind: "single" | "multi" | "text" | "count" | "money";
  min?: number;
  max?: number;
  /** For "money": which earlier answer says what the amount means (hourly, per job, share of the job price). */
  unitFrom?: string;
  choices: Choice[];
  /** Can be left without stopping anything. */
  optional: boolean;
  /** What waits while this is left for later, in the owner's words. Shown beside "Decide later". */
  delays?: string;
  /** Saved as a confirmed company fact instead of a setup answer, so every agent reads it. */
  fact?: FactKey;
  placeholder?: string;
  /**
   * Not asked during setup: it matters only once there is a draft to finish, so it is asked there. An answer given another
   * way (in the Owner's own words, or by an earlier setup) is still kept, used and shown with the earlier answers.
   */
  afterDraft?: boolean;
  /** Asked on the same screen as this other question, once that one is answered. */
  askedWith?: string;
  /** What else already answers it. Returns the reason in the owner's words, or null when it must be asked. */
  answeredBy?: (known: Known) => string | null;
};

export const UNSURE = "unsure";

const has = (value: string | string[] | undefined) => (Array.isArray(value) ? value.length > 0 : typeof value === "string" && value.trim() !== "");

/** The answers to "Do you already have prices?" an older setup gave, read as the new question's answer. */
export function pricingPath(answers: Record<string, string | string[]>): "existing" | "assist" | "later" | null {
  const direct = answers["pricing.path"];
  if (direct === "existing" || direct === "assist" || direct === "later") return direct;
  const legacy = answers["pricing.state"];
  if (legacy === "set_prices" || legacy === "some_prices") return "existing";
  if (legacy === "starting_out") return "assist";
  if (legacy === "quote_each") return "later";
  return null;
}

export const QUESTIONS: Question[] = [
  {
    id: "pricing.path",
    for: ["pricing", "sales", "booking"],
    title: "Do you already have prices you want to use?",
    why: "A firm price needs one you have approved. Without one, customers can still ask for a quote.",
    kind: "single",
    choices: [
      { value: "existing", label: "Yes, use my existing prices", hint: "Enter one service and its price now; add the rest later." },
      { value: "assist", label: "Help me work out my prices", hint: "A few costs, with every assumption shown. Nothing is published." },
      { value: "later", label: "I'll finish pricing later", hint: "Customers ask for a quote until you set prices." },
    ],
    optional: false,
    answeredBy: (k) => (pricingPath(k.answers) ? "You answered this earlier." : k.records.activeServices > 0 ? "You already have a published service with prices." : null),
  },
  {
    id: "services.cadence",
    for: ["sales", "retention"],
    title: "How often would you like customers to come back?",
    why: "Your quote form, follow-up wording and follow-up timing are drafted for this schedule. Changing it later updates the drafts you haven't edited.",
    kind: "single",
    choices: [
      { value: "weekly", label: "Every week" },
      { value: "biweekly", label: "Every two weeks" },
      { value: "monthly", label: "Every month" },
      { value: "one_time", label: "Mostly one-time cleans" },
    ],
    optional: true,
    delays: "Drafts stay neutral about how often you clean until you choose.",
  },
  {
    id: "pricing.basis",
    for: ["sales", "pricing", "booking"],
    title: "How do you price a clean?",
    why: "Only so your form asks for what your prices need. No price is worked out or shown from this.",
    kind: "single",
    choices: [
      { value: "flat", label: "A flat price" },
      { value: "hourly", label: "By the hour" },
      { value: "bed_bath", label: "By bedrooms and bathrooms" },
      { value: "square_foot", label: "By square footage" },
      { value: "custom", label: "A mix, or my own way" },
      { value: "quote_only", label: "I quote every job" },
    ],
    optional: true,
    delays: "Customers ask for a quote, and your form asks general questions about the space.",
    answeredBy: (k) => (k.records.activeServices > 0 ? "Your published service already says how it's priced." : has(k.answers["pricing.state"]) ? "You answered this earlier." : null),
  },
  {
    id: "inquiries.channels",
    for: ["sales"],
    title: "How do new customers reach you today?",
    why: "Sales starts where your inquiries already arrive, instead of asking you to move them.",
    kind: "multi",
    choices: [
      { value: "phone", label: "Phone calls" },
      { value: "text", label: "Text messages" },
      { value: "email", label: "Email" },
      { value: "website_form", label: "A form on my website" },
      { value: "google", label: "Google (Maps, ads, reviews)" },
      { value: "social", label: "Social media" },
      { value: "referrals", label: "Word of mouth" },
    ],
    optional: false,
  },
  {
    id: "company.areas",
    for: ["sales", "booking"],
    title: "Which areas do you serve?",
    why: "Sales can answer \"Do you come to me?\". This is description only: it does not limit who can book.",
    kind: "text",
    choices: [],
    optional: true,
    fact: "company.areas",
    placeholder: "Austin, Round Rock and Cedar Park",
  },
  {
    id: "contact.phone",
    for: ["sales", "booking"],
    title: "What number should customers call or text?",
    why: "Shown on your booking form and in answers Sales proposes. Nothing is sent from it.",
    kind: "text",
    choices: [],
    optional: true,
    fact: "contact.phone",
    placeholder: "(512) 555-0100",
  },
  {
    id: "jobs.where",
    for: ["dispatch"],
    title: "Where is your schedule kept today?",
    why: "Dispatch can only review jobs it can see. This tells us the simplest way to bring yours in.",
    kind: "single",
    choices: [
      { value: "calendar", label: "A calendar", hint: "Google Calendar or similar" },
      { value: "software", label: "Scheduling software" },
      { value: "spreadsheet", label: "A spreadsheet" },
      { value: "paper", label: "Paper, texts or memory" },
      { value: "none_yet", label: "No regular jobs yet" },
    ],
    optional: false,
    answeredBy: (k) => (k.records.upcomingJobs > 0 ? `You already have ${k.records.upcomingJobs === 1 ? "an upcoming job" : `${k.records.upcomingJobs} upcoming jobs`} in Selestial.` : null),
  },
  {
    id: "jobs.assigning",
    for: ["dispatch"],
    title: "How do cleaners get their jobs?",
    why: "Dispatch proposes cleaners the way your team already expects. It sends no offers on its own.",
    kind: "single",
    choices: [
      { value: "i_assign", label: "I assign every job" },
      { value: "regulars", label: "Regular cleaners keep regular customers" },
      { value: "first_to_accept", label: "I offer it and whoever accepts first takes it" },
      { value: "leads_assign", label: "Crew leads sort it out" },
    ],
    optional: true,
  },
  {
    id: "hiring.now",
    for: ["recruiter"],
    title: "Are you hiring right now?",
    why: "Recruiter prepares for the opening you have, not one you might have later.",
    kind: "single",
    choices: [
      { value: "now", label: "Yes, I need people now" },
      { value: "soon", label: "Soon, in the next month or two" },
      { value: "pipeline", label: "Not yet, but I want applicants ready" },
    ],
    optional: false,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role." : null),
  },
  {
    id: "hiring.role",
    for: ["recruiter"],
    title: "What role are you hiring for first?",
    why: "One role at a time: each role gets its own application, screening questions and agreement. Add more roles in Recruiter.",
    kind: "single",
    choices: [
      { value: "residential_cleaner", label: "Residential cleaner" },
      { value: "commercial_cleaner", label: "Commercial cleaner" },
      { value: "turnover_cleaner", label: "Short-term rental turnover cleaner" },
      { value: "team_lead", label: "Team lead" },
    ],
    optional: true,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "hiring.openings",
    for: ["recruiter"],
    title: "How many openings?",
    why: "Zero is fine: Recruiter keeps a pipeline of applicants ready without a current opening.",
    kind: "count",
    min: 0,
    max: 50,
    choices: [],
    optional: false,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "hiring.engagement",
    for: ["recruiter"],
    title: "How will people in this role work with you?",
    why: "Chosen for this role only, even if your business uses both. It decides whether the role gets a contractor agreement or an employee offer letter. Nothing is chosen for you.",
    kind: "single",
    choices: [
      { value: "employee", label: "Employee", hint: "On your payroll" },
      { value: "contractor", label: "Independent contractor", hint: "Paid per job, by the hour or by a share of the job" },
      { value: "subcontractor_company", label: "A subcontractor company", hint: "Another company supplies the cleaner" },
      { value: "undecided", label: "I haven't decided", hint: "The role is drafted; its agreement waits for your choice" },
    ],
    optional: false,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "hiring.days",
    for: ["recruiter"],
    title: "When would they work?",
    why: "Shown on the application, so applicants tell you whether they can.",
    kind: "multi",
    choices: [
      { value: "weekdays", label: "Weekdays" },
      { value: "weekends", label: "Weekends" },
      { value: "evenings", label: "Evenings" },
      { value: "overnight", label: "Overnight" },
    ],
    optional: true,
    afterDraft: true,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "hiring.payBasis",
    for: ["recruiter"],
    title: "How is this role paid?",
    why: "Goes in the role's agreement as you set it. It isn't an approved rate until you approve it.",
    kind: "single",
    choices: [
      { value: "hourly", label: "By the hour" },
      { value: "per_job", label: "A flat amount per job" },
      { value: "share", label: "A share of the job price" },
      { value: "later", label: "Decide later", hint: "The agreement waits for it" },
    ],
    optional: true,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "hiring.payAmount",
    for: ["recruiter"],
    title: "How much?",
    why: "Dollars for hourly or per job, a percent for a share. Checked against how the role is paid.",
    kind: "money",
    unitFrom: "hiring.payBasis",
    choices: [],
    optional: true,
    askedWith: "hiring.payBasis",
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "hiring.payFrequency",
    for: ["recruiter"],
    title: "How often are they paid?",
    why: "Stated in the agreement as written.",
    kind: "single",
    choices: [
      { value: "weekly", label: "Weekly" },
      { value: "biweekly", label: "Every two weeks" },
      { value: "semimonthly", label: "Twice a month" },
      { value: "monthly", label: "Monthly" },
      { value: "later", label: "Decide later" },
    ],
    optional: true,
    afterDraft: true,
    answeredBy: (k) => (k.records.openRoles > 0 ? "You already have an open role: change it in Recruiter." : null),
  },
  {
    id: "workforce.arrangement",
    for: ["recruiter"],
    title: "Across your whole business, who does the cleaning?",
    why: "Describes your business, not this role: a business with both still chooses one for each role above.",
    kind: "multi",
    choices: [
      { value: "employees", label: "Employees", hint: "On your payroll" },
      { value: "contractors", label: "Independent contractors", hint: "Paid per job or by share" },
      { value: "subcontractors", label: "Subcontractor companies", hint: "Another company supplies the cleaner" },
    ],
    optional: true,
    afterDraft: true,
    fact: "workforce.arrangement",
  },
  {
    id: "hiring.sources",
    for: ["recruiter"],
    title: "Where do applicants come from?",
    why: "If applicants email you, you can connect a hiring inbox later. It is read only for applications, and only after you authorize it.",
    kind: "multi",
    choices: [
      { value: "job_boards", label: "Job boards", hint: "Indeed, Craigslist and similar" },
      { value: "email", label: "They email me" },
      { value: "referrals", label: "Referrals from my team" },
      { value: "social", label: "Social media" },
      { value: "walk_ins", label: "Calls and walk-ins" },
    ],
    optional: true,
    afterDraft: true,
  },
  {
    id: "customers.where",
    for: ["retention"],
    title: "Where are your customer records today?",
    why: "Follow-up needs to know who your customers are and when you last cleaned for them.",
    kind: "single",
    choices: [
      { value: "software", label: "In software I can export from" },
      { value: "spreadsheet", label: "A spreadsheet" },
      { value: "phone", label: "My phone and messages" },
      { value: "few", label: "I only have a few so far" },
    ],
    optional: false,
    answeredBy: (k) => (k.records.customers > 0 ? `You already have ${k.records.customers === 1 ? "a customer" : `${k.records.customers} customers`} in Selestial.` : null),
  },
  {
    id: "retention.lapse",
    for: ["retention"],
    title: "After how long without a visit should Retention suggest reaching out?",
    why: "Sets when a past customer counts as lapsed in your follow-up plan. Nothing is sent from setup.",
    kind: "single",
    choices: [
      { value: "30", label: "30 days" },
      { value: "60", label: "60 days" },
      { value: "90", label: "90 days" },
      { value: "180", label: "6 months" },
    ],
    optional: true,
    delays: "The plan is drafted with 60 days, marked for you to confirm.",
  },
  {
    id: "retention.channels",
    for: ["retention"],
    title: "How may Retention reach past customers?",
    why: "The plan is written for these. A channel still needs its own connection and permission before anything is sent.",
    kind: "multi",
    choices: [
      { value: "text", label: "Text message" },
      { value: "email", label: "Email" },
      { value: "person", label: "I'll contact them myself" },
    ],
    optional: true,
    delays: "The plan names no channel until you choose one.",
  },
  {
    id: "marketing.offer",
    for: ["marketing"],
    title: "Which service should a first campaign promote?",
    why: "Marketing starts a campaign brief for one service you already offer. Nothing is launched or posted.",
    kind: "text",
    choices: [],
    optional: true,
    placeholder: "Recurring office cleaning",
  },
  {
    id: "marketing.channels",
    for: ["marketing"],
    title: "Where would you share it?",
    why: "Drafts are written for these channels. Ad spend always needs its own authorization.",
    kind: "multi",
    choices: [
      { value: "email", label: "Email to past customers" },
      { value: "social", label: "Social media" },
      { value: "google_business", label: "Google Business Profile" },
      { value: "print", label: "Flyers or mailers" },
    ],
    optional: true,
  },
  {
    id: "prospector.segments",
    for: ["prospector"],
    title: "Which commercial clients do you want?",
    why: "Prospector's targeting strategy starts here. No list is bought and nothing is sent from setup.",
    kind: "multi",
    choices: [
      { value: "offices", label: "Offices" },
      { value: "medical", label: "Medical and dental" },
      { value: "property_managers", label: "Property managers" },
      { value: "schools", label: "Schools and daycares" },
      { value: "retail", label: "Retail and restaurants" },
      { value: "gyms", label: "Gyms and studios" },
    ],
    optional: true,
  },
  {
    id: "prospector.destination",
    for: ["prospector"],
    title: "What should a commercial prospect ask for first?",
    why: "The step outreach points to. A walkthrough needs times you can offer; a quote request needs nothing more.",
    kind: "single",
    choices: [
      { value: "walkthrough", label: "Book a walkthrough" },
      { value: "quote", label: "Request a quote" },
    ],
    optional: true,
  },
  {
    id: "care.escalate",
    for: ["care"],
    title: "What should Care always bring to you?",
    why: "Care drafts answers only from your approved policies. Anything here comes to you instead, and no refund is ever made automatically.",
    kind: "multi",
    choices: [
      { value: "complaints", label: "Complaints about a clean" },
      { value: "refunds", label: "Refund or credit requests" },
      { value: "damage", label: "Damage reports" },
      { value: "cancellations", label: "Cancellations" },
    ],
    optional: true,
  },
  {
    id: "quality.evidence",
    for: ["quality"],
    title: "What should a cleaner show when a clean is done?",
    why: "Quality drafts your standard for a finished clean. Photos are only required if you choose them here.",
    kind: "single",
    choices: [
      { value: "checklist", label: "The completed checklist" },
      { value: "checklist_photos_optional", label: "The checklist, photos optional" },
      { value: "checklist_photos", label: "The checklist and photos" },
    ],
    optional: true,
  },
];

/** Whole numbers and amounts are checked here, on the server, against the question's own range and unit. */
export function checkAnswer(question: Question, value: string | string[], answers: Record<string, string | string[]>): string | null {
  if (question.kind === "count") {
    if (typeof value !== "string" || !/^\d{1,3}$/.test(value.trim())) return `${question.title} needs a whole number.`;
    const n = Number(value.trim());
    if (n < (question.min ?? 0) || n > (question.max ?? 999)) return `${question.title} needs a number from ${question.min ?? 0} to ${question.max ?? 999}.`;
    return null;
  }
  if (question.kind === "money") {
    if (typeof value !== "string") return `${question.title} needs an amount.`;
    const raw = value.trim().replace(/[$,%\s]/g, "");
    if (raw === "") return null;
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(raw)) return "Enter the amount as a number, like 22 or 22.50.";
    const n = Number(raw);
    const unit = question.unitFrom ? answers[question.unitFrom] : undefined;
    if (unit === "share" && (n <= 0 || n > 100)) return "A share of the job price is a percent from 1 to 100.";
    if (unit === "hourly" && (n < 7.25 || n > 200)) return "An hourly rate is from $7.25 to $200.";
    if (unit === "per_job" && (n < 1 || n > 5000)) return "A per-job amount is from $1 to $5,000.";
    if (unit !== "share" && unit !== "hourly" && unit !== "per_job") return "Choose how the role is paid first.";
    return null;
  }
  return null;
}

/** An amount as the Owner meant it: "45%" for a share, "$22.50 an hour", "$90 per job". Null when it isn't set. */
export function payWords(answers: Record<string, string | string[]>): string | null {
  const basis = answers["hiring.payBasis"];
  const amount = typeof answers["hiring.payAmount"] === "string" ? answers["hiring.payAmount"].trim().replace(/[$,%\s]/g, "") : "";
  if (!amount || (basis !== "share" && basis !== "hourly" && basis !== "per_job")) return null;
  return basis === "share" ? `${amount}% of the job price` : basis === "hourly" ? `$${amount} an hour` : `$${amount} per job`;
}

/** Whether a question is already answered, and by what. A confirmed fact or a record counts; a found fact does not. */
export function answeredBy(question: Question, known: Known): string | null {
  if (question.fact) {
    if (has(known.facts[question.fact])) return "Already in your company details.";
  } else if (has(known.answers[question.id])) {
    return "You answered this earlier.";
  }
  return question.answeredBy?.(known) ?? null;
}

export type ContextQuestion = { question: Question; answeredBy: string | null };

/** Whether setup gives a question its own screen. One left for the draft shows only when it is already answered. */
const onPath = (row: ContextQuestion) => !row.question.askedWith && (!row.question.afterDraft || row.answeredBy !== null);

/** Every question setup asks for this outcome, each with whether something already answers it. */
export function contextFor(primary: Priority | undefined | null, known: Known): ContextQuestion[] {
  if (!primary) return [];
  return QUESTIONS.filter((question) => question.for.includes(primary)).map((question) => ({ question, answeredBy: answeredBy(question, known) })).filter(onPath);
}

/** The questions asked on this one's screen, once it is answered. */
export const askedWith = (id: string): Question[] => QUESTIONS.filter((question) => question.askedWith === id);

export type QuestionGroup = { outcome: Priority; primary: boolean; rows: ContextQuestion[]; open: number };

/**
 * The union of what every chosen outcome needs, each question once (under the first outcome that needs it, the
 * primary first), so a question two agents share is asked once. Distinct purposes stay distinct questions.
 * `open` counts the questions nothing answers yet: the number shown on a collapsed group.
 */
export function contextGroups(primary: Priority | undefined | null, secondary: readonly Priority[], known: Known): QuestionGroup[] {
  if (!primary) return [];
  const seen = new Set<string>();
  return [primary, ...secondary.filter((value) => value !== primary)].map((outcome, index) => {
    const rows = QUESTIONS.filter((question) => question.for.includes(outcome) && !seen.has(question.id)).map((question) => ({ question, answeredBy: answeredBy(question, known) })).filter(onPath);
    for (const row of rows) seen.add(row.question.id);
    return { outcome, primary: index === 0, rows, open: rows.filter((row) => row.answeredBy === null).length };
  });
}

/** The questions still to ask for this outcome. */
export function toAsk(primary: Priority | undefined | null, known: Known): Question[] {
  return contextFor(primary, known)
    .filter((row) => row.answeredBy === null)
    .map((row) => row.question);
}

/** Required questions nothing answers yet: what keeps "Add context" from being complete. */
export function unanswered(primary: Priority | undefined | null, known: Known): Question[] {
  return toAsk(primary, known).filter((question) => !question.optional);
}

/** Questions this setup may save an answer to: those of its outcome and any additional priorities. */
export function allowedQuestions(primary: Priority | undefined | null, secondary: Priority[]): Question[] {
  const chosen = [primary, ...secondary].filter(Boolean) as Priority[];
  return QUESTIONS.filter((question) => question.for.some((value) => chosen.includes(value)));
}

export type Step = { id: StageId; stage: StageId; optional: boolean; label: string };

/** The five stages, always. "Add context" is optional, and passed through when nothing is left to ask. */
export function stepsFor(): Step[] {
  return STAGES.map((stage) => ({ id: stage.id, stage: stage.id, label: stage.label, optional: stage.id === "context" }));
}

/**
 * Answers business configuration still reads (configure.ts) that the shorter path no longer asks on its own
 * screen: how pricing works today, and whether they have their own agreement. They can still be saved.
 */
export const KEPT_ANSWERS = ["pricing.state", "agreements.have", "customers.where"] as const;

const LEGACY_STEPS = ["start", "basics", "team", "priority", "offer", "records", "prepare", "review"];

/**
 * A step id setup accepts: a stage, or one of the earlier setup's ids, saved as the stage that holds it.
 * The earlier screens' question steps stay accepted, so a tab still open on them during a release (the new
 * backend goes live before the new site) keeps saving instead of being refused.
 */
export function isKnownStep(step: string): boolean {
  if (STAGES.some((stage) => stage.id === step) || LEGACY_STEPS.includes(step)) return true;
  const id = step.startsWith("q:") ? step.slice(2) : null;
  return id !== null && (QUESTIONS.some((question) => question.id === id) || (KEPT_ANSWERS as readonly string[]).includes(id));
}

/** Step ids from the earlier, longer setup, mapped onto the stage that now holds them. */
export function normalizeStep(step: string): StageId {
  if (STAGES.some((stage) => stage.id === step)) return step as StageId;
  if (step === "priority") return "outcome";
  if (step === "start" || step === "basics" || step === "team") return "essentials";
  if (step.startsWith("q:")) return "context";
  if (step === "offer" || step === "records" || step === "prepare") return "build";
  if (step === "review") return "build";
  return "outcome";
}

/**
 * How far along the owner is, out of a fixed total. A stage counts once the owner moved past it, so
 * choosing another outcome or answering fewer questions never moves the bar backward.
 */
export function progress(input: { step: string }): { done: number; total: number; stage: StageId } {
  const stage = normalizeStep(input.step);
  return { done: STAGES.findIndex((row) => row.id === stage), total: STAGES.length, stage };
}

export type Connection = { id: string; title: string; does: string; href: string; for: Priority[] };

/** Connections that already work in Selestial, in business words, by the outcome they help. Nothing here is a connector that does not exist. */
export const CONNECTIONS: Connection[] = [
  { id: "google-calendar", title: "Google Calendar", does: "Bring in existing appointments.", href: "/app/settings/connected-apps", for: ["dispatch", "retention", "sales"] },
  { id: "gmail", title: "Gmail hiring inbox", does: "Find applicants who already applied by email. Read only for hiring.", href: "/app/agents/recruiter/applicants", for: ["recruiter"] },
  { id: "google-business", title: "Google Business Profile", does: "Read and answer your Google reviews.", href: "/app/settings/connected-apps", for: ["retention", "sales"] },
  { id: "google-ads", title: "Google Ads lead forms", does: "Read incoming customer inquiries from your ads.", href: "/app/settings/connected-apps", for: ["sales"] },
  { id: "quo", title: "Quo (formerly OpenPhone)", does: "Text through your own numbers instead of a new one.", href: "/app/settings/connected-apps/quo", for: ["dispatch", "sales", "retention", "recruiter"] },
  { id: "stripe", title: "Payments", does: "Collect customer payments and deposits.", href: "/app/finance/setup", for: ["booking", "sales"] },
  { id: "texting", title: "Business texting", does: "Send texts from a registered number. Registering isn't approval: carriers take days to approve one.", href: "/app/texting", for: ["sales", "dispatch", "retention", "recruiter", "care"] },
  { id: "google-drive", title: "Google Drive", does: "Bring in price lists and documents you already keep.", href: "/app/settings/connected-apps", for: ["pricing", "booking"] },
];

export function connectionsFor(primary: Priority | undefined | null, secondary: Priority[] = [], most = 3): Connection[] {
  if (!primary) return [];
  const chosen = [primary, ...secondary];
  return CONNECTIONS.filter((row) => row.for.some((value) => chosen.includes(value)))
    .sort((a, b) => Number(b.for.includes(primary)) - Number(a.for.includes(primary)))
    .slice(0, most);
}
