/**
 * Client inbox triage: Launch's front door for clients' messages (the Owner's decision of December 12, 2026; built
 * December 17). It is a plan feature (`PLAN_FEATURES.client_triage`), not the Care agent: it isn't counted as an agent,
 * isn't sold as Care, and does only three things with Care's own reading and workflows:
 *
 *   - answers a client's routine question about their visits from the booking records (`care.answer_question`);
 *   - passes a booking change (a reschedule, or skipping one visit) to Dispatch, and tells the client (`care.hand_off`,
 *     `care.acknowledge`);
 *   - brings everything else to a person, with any approved company knowledge that may answer it, and tells the client.
 *
 * Nothing else Care can do (changing preferences, access, plans, fees, extras, invoice links) is open to it: those
 * actions stay refused by `authorityFor`, so a workflow that reaches for one hands the request to a person instead.
 * On Operate and Expand the full Care agent runs and none of this applies.
 */
import type { Doc } from "../../_generated/dataModel";
import { agentReleased, planIncludesFeature } from "../billing/catalog";
import { agentVerdict, verifiedPlan } from "../billing/access";

/** The only Care actions triage may take. */
export const TRIAGE_ACTIONS: readonly string[] = ["care.answer_question", "care.acknowledge", "care.hand_off"];

/**
 * Whether this company's client messages are handled by triage: its plan has client triage and not the Care agent, and
 * Care's workflows are released. A company with no plan, or one whose plan includes Care, never is.
 */
export function onTriage(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>): boolean {
  const plan = verifiedPlan(company);
  if (!plan || !planIncludesFeature(plan, "client_triage")) return false;
  if (!agentReleased("customer-care")) return false;
  return !agentVerdict(company, "customer-care").ok;
}

/** Whether triage may take this action for this company. */
export function triageAllows(company: Pick<Doc<"companies">, "plan"> & Partial<Pick<Doc<"companies">, "agentBonuses">>, action: string): boolean {
  return TRIAGE_ACTIONS.includes(action) && onTriage(company);
}
