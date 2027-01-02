/**
 * Functional areas: which parts of the business a member may work in, beyond their role
 * (docs/foundation/09-organization-model.md).
 *
 * The role still decides how much someone may do (Owner, Manager, Office). An area decides where. A member
 * with no `areas` set works everywhere their role reaches, until an Owner chooses otherwise under Settings › Office
 * team & access. Owners are never limited. Enforcement is in the company builders (convex/lib/builders.ts): a module
 * declares its area once through `areaBuilders`, and every read and write it registers is refused to a member whose
 * areas leave it out.
 *
 * Modules not listed are Operations, the day-to-day work: clients, visits, cleaners and messages. The other areas
 * need to look at those (an invoice is for a client's visit), so someone without Operations can look and not change:
 * their writes there are refused, except the few marked `anyArea`, which are the person's own (their notifications,
 * chat, drafts and requests for help) or judge the area themselves. convex/areaAccess.test.ts lists every one.
 */
import { userError } from "./errors";
import { literals } from "./statuses";
import type { Role } from "./roles";

export const AREAS = ["operations", "recruiting", "finance", "reporting", "admin"] as const;
export type Area = (typeof AREAS)[number];
export const areaValidator = literals(AREAS);

export const AREA_NAMES: Record<Area, string> = {
  operations: "Day-to-day work",
  recruiting: "Hiring",
  finance: "Revenue",
  reporting: "Reports",
  admin: "Connections and agents",
};

/**
 * What the Owner chooses between for someone (Settings › Office team & access), and what each holds. Connections and
 * agents is not a choice: it comes with every one, because day-to-day pages read it, and what matters in it only the
 * Owner can change.
 */
export const PARTS = ["operations", "recruiting", "finance", "reporting"] as const satisfies readonly Area[];
export type Part = (typeof PARTS)[number];
export const PART_WORDS: Record<Part, string> = {
  operations: "Clients, visits, cleaners and messages",
  recruiting: "Applicants, interviews and offers",
  finance: "Invoices, payments and expenses",
  reporting: "How the business is doing",
};
/** No limit. Revenue isn't in it: that is given by name and never comes along (lib/finance/authority.ts). */
export const EVERYTHING = ["operations", "recruiting", "reporting"] as const satisfies readonly Part[];

const same = (a: readonly Part[], b: readonly Part[]) => a.length === b.length && a.every((part) => b.includes(part));

/** The parts a member has. */
export function partsOf(areas: readonly string[] | null | undefined): Part[] {
  return areas ? PARTS.filter((part) => areas.includes(part)) : [...EVERYTHING];
}
/** What to keep for these parts. Everything is no limit at all, so what is added later is theirs too. */
export function areasFor(parts: readonly Part[]): Area[] | null {
  return same(parts, EVERYTHING) ? null : AREAS.filter((area) => area === "admin" || (parts as readonly Area[]).includes(area));
}

/**
 * The jobs an Owner can pick for someone, each a set of parts. Only the areas are kept, so a job added or changed here
 * later never moves anyone: `jobOf` finds the one that matches, or none ("Choose yourself").
 */
export const JOBS = [
  { id: "everything", name: "Everything", parts: EVERYTHING },
  { id: "dispatcher", name: "Dispatcher", parts: ["operations"] },
  { id: "bookkeeper", name: "Bookkeeper", parts: ["finance", "reporting"] },
  { id: "hiring", name: "Hiring", parts: ["recruiting"] },
] as const satisfies readonly { id: string; name: string; parts: readonly Part[] }[];
export type JobId = (typeof JOBS)[number]["id"];

export function jobOf(areas: readonly string[] | null | undefined): JobId | null {
  const has = partsOf(areas);
  return JOBS.find((job) => same(job.parts, has))?.id ?? null;
}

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
  recurringMoney: "finance",
  quickbooks: "finance",
  quickbooksSync: "finance",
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

export const LOOK_ONLY_WORDS = "You can look at day-to-day work, but not change it. Ask the Owner if you need to.";

/** Whether this member may change things in this area. No area is Operations, which someone without it may only look at. */
export function memberMayChange(member: { areas?: readonly string[]; scope?: unknown }, role: Role, area: Area | undefined): boolean {
  if (!memberMayUse(member, role, area)) return false;
  return area !== undefined || role === "owner" || !member.areas || member.areas.includes("operations");
}

/** Refuses a change outside the member's areas, saying which. */
export function refuseChange(member: { areas?: readonly string[]; scope?: unknown }, role: Role, area: Area | undefined): void {
  if (memberMayChange(member, role, area)) return;
  throw userError(area && area !== "operations" ? outsideAreaWords(area) : LOOK_ONLY_WORDS, "not_allowed");
}
