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
import { OUTCOMES, outcomeOf, type OutcomeAccess, type OutcomeId } from "./outcomes";
import { payWords } from "./path";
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
  /** prepared: drafted with the build. set_up_later: started in its own workspace. needs_plan: waits for the named plan. */
  state: "prepared" | "set_up_later" | "needs_plan" | "paused";
  line: string;
};

export type Preview = { primary: PrimaryPreview | null; others: OtherPreview[] };

type Inputs = {
  company: string;
  priority: Priority | null;
  secondary: readonly Priority[];
  answers: Record<string, string | string[]>;
  facts: Record<string, string | string[]>;
  access: readonly OutcomeAccess[];
};

const str = (value: string | string[] | undefined) => (typeof value === "string" && value !== "unsure" && value.trim() ? value.trim() : null);
const list = (value: string | string[] | undefined) => (Array.isArray(value) ? value : typeof value === "string" && value ? [value] : []);

const ROLE_TITLES: Record<string, string> = { residential_cleaner: "Residential cleaner", commercial_cleaner: "Commercial cleaner", turnover_cleaner: "Turnover cleaner", team_lead: "Cleaning team lead" };
const DAY_WORDS: Record<string, string> = { weekdays: "Weekdays", weekends: "Weekends", evenings: "Evenings", overnight: "Overnight" };
const FREQUENCY_WORDS: Record<string, string> = { weekly: "weekly", biweekly: "every two weeks", semimonthly: "twice a month", monthly: "monthly" };
// Planner-covered outcomes: drafted with the build. The rest start in their own workspace (lib/activation/plan.ts plannerCovers).
const PREPARED: readonly OutcomeId[] = ["sales", "recruiter", "dispatch", "retention"];

function recruiterPreview(input: Inputs): Omit<PrimaryPreview, "outcome" | "label" | "after"> {
  const a = input.answers;
  const title = ROLE_TITLES[str(a["hiring.role"]) ?? ""] ?? "Cleaner";
  const openings = str(a["hiring.openings"]);
  const engagement = str(a["hiring.engagement"]);
  const days = list(a["hiring.days"]).map((day) => DAY_WORDS[day]).filter(Boolean);
  const pay = payWords(a);
  const frequency = FREQUENCY_WORDS[str(a["hiring.payFrequency"]) ?? ""] ?? null;
  const place = str(input.facts["company.location"] as string) ?? str(input.facts["company.areas"] as string);
  const categories = list(input.facts["services.categories"]);
  const contractor = engagement === "contractor";
  const decisions: string[] = [];
  if (openings === null) decisions.push("How many openings this role has");
  if (engagement !== "employee" && engagement !== "contractor") decisions.push(engagement === "subcontractor_company" ? "How this role is engaged: a subcontractor company isn't an employee or a contractor agreement" : "Employee or independent contractor, for this role");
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

function salesPreview(input: Inputs): Omit<PrimaryPreview, "outcome" | "label" | "after"> {
  const categories = list(input.facts["services.categories"]);
  const commercial = categories.includes("commercial");
  const residential = categories.length === 0 || categories.some((value) => value !== "commercial");
  const names = categories.map((value) => CATEGORY_CHOICES.find((row) => row.value === value)?.label ?? value);
  const decisions = ["Your rates: example prices are never shown to customers. You approve every price in Sales."];
  return {
    title: commercial && !residential ? "Commercial quote request" : "Quote request form",
    sections: [
      { heading: "Services offered", lines: names.length ? names : ["The services you confirm"] },
      { heading: "The form asks for", lines: ["Name, phone and email", "Service address", ...(residential ? ["Home size and how often"] : []), ...(commercial ? ["Business name and type of space", "A walkthrough time, or a quote by email"] : [])] },
      { heading: "Answers to common questions", lines: ["Drafted only from what you've approved, for your review"] },
    ],
    decisions,
  };
}

/** The primary outcome's preview, for the two outcomes setup previews in full today: hiring and quotes. */
function primaryOf(input: Inputs, outcome: OutcomeId): PrimaryPreview | null {
  const after = "Created as drafts only after your plan is active. Nothing is published, sent or charged from this preview.";
  if (outcome === "recruiter") return { outcome, label: "Preview", after, ...recruiterPreview(input) };
  if (outcome === "sales") return { outcome, label: "Preview", after, ...salesPreview(input) };
  return null;
}

/** The private preview for this setup, from confirmed answers. */
export function previewFor(input: Inputs): Preview {
  if (!input.priority) return { primary: null, others: [] };
  const primaryOutcome = outcomeOf(input.priority);
  const chosen = [...new Set([input.priority, ...input.secondary].map(outcomeOf))];
  const others: OtherPreview[] = chosen
    .filter((id) => id !== primaryOutcome || !["recruiter", "sales"].includes(id))
    .map((id) => {
      const access = input.access.find((row) => row.id === id);
      const name = access?.agentName ?? OUTCOMES[id].agent;
      if (access?.state === "paused") return { outcome: id, title: OUTCOMES[id].title, agentName: name, state: "paused", line: access.words };
      if (access && access.state !== "included" && access.state !== "proposed" && access.state !== "upgrade") return { outcome: id, title: OUTCOMES[id].title, agentName: name, state: "needs_plan", line: access.words };
      if (access && (access.state === "upgrade" || access.state === "proposed") && !plannedWith(input.access, primaryOutcome, access)) return { outcome: id, title: OUTCOMES[id].title, agentName: name, state: "needs_plan", line: `Needs ${access.plan?.name ?? "a plan"}.` };
      if (!PREPARED.includes(id)) return { outcome: id, title: OUTCOMES[id].title, agentName: name, state: "set_up_later", line: `In ${name}: ${OUTCOMES[id].promise.charAt(0).toLowerCase()}${OUTCOMES[id].promise.slice(1)}` };
      // Quotes beside another first outcome still get their own short preview: what the form asks for.
      if (id === "sales") {
        const sales = salesPreview(input);
        const asks = sales.sections.find((section) => section.heading === "The form asks for")?.lines ?? [];
        return { outcome: id, title: OUTCOMES[id].title, agentName: name, state: "prepared", line: `Preview: ${sales.title.toLowerCase()} asking for ${asks.map((line) => line.charAt(0).toLowerCase() + line.slice(1)).join("; ")}. Prices stay yours to approve.` };
      }
      return { outcome: id, title: OUTCOMES[id].title, agentName: name, state: "prepared", line: OUTCOMES[id].promise };
    });
  return { primary: primaryOf(input, primaryOutcome), others };
}

/** Whether an outcome's plan is the same one the primary outcome needs (so activating it opens both). */
function plannedWith(access: readonly OutcomeAccess[], primary: OutcomeId, other: OutcomeAccess): boolean {
  const first = access.find((row) => row.id === primary);
  if (!first || first.state === "included") return false;
  return first.plan?.id !== undefined && first.plan.id === other.plan?.id;
}

/**
 * The plan to activate before this setup can be built: the plan the primary outcome needs, when it's one anyone can buy
 * today. Null when the verified plan already includes it (build straight away) or when no plan on sale includes it.
 */
export function planToActivate(access: readonly OutcomeAccess[], priority: Priority | null): { id: string; name: string; monthlyCents: number | null } | null {
  if (!priority) return null;
  const row = access.find((item) => item.id === outcomeOf(priority));
  return row && (row.state === "proposed" || row.state === "upgrade") && row.plan ? row.plan : null;
}
