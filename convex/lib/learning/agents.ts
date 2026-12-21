/**
 * The same evaluation mechanism for every agent (docs/learning/00-architecture.md § Agents).
 *
 * Each agent area is one of:
 *   - replay:          decisions can be captured, replayed through baseline and candidate with no side effects, and
 *                      scored against labelled cases (today: Sales quote follow-up);
 *   - read_only:       verified outcome records exist (intelligence/outcomes.ts), so outcomes can be measured, but no
 *                      side-effect-free decision adapter exists yet, so nothing is replayed;
 *   - not_instrumented: no outcome evidence is recorded for the agent's decisions. Its measures are absent, never 0%.
 *
 * Nothing here unlocks an agent, changes an entitlement or raises an autonomy level. A measure that does not meet
 * its sample rule is withheld, not rounded.
 */
import { WORKFLOWS } from "../../intelligence/outcomes";
import type { OutcomeWorkflow } from "../../intelligence/schema";
import { IMPROVEMENT_RULES } from "../../intelligence/improvement";

export type Support = "replay" | "read_only" | "not_instrumented";

export type AgentArea = {
  key: string;
  label: string;
  agent: string | null;
  support: Support;
  workflows: OutcomeWorkflow[];
  /** What evidence exists, and what is missing for the next level. */
  evidence: string;
  gap: string | null;
};

export const AGENT_AREAS: AgentArea[] = [
  { key: "sales", label: "Sales", agent: "sales", support: "replay", workflows: ["quote_follow_up"], evidence: "Quote follow-ups: the provider accepting the reminder, then the quote accepted, declined or expired (14 days).", gap: null },
  { key: "recruiter", label: "Recruiter", agent: "recruiter", support: "read_only", workflows: ["applicant_follow_up", "interview_coordination"], evidence: "Applicant reminders and interview invitations, with the form submitted, a reply, or the booking confirmed (7 days).", gap: "No decision adapter: applicant decisions are measured, not replayed. Applicant records never enter a shared dataset." },
  { key: "dispatch", label: "Dispatch", agent: "dispatch", support: "read_only", workflows: ["staffing_request"], evidence: "Staffing requests handed to Recruiter, with the shortfall closed by accepted assignments (14 days).", gap: "No decision adapter for offers and assignments." },
  { key: "care", label: "Care", agent: "customer-care", support: "read_only", workflows: ["customer_issue"], evidence: "Care steps carried out, with the request resolved on its evidence or closed by a person (14 days).", gap: "No decision adapter; complaint wording is never copied into datasets." },
  { key: "retention", label: "Retention", agent: "retention", support: "read_only", workflows: ["retention_outreach"], evidence: "Retention messages accepted by the provider, with an answer or a rebooking. Rebookings are associated, never counted as caused.", gap: "No decision adapter; causal claims need a planned trial." },
  { key: "quality", label: "Quality", agent: "quality", support: "not_instrumented", workflows: [], evidence: "Inspections and reviews are recorded, but no outcome record ties a Quality decision to what followed.", gap: "Needs an outcome definition (for example a re-clean avoided) before any measure is shown." },
  { key: "marketing", label: "Marketing", agent: "marketing", support: "not_instrumented", workflows: [], evidence: "Campaign activity exists; no verified outcome is recorded per decision.", gap: "Needs attribution rules before any measure is shown." },
  { key: "prospector", label: "Prospector", agent: "prospector", support: "not_instrumented", workflows: [], evidence: "Outreach and replies exist; no outcome record ties them to a decision.", gap: "Needs an outcome record for prospect replies and meetings." },
  { key: "finance", label: "Finance / Home", agent: null, support: "not_instrumented", workflows: [], evidence: "Invoices, payments and refunds are recorded, but no agent decides them, so there is nothing to evaluate.", gap: "No agent decisions to measure." },
];

export type OutcomeSignal = { companyId: string; workflow: string; state: string; open: boolean; legacy: boolean };

export type AreaMeasure = {
  key: string;
  label: string;
  support: Support;
  /** Closed rows with an outcome either way. */
  decided: number;
  companies: number;
  verified: number;
  notAchieved: number;
  unverifiable: number;
  open: number;
  legacy: number;
  /** Null when unsupported, or below the sample rule: shown as "not measured", never 0%. */
  verifiedRate: number | null;
  withheld: string | null;
  gap: string | null;
};

/**
 * Measures per area. `scope: "platform"` applies the shared rules (enough decided rows from enough companies);
 * `scope: "company"` is one company's private view of its own rows: the company rule is a sample size only, and
 * nothing it shows is shared or pooled.
 */
export function measureAreas(rows: OutcomeSignal[], scope: "platform" | "company", rules = IMPROVEMENT_RULES): AreaMeasure[] {
  return AGENT_AREAS.map((area) => {
    const mine = rows.filter((row) => (area.workflows as string[]).includes(row.workflow));
    const closed = mine.filter((row) => !row.open);
    const verified = closed.filter((row) => row.state === "verified").length;
    const notAchieved = closed.filter((row) => row.state === "not_achieved").length;
    const unverifiable = closed.filter((row) => row.state === "unverifiable").length;
    const decided = verified + notAchieved;
    const companies = new Set(mine.map((row) => row.companyId)).size;
    let withheld: string | null = null;
    if (area.support === "not_instrumented") withheld = "Not measured: no outcome evidence is recorded for this agent.";
    else if (decided < rules.minDecided) withheld = `Not measured yet: ${decided} decided of the ${rules.minDecided} needed.`;
    else if (scope === "platform" && companies < rules.minCompanies) withheld = `Not shown: fewer than ${rules.minCompanies} companies.`;
    return {
      key: area.key,
      label: area.label,
      support: area.support,
      decided,
      companies: scope === "platform" ? companies : Math.min(companies, 1),
      verified,
      notAchieved,
      unverifiable,
      open: mine.length - closed.length,
      legacy: mine.filter((row) => row.legacy).length,
      verifiedRate: withheld ? null : verified / decided,
      withheld,
      gap: area.gap,
    };
  });
}

/** The window each read-only workflow waits for its evidence, from the live tracker. */
export function windowDays(workflow: OutcomeWorkflow): number {
  return WORKFLOWS[workflow].windowDays;
}
