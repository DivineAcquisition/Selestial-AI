/**
 * Functional areas: which parts of the business a member may work in, beyond their role
 * (docs/foundation/09-organization-model.md).
 *
 * The role still decides how much someone may do (Owner, Manager, Office). An area decides where. A member
 * with no `areas` set works everywhere their role reaches: every company today, and every member until an
 * Owner chooses otherwise. Owners are never limited. Enforcement is in the company builders
 * (convex/lib/builders.ts): a module declares its area once through `areaBuilders`, and every read and write
 * it registers is refused to a member whose areas leave it out. Modules not listed are Operations.
 */
import { literals } from "./statuses";
import type { Role } from "./roles";

export const AREAS = ["operations", "recruiting", "finance", "reporting", "admin"] as const;
export type Area = (typeof AREAS)[number];
export const areaValidator = literals(AREAS);

export const AREA_NAMES: Record<Area, string> = {
  operations: "Operations",
  recruiting: "Recruiting",
  finance: "Revenue",
  reporting: "Reporting",
  admin: "Administration",
};

/**
 * The modules outside Operations, by file. convex/areas.test.ts checks each one registers its functions
 * through areaBuilders with this area, and that no other module claims an area.
 */
export const AREA_MODULES: Readonly<Record<string, Exclude<Area, "operations">>> = {
  finance: "finance",
  financeMessages: "finance",
  financeSquare: "finance",
  financeStripe: "finance",
  financeAutopay: "finance",
  paymentHolds: "finance",
  expenses: "finance",
  teamPay: "finance",
  payRelease: "finance",
  payTexts: "finance",
  connectPay: "finance",
  ownStripe: "finance",
  stripeSignIn: "finance",
  payAch: "finance",
  payAutopay: "finance",
  cleanerPay: "finance",
  clientBilling: "finance",
  quickbooks: "finance",
  messagingFunds: "finance",
  applications: "recruiting",
  applicantSearch: "recruiting",
  hiringAgreement: "recruiting",
  hiringPath: "recruiting",
  phoneScreens: "recruiting",
  screeningRules: "recruiting",
  applicantBriefs: "recruiting",
  applicationForms: "recruiting",
  interviews: "recruiting",
  hiringNeeds: "recruiting",
  hiringOffers: "recruiting",
  recruiter: "recruiting",
  recruiterAutomation: "recruiting",
  recruiterDrafts: "recruiting",
  recruiterFindings: "recruiting",
  recruiterMailbox: "recruiting",
  recruiterOffer: "recruiting",
  recruiterOnboarding: "recruiting",
  recruiterPossible: "recruiting",
  recruiterRoles: "recruiting",
  recruiterSetup: "recruiting",
  recruiterTools: "recruiting",
  workflowsRecruiter: "recruiting",
  impact: "reporting",
  performance: "reporting",
  valueReport: "reporting",
  cleanerPerformance: "reporting",
  integrations: "admin",
  connectors: "admin",
  permissions: "admin",
  approvalRules: "admin",
  controls: "admin",
  agentRuntime: "admin",
  agentAccess: "admin",
  dataRights: "admin",
};

/** Whether this member may use this area. Owners always may; no areas set means every area. */
export function memberMayUse(member: { areas?: readonly string[]; scope?: unknown }, role: Role, area: Area | undefined): boolean {
  if (!area || role === "owner") return true;
  // A Supervisor runs buildings and nothing else. Hiring and administration cover every branch at once, so someone
  // limited to some of them has neither.
  if (role === "supervisor") return area === "operations";
  if (member.scope && (area === "recruiting" || area === "admin")) return false;
  if (!member.areas) return true;
  return member.areas.includes(area);
}

export function outsideAreaWords(area: Area): string {
  return `Your access doesn't include ${AREA_NAMES[area]}. Ask the Owner if you need it.`;
}
