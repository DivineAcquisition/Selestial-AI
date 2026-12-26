/**
 * "Here's what your team can prepare": a private preview of the first work, made from the Owner's confirmed answers by
 * fixed templates. Pure: no model, no paid call, no record. Nothing here is a business record, a published page or a
 * sent message, and nothing is created until the work is built (setup.build) on a verified plan.
 *
 * Words matter:
 *   "Preview"  this Owner's own details, as they'll appear in the draft once it's built
 *   "Example"  never used for the Owner's data; reserved for illustrations (none are shown here)
 *
 * A detail the Owner hasn't decided is shown as a decision, never filled in. Example prices are never shown: rates
 * are only ever the Owner's approved ones (Sales).
 */
import { CATEGORY_CHOICES } from "./facts";
import { CHANNEL_WORDS, PLAN_LAPSE_DAYS, planMessage } from "../retention/followUpPlan";
import { activeSelection, type Coverage } from "./coverage";
import { OUTCOMES, outcomeOf, type OutcomeAccess, type OutcomeId } from "./outcomes";
import { payWords, type Known } from "./path";
import type { Priority } from "./schema";

export type PreviewSection = { heading: string; lines: string[] };

export type PrimaryPreview = {
  outcome: OutcomeId;
  /** Always "Preview": the Owner's details. */
  label: "Preview";
  title: string;
  /** What the draft will contain, section by section. */
  sections: PreviewSection[];
  /** Company decisions still open, each in the Owner's words. Per-hire details (a start date) are never listed here. */
  decisions: string[];
  /** Created only after the plan is verified, and only as drafts. */
  after: string;
};

export type OtherPreview = {
  outcome: OutcomeId;
  title: string;
  agentName: string;
  /** prepared: drafted with the build. needs_plan: waits for the named plan. deferred: the Owner set it aside. */
  state: "prepared" | "needs_plan" | "paused" | "deferred";
  line: string;
};

/** One chosen outcome, previewed from the Owner's own details: what its agent will make, from what, and what stays open. */
export type SelectionPreview = {
  outcome: OutcomeId;
  title: string;
  agentName: string;
  primary: boolean;
  state: OtherPreview["state"];
  /** The plan that opens it, when the verified plan doesn't. */
  planName: string | null;
  /** "Sales will prepare a quote request for cleans every two weeks." */
  makes: string;
  sections: PreviewSection[];
  decisions: string[];
  /** The Owner's own details it was made from, and where each came from. */
  uses: { label: string; value: string }[];
  /** What it will not do. */
  limits: string[];
  /** The setup step where its details are changed. */
  editStep: "outcome" | "essentials" | "context";
};

export type Preview = { primary: PrimaryPreview | null; others: OtherPreview[]; selections: SelectionPreview[] };

type Inputs = {
  company: string;
  priority: Priority | null;
  secondary: readonly Priority[];
  deferred?: readonly Priority[];
  answers: Record<string, string | string[]>;
  facts: Record<string, string | string[] | undefined>;
  access: readonly OutcomeAccess[];
  coverage?: Pick<Coverage, "recommended">;
  records?: Known["records"];
  /** Customers with a recent visit and no recurring plan, counted from records. */
  oneTimeCustomers?: number;
};

const str = (value: string | string[] | undefined) => (typeof value === "string" && value !== "unsure" && value.trim() ? value.trim() : null);
const list = (value: string | string[] | undefined) => (Array.isArray(value) ? value : typeof value === "string" && value && value !== "unsure" ? [value] : []);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const ROLE_TITLES: Record<string, string> = { residential_cleaner: "Residential cleaner", commercial_cleaner: "Commercial cleaner", turnover_cleaner: "Turnover cleaner", team_lead: "Cleaning team lead" };
const DAY_WORDS: Record<string, string> = { weekdays: "Weekdays", weekends: "Weekends", evenings: "Evenings", overnight: "Overnight" };
const FREQUENCY_WORDS: Record<string, string> = { weekly: "weekly", biweekly: "every two weeks", semimonthly: "twice a month", monthly: "monthly" };
type Cadence = "weekly" | "biweekly" | "monthly";
const CADENCE_WORDS: Record<Cadence, string> = { weekly: "every week", biweekly: "every two weeks", monthly: "every month" };
const cadenceOf = (input: Inputs): Cadence | null => {
  const value = str(input.answers["services.cadence"]);
  return value === "weekly" || value === "biweekly" || value === "monthly" ? value : null;
};
/** What the form asks so a price can be worked out the way the Owner prices. Never a price. */
const BASIS_ASKS: Record<string, string> = { bed_bath: "Bedrooms and bathrooms", square_foot: "Square footage", hourly: "Home size and condition, to estimate the hours", flat: "Home size", custom: "Home size and anything unusual", quote_only: "Home size, and photos if they have them" };

