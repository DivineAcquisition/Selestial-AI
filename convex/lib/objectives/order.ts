/**
 * Applies an objective's step order on every evaluation (agent autonomy brief, workstream 3). The engine asks
 * `orderSteps` before it starts any step's run; only steps it returns as ready are dispatched.
 *
 * Checks are read from the records each time (Dispatch's capacity forecast, the objective's own measure and clock),
 * never from what an agent said. A step's completion is kept once reached, so a dip later (capacity filling up) never
 * re-locks steps that already started; a step that waits logs why once per reason, not on every sweep.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { forecastCapacity } from "../../intelligence/capacity";
import { loadSupply } from "../booking/capacity";
import { AGENT_PROFILES } from "../departments";
import { acceptedSections } from "./research";
import { stepStates, type CheckResult, type GraphStep, type StepCheck, type StepState } from "./graph";

const DAY = 24 * 60 * 60_000;

type Step = Doc<"objectiveRevisions">["steps"][number];

/** One check against the records now. Capacity is read once per evaluation and shared between steps. */
async function checker(ctx: MutationCtx, objective: Doc<"objectives">, now: number) {
  const capacity = new Map<number, number | null>();
  const openMinutes = async (days: number): Promise<number | null> => {
    if (capacity.has(days)) return capacity.get(days)!;
    const company = await ctx.db.get(objective.companyId);
    let value: number | null = null;
    if (company) {
      try {
        const supply = await loadSupply(ctx, company, now, now + days * DAY);
        const forecast = forecastCapacity(supply, now, days);
        // A read that was cut short isn't a confirmation: what lies past it isn't known.
        // Free cleaner time: what cleaners have available, less visits they hold and visits still needing a cleaner.
        // (A forecast day's `openMinutes` is that unstaffed demand, not free time.)
        value = supply.through !== undefined ? null : forecast.days.reduce((sum, d) => sum + Math.max(0, d.availableMinutes - d.committedMinutes - d.openMinutes), 0);
      } catch {
        value = null;
      }
    }
    capacity.set(days, value);
    return value;
  };
  const results = new Map<string, CheckResult>();
  const prepare = async (c: StepCheck): Promise<void> => {
    const key = JSON.stringify(c);
    if (results.has(key)) return;
    switch (c.kind) {
      case "capacity": {
        const open = await openMinutes(c.days);
        const hours = (m: number) => `${Math.round(m / 60)} hours`;
        results.set(
          key,
          open === null
            ? { ok: false, words: "Dispatch couldn't read the whole schedule, so room for new work isn't confirmed yet." }
            : open >= c.minutes
              ? { ok: true, words: `Dispatch confirmed ${hours(open)} of open cleaner time in the next ${c.days} days (${hours(c.minutes)} needed).` }
              : { ok: false, words: `Dispatch sees ${hours(open)} of open cleaner time in the next ${c.days} days; ${hours(c.minutes)} are needed first.` },
        );
        return;
      }
      case "checkpoint": {
        const start = objective.activated?.at;
        const at = start === undefined ? null : start + c.afterDays * DAY;
        results.set(key, at !== null && now >= at ? { ok: true, words: `The ${c.afterDays}-day checkpoint has passed.` } : { ok: false, words: `Waits for the ${c.afterDays}-day checkpoint${at ? ` on ${new Date(at).toISOString().slice(0, 10)}` : ""}, so existing opportunities get their chance first.` });
        return;
      }
      case "section": {
        const accepted = await acceptedSections(ctx, objective._id, objective.revision);
        results.set(key, accepted.has(c.section) ? { ok: true, words: `The "${c.section.replace(/_/g, " ")}" section is handed in.` } : { ok: false, words: `Waiting for the "${c.section.replace(/_/g, " ")}" section to be handed in with its sources.` });
        return;
      }
      case "gap_open": {
        const open = objective.actual < objective.target;
        results.set(key, open ? { ok: true, words: "The target still has a gap." } : { ok: false, words: "The target is already reached, so this isn't needed." });
        return;
      }
    }
  };
  return { prepare, read: (c: StepCheck): CheckResult => results.get(JSON.stringify(c)) ?? { ok: false, words: "Not checked yet." } };
}

export type Ordered = Map<string, { state: StepState; why: string }>;

/** Decides, persists and logs each step's state for the objective's current plan version. */
export async function orderSteps(ctx: MutationCtx, objective: Doc<"objectives">, revision: Doc<"objectiveRevisions">, now: number, log: (input: { type: string; words: string; dedupKey: string; actor?: { kind: "agent"; agent: Step["agent"] } }) => Promise<unknown>): Promise<Ordered> {
  const steps = revision.steps as (Step & GraphStep)[];
  const rows = await Promise.all(
    steps.map((step) =>
      ctx.db
        .query("objectiveStepStates")
        .withIndex("by_objective_revision_key", (q) => q.eq("objectiveId", objective._id).eq("revision", revision.revision).eq("key", step.key))
        .unique(),
    ),
  );
  const byKey = new Map(steps.map((step, i) => [step.key, rows[i]]));
  const completed = new Set(rows.filter((r) => r?.completedAt !== undefined).map((r) => r!.key));
  const skipped = new Set(rows.filter((r) => r?.state === "skipped").map((r) => r!.key));
  const check = await checker(ctx, objective, now);
  for (const step of steps) for (const c of [...(step.startWhen ?? []), ...(step.completeWhen ? [step.completeWhen] : [])]) await check.prepare(c);
  const states = stepStates(steps, { completed, skipped }, (_step, c) => check.read(c));
  for (const step of steps) {
    const next = states.get(step.key)!;
    const row = byKey.get(step.key);
    const completedAt = row?.completedAt ?? (next.state === "completed" ? now : undefined);
    if (!row) {
      await ctx.db.insert("objectiveStepStates", { companyId: objective.companyId, objectiveId: objective._id, revision: revision.revision, key: step.key, state: next.state, why: next.why.slice(0, 400), since: now, ...(completedAt ? { completedAt } : {}), updatedAt: now });
    } else if (row.state !== next.state || row.why !== next.why) {
      await ctx.db.patch(row._id, { state: next.state, why: next.why.slice(0, 400), ...(row.state !== next.state ? { since: now } : {}), ...(completedAt ? { completedAt } : {}), updatedAt: now });
    }
    if (!row || row.state !== next.state) {
      const name = AGENT_PROFILES[step.agent].name;
      if (next.state === "completed") await log({ type: "step_completed", words: `${name}: ${next.why}`, dedupKey: `step:${revision.revision}:${step.key}:completed`, actor: { kind: "agent", agent: step.agent } });
      else if (next.state === "waiting" || next.state === "blocked") await log({ type: "step_waiting", words: `${name} waits: ${next.why}`, dedupKey: `step:${revision.revision}:${step.key}:${next.state}:${hash(next.why)}` });
      else if (next.state === "ready" && row && row.state === "waiting") await log({ type: "step_ready", words: `${name} can start: what it waited on is done.`, dedupKey: `step:${revision.revision}:${step.key}:ready`, actor: { kind: "agent", agent: step.agent } });
    }
  }
  return states;
}

/** Steps that may start a run now: ready, with runs to spend. */
export function dispatchable(steps: readonly Step[], states: Ordered): Step[] {
  return steps.filter((step) => step.maxRuns > 0 && states.get(step.key)?.state === "ready");
}

function hash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
