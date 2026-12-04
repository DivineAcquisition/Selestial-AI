/**
 * The Impact report's labor estimate, kept separate from how work is counted (registry.ts) and from money
 * (spending.ts).
 *
 *   Estimated hours        = eligible quantity × estimated manual minutes ÷ 60
 *   Equivalent labor cost  = estimated hours × the hourly rate of the task's role
 *
 * Both are estimates and are always labelled so. They are not "time saved": nobody measured the time; they are
 * what the counted work would take a person at the minutes and rates in force.
 */
import { registry, ROLE_INFO, ROLES, type Role, type TaskDefinition } from "./registry";

export const MAX_MINUTES = 240;
export const MAX_RATE_CENTS = 20_000;

export type Overrides = { minutes?: Record<string, number>; rates?: Partial<Record<Role, number>> };
export type Resolved = { registryVersion: string; minutes: Record<string, number>; rates: Record<Role, number>; changed: { minutes: string[]; rates: Role[] } };

/** The registry's starting values with the Owner's changes on top. Steps counted in a parent keep zero. */
export function resolve(registryVersion: string, overrides: Overrides | null | undefined): Resolved {
  const tasks = registry(registryVersion);
  const minutes: Record<string, number> = {};
  const changed: Resolved["changed"] = { minutes: [], rates: [] };
  for (const task of tasks) {
    const own = overrides?.minutes?.[task.id];
    const usable = task.editable && typeof own === "number" && Number.isInteger(own) && own >= 0 && own <= MAX_MINUTES;
    minutes[task.id] = usable ? own : task.minutes;
    if (usable && own !== task.minutes) changed.minutes.push(task.id);
  }
  const rates = {} as Record<Role, number>;
  for (const role of ROLES) {
    const own = overrides?.rates?.[role];
    const usable = typeof own === "number" && Number.isInteger(own) && own >= 0 && own <= MAX_RATE_CENTS;
    rates[role] = usable ? own : ROLE_INFO[role].defaultCents;
    if (usable && own !== ROLE_INFO[role].defaultCents) changed.rates.push(role);
  }
  return { registryVersion, minutes, rates, changed };
}

/** Refuses values outside the bounds instead of quietly changing them: the Owner sees what they set. */
export function checkOverrides(registryVersion: string, input: Overrides): { ok: true } | { ok: false; problem: string } {
  const tasks = new Map(registry(registryVersion).map((task) => [task.id, task]));
  for (const [id, value] of Object.entries(input.minutes ?? {})) {
    const task = tasks.get(id);
    if (!task) return { ok: false, problem: "That isn't one of the tasks in the report." };
    if (!task.editable) return { ok: false, problem: `${task.label} is a step inside another task, so its time is counted there.` };
    if (!Number.isInteger(value) || value < 0 || value > MAX_MINUTES) return { ok: false, problem: `Minutes must be a whole number from 0 to ${MAX_MINUTES}.` };
  }
  for (const [role, value] of Object.entries(input.rates ?? {})) {
    if (!(ROLES as readonly string[]).includes(role)) return { ok: false, problem: "That isn't one of the roles in the report." };
    if (!Number.isInteger(value) || value < 0 || value > MAX_RATE_CENTS) return { ok: false, problem: `An hourly rate must be from $0 to $${MAX_RATE_CENTS / 100}.` };
  }
  return { ok: true };
}

export type TaskEstimate = { task: TaskDefinition; quantity: number; minutes: number; hours: number; laborCents: number };

/** Hours and labor per task and in total, from exact minutes, rounded once per task. */
export function estimate(counts: Record<string, number>, resolved: Resolved): { tasks: TaskEstimate[]; hours: number; laborCents: number; quantity: number } {
  const tasks: TaskEstimate[] = [];
  let minutesTotal = 0;
  let laborCents = 0;
  let quantity = 0;
  for (const task of registry(resolved.registryVersion)) {
    const count = counts[task.id] ?? 0;
    if (count <= 0) continue;
    const minutes = resolved.minutes[task.id] ?? 0;
    const cents = Math.round((count * minutes * resolved.rates[task.role]) / 60);
    tasks.push({ task, quantity: count, minutes, hours: Math.round(((count * minutes) / 60) * 10) / 10, laborCents: cents });
    minutesTotal += count * minutes;
    laborCents += cents;
    quantity += count;
  }
  return { tasks, hours: Math.round((minutesTotal / 60) * 10) / 10, laborCents, quantity };
}