type Body = Omit<PrimaryPreview, "outcome" | "label" | "after">;

function recruiterPreview(input: Inputs): Body {
  const a = input.answers;
  const title = ROLE_TITLES[str(a["hiring.role"]) ?? ""] ?? "Cleaner";
  const openings = str(a["hiring.openings"]);
  const engagement = str(a["hiring.engagement"]);
  const days = list(a["hiring.days"]).map((day) => DAY_WORDS[day]).filter(Boolean);
  const pay = payWords(a);
  const frequency = FREQUENCY_WORDS[str(a["hiring.payFrequency"]) ?? ""] ?? null;
  const place = str(input.facts["company.location"]) ?? str(input.facts["company.areas"]);
  const categories = list(input.facts["services.categories"]);
  const contractor = engagement === "contractor";
  const decisions: string[] = [];
  if (openings === null) decisions.push("How many openings this role has");
  if (engagement !== "employee" && engagement !== "contractor") decisions.push(engagement === "subcontractor_company" ? "How this role is engaged: a subcontractor company isn't an employee or a contractor agreement" : "Employee or independent contractor, for this role");
  if (!days.length) decisions.push("Which days this role works");
  if (!pay) decisions.push("How this role is paid, and how much");
  else if (!frequency) decisions.push("How often this role is paid");
  // Governing law is asked in Recruiter, never taken from the business address (lib/recruiter/onboarding.ts).
  if (engagement === "employee" || engagement === "contractor") decisions.push("Which state's law governs the agreement");
  const application = ["Name, phone and email", "Days and hours you can usually work", "Reliable transportation to each job", ...(contractor ? ["Your own cleaning supplies and equipment"] : []), ...(categories.includes("commercial") ? ["Evenings after business hours"] : []), ...(categories.includes("short_term_rental") ? ["Same-day turnovers"] : [])];
  const document = engagement === "employee" ? "Employee offer letter" : engagement === "contractor" ? "Independent contractor agreement" : null;
  return {
    title: `${title}${openings ? ` · ${openings === "0" ? "pipeline, no current opening" : `${openings} ${openings === "1" ? "opening" : "openings"}`}` : ""}`,
    sections: [
      { heading: "Role", lines: [`${title} for ${input.company}`, ...(place ? [`Works in ${place}`] : []), ...(days.length ? [days.join(", ")] : []), engagement === "employee" ? "Employee" : contractor ? "Independent contractor" : "Employee or contractor: your decision"] },
      { heading: "Application asks for", lines: application },
      { heading: "Screening questions", lines: ["Do you have reliable transportation to get to each job?", ...(contractor ? ["Can you bring your own cleaning supplies and equipment?"] : []), ...(categories.includes("commercial") ? ["Can you work evenings after business hours?"] : [])] },
      {
        heading: document ?? "Agreement",
        lines: document
          ? [`${document}: ${title}`, ...(pay ? [`Pay: ${pay}${frequency ? `, paid ${frequency}` : ""}`] : []), "Drafted from your approved template, or Selestial's standard one. Never signed, issued or sent for you."]
          : ["Waits for your choice of employee or independent contractor. Nothing is drafted as either until you choose."],
      },
    ],
    decisions,
  };
}

function salesPreview(input: Inputs): Body {
  const categories = list(input.facts["services.categories"]);
  const commercial = categories.includes("commercial");
  const residential = categories.length === 0 || categories.some((value) => value !== "commercial");
  const names = categories.map((value) => CATEGORY_CHOICES.find((row) => row.value === value)?.label ?? value);
  const cadence = cadenceOf(input);
  const basis = str(input.answers["pricing.basis"]);
  const priced = (input.records?.activeServices ?? 0) > 0;
  const decisions = [priced ? "Which published services the form offers" : "Your rates: example prices are never shown to customers. You approve every price in Sales."];
  const size = residential ? [basis && BASIS_ASKS[basis] ? BASIS_ASKS[basis] : "Home size", cadence ? `How often: ${CADENCE_WORDS[cadence]} is offered first` : "How often"] : [];
  return {
    title: commercial && !residential ? "Commercial quote request" : cadence ? `Quote request for cleans ${CADENCE_WORDS[cadence]}` : "Quote request form",
    sections: [
      { heading: "Services offered", lines: names.length ? names : ["The services you confirm"] },
      { heading: "The form asks for", lines: ["Name, phone and email", "Service address", ...(residential ? (cadence || basis ? size : ["Home size and how often"]) : []), ...(commercial ? ["Business name and type of space", "A walkthrough time, or a quote by email"] : [])] },
      ...(priced ? [] : [{ heading: "Price", lines: ["Customers ask for a quote. No price is shown until you publish one."] }]),
      { heading: "Answers to common questions", lines: ["Drafted only from what you've approved, for your review"] },
    ],
    decisions,
  };
}

