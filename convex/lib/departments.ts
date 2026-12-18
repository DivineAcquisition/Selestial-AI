/**
 * Departments organize the business; agents work inside them. This catalog is the one place that says
 * which agent belongs where, so a new agent is added here and appears everywhere without a redesign.
 */
import { literals, type Agent } from "./statuses";

export const DEPARTMENT_IDS = ["growth", "operations", "team"] as const;
export type DepartmentId = (typeof DEPARTMENT_IDS)[number];
export const departmentValidator = literals(DEPARTMENT_IDS);

export type Department = { id: DepartmentId; name: string; purpose: string; agents: readonly Agent[] };

/**
 * The three departments. They are departments, not lifecycle stages. Marketing joined Growth on December 5,
 * 2026 (docs/marketing/00-architecture.md). Team Coordinator was retired: Team is Recruiter alone, with the shared
 * Cleaners workspace. Prospector joined Growth on December 7, 2026 and was released on December 17, 2026 (docs/prospector/04-launch.md). The sidebar's own list of all eight is
 * src/lib/app/navigation.ts, and a test keeps the two in agreement.
 */
export const DEPARTMENTS: readonly Department[] = [
  { id: "growth", name: "Growth", purpose: "Customer interest, commercial accounts, bookings and lasting customer relationships.", agents: ["marketing", "prospector", "sales", "retention"] },
  { id: "operations", name: "Operations", purpose: "Staffing, service delivery, quality and customer care.", agents: ["dispatch", "quality", "customer-care"] },
  { id: "team", name: "Team", purpose: "Hiring, onboarding, readiness and availability.", agents: ["recruiter"] },
];

/** `built` is false until the agent's first workflow exists. Screens say "not built yet" instead of showing an idle agent. */
export const AGENT_PROFILES: Record<Agent, { name: string; responsibility: string; completion: string; built: boolean }> = {
  sales: {
    name: "Sales",
    responsibility: "Inquiries, quotes, follow-ups and bookings.",
    completion: "A suitable booking the company can fulfill, a clear decline, or a documented next step.",
    built: true,
  },
  recruiter: {
    name: "Recruiter",
    responsibility: "Applicants, interviews and onboarding.",
    completion: "An owner-approved cleaner ready for appropriate work, with availability and onboarding confirmed.",
    built: true,
  },
  dispatch: {
    name: "Dispatch",
    responsibility: "Assignments, coverage and service status.",
    completion: "An accepted assignment, communicated expectations and verified service status, with exceptions resolved or escalated.",
    built: true,
  },
  retention: {
    name: "Retention",
    responsibility: "Service concerns, recurring-service continuity, renewals and re-engagement.",
    completion: "A concern followed through to an outcome the customer confirmed, or recorded as it actually is.",
    built: true,
  },
  "customer-care": {
    name: "Care",
    responsibility: "Customer requests by text and email: understanding them, coordinating the action with the agent or system that owns it, and keeping the customer informed until it is resolved.",
    completion: "A customer request resolved with its outcome verified on the record and the customer told, or closed without action for a stated reason.",
    built: true,
  },
  marketing: {
    name: "Marketing",
    responsibility: "Campaign plans, launch packages, creative, organic content plans, research and read-only results. It prepares the work; the Owner launches it.",
    completion: "An approved campaign or content plan the Owner launched themselves, measured from the company's own bookings, with platform-reported figures kept apart.",
    built: true,
  },
  prospector: {
    name: "Prospector",
    responsibility: "Commercial acquisition: finding suitable businesses, identifying who buys cleaning, writing to them from the company's own mailbox, answering basic questions and qualifying replies. Qualified interest is handed to Sales.",
    completion: "A qualified commercial opportunity handed to Sales with its full context, a clear decline or opt-out respected, or an account set aside for a stated reason.",
    // Released by the Owner's decision of December 17, 2026 (docs/prospector/04-launch.md). Paid research, address
    // verification and sending still wait on the outside approvals listed there; until then each account says why.
    built: true,
  },
  quality: {
    name: "Quality",
    responsibility: "Service standards, completion reviews, quality investigations, correction scope and verification, and proposed improvements.",
    completion: "A visit reviewed against the standard that applied, a concern investigated to findings a person reviewed, and any correction verified, with the customer's own answer kept apart.",
    built: true,
  },
};

export function departmentOf(agent: Agent): Department {
  const found = DEPARTMENTS.find((department) => department.agents.includes(agent));
  if (!found) throw new Error(`Agent ${agent} has no department`);
  return found;
}
