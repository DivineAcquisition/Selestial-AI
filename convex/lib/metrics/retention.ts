/**
 * Recurring client retention. Pure.
 *
 * Clients, not plans: a client with a plan in each plan system (servicePlans and the Sales recurringPlans) is one
 * client. Each plan's state on a calendar day is read from its own dates: its start, its end, and the pauses known
 * for it. A client's state on a day follows this precedence across their plans:
 *
 *   active  > paused > unknown > ended
 *
 * "unknown" is a plan that ended without a recorded end date: when it ended cannot be told, so it is never counted as
 * retained or as churned, and the result says how many there are.
 *
 * Beginning cohort: distinct clients active at the opening boundary (the period's first day). Retention: the share of
 * that cohort active at the closing boundary (its last day). Churn: the share whose relationships all ended. Paused
 * and unresolved clients are reported apart, so retention and churn need not sum to 100%. New and returning clients
 * are counted on their own and never enter the original cohort.
 */

export type PlanHistory = {
  id: string;
  customerId: string;
  system: "service_plan" | "recurring_plan";
  /** First day of service, YYYY-MM-DD. */
  startDay: string;
  /** First day no longer in service. Null while it runs, or when it ended and the date was not recorded. */
  endDay: string | null;
  /** Not started yet: set up but never begun. */
  notStarted: boolean;
  ended: boolean;
  pauses: readonly { from: string; until: string | null }[];
  /** Estimated value a month, when both price and frequency are known. An estimate, never delivered revenue. */
  monthlyCents: number | null;
};

export type ClientState = "active" | "paused" | "unknown" | "ended" | "absent";
const RANK: Record<ClientState, number> = { active: 4, paused: 3, unknown: 2, ended: 1, absent: 0 };

export function planStateOn(plan: PlanHistory, day: string): ClientState {
  if (plan.notStarted || day < plan.startDay) return "absent";
  if (plan.endDay !== null && day >= plan.endDay) return "ended";
  if (plan.ended && plan.endDay === null) return "unknown";
  if (plan.pauses.some((p) => p.from <= day && (p.until === null || day < p.until))) return "paused";
  return "active";
}

export function clientStates(plans: readonly PlanHistory[], day: string): Map<string, ClientState> {
  const out = new Map<string, ClientState>();
  for (const plan of plans) {
    const state = planStateOn(plan, day);
    const held = out.get(plan.customerId) ?? "absent";
    if (RANK[state] > RANK[held]) out.set(plan.customerId, state);
    else if (!out.has(plan.customerId)) out.set(plan.customerId, held);
  }
  return out;
}

export type Retention = {
  cohort: number;
  retained: number;
  paused: number;
  ended: number;
  unknown: number;
  /** Clients whose history at the opening boundary cannot be told (an end with no date). Outside the cohort, and counted. */
  unresolvedAtOpening: number;
  newClients: number;
  returning: number;
  activeAtEnd: number;
  activePlansAtEnd: number;
  lostMonthlyCents: number;
  lostMonthlyKnown: number;
  members: { retained: string[]; paused: string[]; ended: string[]; unknown: string[]; newClients: string[]; returning: string[] };
};

export function retentionBetween(plans: readonly PlanHistory[], openingDay: string, closingDay: string): Retention {
  const opening = clientStates(plans, openingDay);
  const closing = clientStates(plans, closingDay);
  const members: Retention["members"] = { retained: [], paused: [], ended: [], unknown: [], newClients: [], returning: [] };
  const cohort = [...opening].filter(([, state]) => state === "active").map(([id]) => id);
  const inCohort = new Set(cohort);
  for (const id of cohort) {
    const state = closing.get(id) ?? "ended";
    if (state === "active") members.retained.push(id);
    else if (state === "paused") members.paused.push(id);
    else if (state === "unknown") members.unknown.push(id);
    else members.ended.push(id);
  }
  const firstStart = new Map<string, string>();
  for (const plan of plans) if (!plan.notStarted && (!firstStart.has(plan.customerId) || plan.startDay < firstStart.get(plan.customerId)!)) firstStart.set(plan.customerId, plan.startDay);
  for (const [id, state] of closing) {
    if (state !== "active" || inCohort.has(id)) continue;
    if ((firstStart.get(id) ?? openingDay) >= openingDay) members.newClients.push(id);
    else members.returning.push(id);
  }
  let lostMonthlyCents = 0;
  let lostMonthlyKnown = 0;
  const ended = new Set(members.ended);
  for (const plan of plans) {
    if (!ended.has(plan.customerId) || plan.monthlyCents === null || planStateOn(plan, openingDay) !== "active") continue;
    lostMonthlyCents += plan.monthlyCents;
    lostMonthlyKnown += 1;
  }
  return {
    cohort: cohort.length,
    retained: members.retained.length,
    paused: members.paused.length,
    ended: members.ended.length,
    unknown: members.unknown.length,
    unresolvedAtOpening: [...opening.values()].filter((state) => state === "unknown").length,
    newClients: members.newClients.length,
    returning: members.returning.length,
    activeAtEnd: [...closing.values()].filter((state) => state === "active").length,
    activePlansAtEnd: plans.filter((plan) => planStateOn(plan, closingDay) === "active").length,
    lostMonthlyCents,
    lostMonthlyKnown,
    members,
  };
}

/** The original cohort through successive days: how many of it were still active on each. */
export function cohortCurve(plans: readonly PlanHistory[], openingDay: string, days: readonly string[]): { day: string; retained: number; cohort: number }[] {
  const cohort = [...clientStates(plans, openingDay)].filter(([, state]) => state === "active").map(([id]) => id);
  return days.map((day) => {
    const states = clientStates(plans, day);
    return { day, cohort: cohort.length, retained: cohort.filter((id) => states.get(id) === "active").length };
  });
}