function dispatchPreview(input: Inputs): Body {
  const r = input.records;
  const visits = r?.upcomingJobs ?? 0;
  const cleaners = r?.readyCleaners ?? 0;
  return {
    title: visits ? `Coverage review of ${plural(visits, "upcoming visit")}` : "Coverage readiness review",
    sections: [
      { heading: "What it reads", lines: [visits ? `${plural(visits, "visit")} in the next two weeks` : "No upcoming visits on record yet", cleaners ? `${plural(cleaners, "cleaner")} ready for work` : "No cleaners ready for work yet"] },
      { heading: "What you get", lines: [visits ? "Each visit that still needs a cleaner, by date" : "The exact things to add before Dispatch can cover a visit", "Cleaners missing their availability"] },
    ],
    decisions: [...(cleaners ? [] : ["Who your cleaners are, and the hours they can work"]), ...(visits ? [] : ["Your upcoming visits, added or imported"])],
  };
}

function retentionPreview(input: Inputs): Body {
  const cadence = cadenceOf(input);
  const lapse = str(input.answers["retention.lapse"]);
  const channels = list(input.answers["retention.channels"]).map((value) => CHANNEL_WORDS[value]).filter(Boolean);
  const eligible = input.oneTimeCustomers ?? 0;
  return {
    title: cadence ? `Follow-up plan: back ${CADENCE_WORDS[cadence]}` : "Customer follow-up plan",
    sections: [
      { heading: "Who it covers today", lines: [eligible ? `${plural(eligible, "customer")} with a recent visit and no recurring plan` : "Nobody yet: there is no visit history on record. Import customers and visits, or it applies to future ones."] },
      { heading: "When", lines: [`After ${lapse ?? PLAN_LAPSE_DAYS} days without a visit${lapse ? "" : " (a starting point for you to confirm)"}`] },
      { heading: "Draft message", lines: [planMessage(input.company, cadence)] },
      ...(channels.length ? [{ heading: "Channels", lines: channels }] : []),
    ],
    decisions: [...(cadence ? [] : ["How often you'd like customers to come back"]), ...(lapse ? [] : ["How long without a visit before Retention suggests reaching out"]), ...(channels.length ? [] : ["How Retention may reach past customers"])],
  };
}

const MARKETING_CHANNELS: Record<string, string> = { email: "Email to past customers", social: "Social media", google_business: "Google Business Profile", print: "Flyers or mailers" };
function marketingPreview(input: Inputs): Body {
  const offer = str(input.answers["marketing.offer"]);
  const channels = list(input.answers["marketing.channels"]).map((value) => MARKETING_CHANNELS[value]).filter(Boolean);
  const area = str(input.facts["company.areas"]) ?? str(input.facts["company.location"]);
  return {
    title: offer ? `Campaign brief: ${offer}` : "Campaign brief",
    sections: [
      { heading: "In the brief", lines: [offer ? `Goal: promote ${offer}` : "Goal: yours to choose", ...(area ? [`Area: ${area}`] : []), "Tracking, so results are counted"] },
      ...(channels.length ? [{ heading: "Shared through", lines: channels }] : []),
    ],
    decisions: [...(offer ? [] : ["Which service to promote"]), ...(channels.length ? [] : ["Where you'd share it"])],
  };
}

const SEGMENT_WORDS: Record<string, string> = { offices: "Offices", medical: "Medical and dental", property_managers: "Property managers", schools: "Schools and daycares", retail: "Retail and restaurants", gyms: "Gyms and studios" };
function prospectorPreview(input: Inputs): Body {
  const segments = list(input.answers["prospector.segments"]).map((value) => SEGMENT_WORDS[value]).filter(Boolean);
  const commercial = list(input.facts["services.categories"]).includes("commercial");
  const area = str(input.facts["company.areas"]) ?? str(input.facts["company.location"]);
  return {
    title: "Commercial targeting strategy",
    sections: [
      { heading: "Businesses to approach", lines: segments.length ? segments : ["Suggested from your published commercial services, for you to choose"] },
      ...(area ? [{ heading: "Where", lines: [area] }] : []),
      { heading: "Before anything is sent", lines: ["You confirm the strategy", "You approve the first email"] },
    ],
    decisions: [...(segments.length ? [] : ["Which kinds of business you want"]), ...(commercial ? [] : ["A commercial service Prospector may offer"]), "Your business name and postal address, which every prospecting email must carry"],
  };
}

