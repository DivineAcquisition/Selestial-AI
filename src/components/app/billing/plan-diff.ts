/**
 * What changes between the plan a company is on and another plan, from the Plan page's catalog
 * (convex/billing.ts planAndUsage): agents added or removed, the month's credits, team limits, running objectives and
 * features that work today. Only facts the catalog holds; nothing is estimated. Pure, so it can be tested directly.
 */

export type PlanDetails = {
  credits: number;
  limits: Record<"office_users" | "active_cleaners" | "locations", number> | null;
  objectives: number | null;
  objectivesBuilt: boolean;
  features: string[];
};
/** `details` may be missing from an older backend answer (the site can update before the backend): then nothing is said. */
export type DiffPlan = { id: string; name: string; details?: PlanDetails | null };
export type DiffAgent = { agent: string; name: string; released: boolean } & Record<string, unknown>;

export type Change =
  | { kind: "agents"; direction: "gain" | "loss"; agents: { agent: string; name: string }[] }
  | { kind: "amount"; direction: "gain" | "loss" | "same"; label: string; from: number | null; to: number; unit: string; soon?: boolean }
  | { kind: "features"; direction: "gain" | "loss"; names: string[] };

const LIMIT_LABEL: Record<keyof NonNullable<PlanDetails["limits"]>, { label: string; unit: string }> = {
  active_cleaners: { label: "Active cleaners", unit: "" },
  office_users: { label: "Office users", unit: "" },
  locations: { label: "Operating locations", unit: "" },
};

function agentsOn(plan: string, agents: DiffAgent[]) {
  return agents.filter((row) => row.released && row[plan] === true).map((row) => ({ agent: row.agent, name: row.name }));
}

function amount(label: string, from: number | null, to: number, unit: string, soon?: boolean): Change {
  const direction = from === null || to > from ? "gain" : to < from ? "loss" : "same";
  return { kind: "amount", direction, label, from, to, unit, soon };
}

/** Everything the target plan holds, for the current plan's card or when the company has no plan yet. */
export function included(target: DiffPlan): Change[] {
  return changes(null, target, []).filter((row) => row.kind !== "agents");
}

/** What moving from `current` to `target` adds and removes, gains first. With no current plan, what the plan holds. */
export function changes(current: DiffPlan | null, target: DiffPlan, agents: DiffAgent[]): Change[] {
  const out: Change[] = [];
  if (!target.details) return out;
  if (current) {
    const mine = new Set(agentsOn(current.id, agents).map((row) => row.agent));
    const theirs = agentsOn(target.id, agents);
    const added = theirs.filter((row) => !mine.has(row.agent));
    const kept = new Set(theirs.map((row) => row.agent));
    const removed = agentsOn(current.id, agents).filter((row) => !kept.has(row.agent));
    if (added.length) out.push({ kind: "agents", direction: "gain", agents: added });
    if (removed.length) out.push({ kind: "agents", direction: "loss", agents: removed });
  }
  const from = current?.details ?? null;
  const to = target.details;
  const features = (plan: PlanDetails | null) => plan?.features ?? [];
  out.push(amount("Selestial Credits a month", from ? from.credits : null, to.credits, "credits"));
  if (to.limits) {
    for (const key of Object.keys(LIMIT_LABEL) as (keyof typeof LIMIT_LABEL)[]) {
      out.push(amount(LIMIT_LABEL[key].label, from?.limits ? from.limits[key] : null, to.limits[key], LIMIT_LABEL[key].unit));
    }
  }
  if (to.objectives !== null) out.push(amount("Objectives running at once", from ? from.objectives : null, to.objectives, "", !to.objectivesBuilt));
  const had = new Set(features(from));
  const gained = features(to).filter((name) => !had.has(name));
  const lost = features(from).filter((name) => !features(to).includes(name));
  if (gained.length) out.push({ kind: "features", direction: "gain", names: gained });
  if (lost.length) out.push({ kind: "features", direction: "loss", names: lost });
  // Gains first, then what stays the same, then what is lost, so an upgrade leads with what it adds.
  const order = { gain: 0, same: 1, loss: 2 } as const;
  return out.sort((a, b) => order[a.direction] - order[b.direction]);
}