const ESCALATE_WORDS: Record<string, string> = { complaints: "Complaints about a clean", refunds: "Refund or credit requests", damage: "Damage reports", cancellations: "Cancellations" };
function carePreview(input: Inputs): Body {
  const escalate = list(input.answers["care.escalate"]).map((value) => ESCALATE_WORDS[value]).filter(Boolean);
  return {
    title: "Care Playbook check",
    sections: [
      { heading: "What it checks", lines: ["Whether each policy Care answers from is set", "Who Care brings in when only a person can decide"] },
      ...(escalate.length ? [{ heading: "Always comes to you", lines: escalate }] : []),
    ],
    decisions: ["How much notice a customer gives to change or cancel", "Who Care hands a request to"],
  };
}

const EVIDENCE_WORDS: Record<string, string> = { checklist: "The completed checklist. No photos", checklist_photos_optional: "The checklist. Photos are suggested, not required", checklist_photos: "The checklist and photos" };
function qualityPreview(input: Inputs): Body {
  const categories = list(input.facts["services.categories"]);
  const evidence = str(input.answers["quality.evidence"]);
  const commercialOnly = categories.length > 0 && categories.every((value) => value === "commercial" || value === "post_construction");
  const rentals = categories.length > 0 && categories.every((value) => value === "short_term_rental");
  const names = categories.map((value) => CATEGORY_CHOICES.find((row) => row.value === value)?.label ?? value);
  return {
    title: "One company quality standard",
    sections: [
      { heading: "Starts from", lines: [commercialOnly ? "The commercial template" : rentals ? "The rental turnover template" : "The recurring home cleaning template"] },
      { heading: "A finished clean shows", lines: [evidence && EVIDENCE_WORDS[evidence] ? EVIDENCE_WORDS[evidence] : "The checklist. Photos are suggested, not required"] },
      { heading: "Covers", lines: [`One standard for the whole company${names.length > 1 ? `. You also clean ${names.slice(1).join(", ").toLowerCase()}: add a standard for those in Quality if they differ` : ""}`] },
    ],
    decisions: [...(evidence ? [] : ["What a cleaner should show when a clean is done"])],
  };
}

const BODY: Record<OutcomeId, (input: Inputs) => Body> = { sales: salesPreview, recruiter: recruiterPreview, dispatch: dispatchPreview, retention: retentionPreview, marketing: marketingPreview, prospector: prospectorPreview, care: carePreview, quality: qualityPreview };

/** What each agent will make, in one sentence that names nothing it doesn't make. */
function makes(outcome: OutcomeId, agentName: string, input: Inputs): string {
  const cadence = cadenceOf(input);
  const visits = input.records?.upcomingJobs ?? 0;
  switch (outcome) {
    case "sales":
      return `${agentName} will prepare a quote form${cadence ? ` for cleans ${CADENCE_WORDS[cadence]}` : ""} and answers to common questions.`;
    case "recruiter":
      return `${agentName} will draft your role, its application and screening questions${["employee", "contractor"].includes(str(input.answers["hiring.engagement"]) ?? "") ? ", and the role's document" : ""}.`;
    case "dispatch":
      return visits ? `${agentName} will check who covers your ${plural(visits, "upcoming visit")}.` : `${agentName} will list exactly what it needs before it can cover a visit.`;
    case "retention":
      return `${agentName} will draft a follow-up plan and message${cadence ? ` for customers who could come back ${CADENCE_WORDS[cadence]}` : ""}.`;
    case "marketing":
      return `${agentName} will start a private campaign brief${str(input.answers["marketing.offer"]) ? ` for ${str(input.answers["marketing.offer"])}` : ""}.`;
    case "prospector":
      return `${agentName} will draft a commercial targeting strategy for you to confirm.`;
    case "care":
      return `${agentName} will check your playbook and list the policies only you can decide.`;
    case "quality":
      return `${agentName} will draft one quality standard for a finished clean.`;
  }
}

const LIMITS: Record<OutcomeId, string[]> = {
  sales: ["Nothing is published, and no price is shown, until you do it."],
  recruiter: ["No role opens and nobody is contacted until you open it."],
  dispatch: ["No visit is offered or assigned to anyone."],
  retention: ["No customer is contacted from setup."],
  marketing: ["Nothing is launched, posted or spent. Copy is written when you ask for it."],
  prospector: ["No list is bought, nobody is researched and nothing is sent."],
  care: ["No policy is chosen for you, and no refund is ever automatic."],
  quality: ["No clean is judged against it until you publish it."],
};

/** The Owner's own details each preview reads, so they can see where it came from and change it. */
function usesFor(outcome: OutcomeId, input: Inputs): SelectionPreview["uses"] {
  const out: SelectionPreview["uses"] = [];
  const names = list(input.facts["services.categories"]).map((value) => CATEGORY_CHOICES.find((row) => row.value === value)?.label ?? value);
  const cadence = cadenceOf(input);
  const place = str(input.facts["company.areas"]) ?? str(input.facts["company.location"]);
  if (["sales", "quality", "recruiter"].includes(outcome) && names.length) out.push({ label: "Who you clean for", value: names.join(", ") });
  if (["sales", "retention"].includes(outcome) && cadence) out.push({ label: "How often", value: CADENCE_WORDS[cadence] });
  if (["recruiter", "marketing", "prospector", "sales"].includes(outcome) && place) out.push({ label: "Where", value: place });
  if (outcome === "dispatch" && input.records) out.push({ label: "Your records", value: `${plural(input.records.upcomingJobs, "upcoming visit")}, ${plural(input.records.readyCleaners, "ready cleaner")}` });
  if (outcome === "retention" && input.records) out.push({ label: "Your records", value: `${plural(input.records.customers, "customer")}, ${plural(input.records.completedJobs, "recent visit")}` });
  return out;
}

/** The primary outcome's preview, in full. */
function primaryOf(input: Inputs, outcome: OutcomeId): PrimaryPreview {
  return { outcome, label: "Preview", after: "Created as drafts only after your plan is active. Nothing is published, sent or charged from this preview.", ...BODY[outcome](input) };
}

/** The private preview for this setup, from confirmed answers. */
export function previewFor(input: Inputs): Preview {
  if (!input.priority) return { primary: null, others: [], selections: [] };
  const primaryOutcome = outcomeOf(input.priority);
  const chosen = [...new Set([input.priority, ...input.secondary].map(outcomeOf))];
  const active = new Set(activeSelection({ priority: input.priority, secondary: input.secondary, deferred: input.deferred }).map(outcomeOf));
  const selections = chosen.map((id): SelectionPreview => {
    const access = input.access.find((row) => row.id === id);
    const agentName = access?.agentName ?? OUTCOMES[id].agent;
    const open = !access || access.state === "included";
    const planned = access?.state === "proposed" || access?.state === "upgrade";
    // The plan being recommended for the whole selection opens it too; otherwise the plan that would is named.
    const withPlan = planned && (input.coverage?.recommended ? (input.coverage.recommended.covers as readonly string[]).includes(id) : plannedWith(input.access, primaryOutcome, access!));
    const state: SelectionPreview["state"] = !active.has(id) ? "deferred" : access?.state === "paused" ? "paused" : open || withPlan ? "prepared" : "needs_plan";
    const body = BODY[id](input);
    return {
      outcome: id,
      title: OUTCOMES[id].title,
      agentName,
      primary: id === primaryOutcome,
      state,
      planName: open ? null : withPlan ? (input.coverage?.recommended?.name ?? access?.plan?.name ?? null) : (access?.plan?.name ?? null),
      makes: state === "deferred" ? "Set aside for later. Nothing is prepared for it." : state === "paused" ? access!.words : state === "needs_plan" ? (planned ? `Needs ${access!.plan?.name ?? "a plan"}. Nothing is prepared for it until then.` : (access?.words ?? "Not available today.")) : makes(id, agentName, input),
      sections: state === "deferred" ? [] : body.sections,
      decisions: state === "deferred" ? [] : body.decisions,
      uses: usesFor(id, input),
      limits: LIMITS[id],
      editStep: "context",
    };
  });
  const others: OtherPreview[] = selections.filter((row) => !row.primary).map((row) => ({ outcome: row.outcome, title: row.title, agentName: row.agentName, state: row.state, line: row.makes }));
  return { primary: primaryOf(input, primaryOutcome), others, selections };
}

/** Whether an outcome's plan is the same one the primary outcome needs (so activating it opens both). */
function plannedWith(access: readonly OutcomeAccess[], primary: OutcomeId, other: OutcomeAccess): boolean {
  const first = access.find((row) => row.id === primary);
  if (!first || first.state === "included") return first === undefined || other.id === primary;
  return first.plan?.id !== undefined && first.plan.id === other.plan?.id;
}
