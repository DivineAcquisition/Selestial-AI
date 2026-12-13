/**
 * The objective kinds Selestial supports, as a typed registry. Each kind declares, before anything runs:
 *  - its lead agent, type (once, target, standard) and metric, with a version so a change of rule is visible;
 *  - the scope fields it reads, and what the owner keeps (decisions no objective takes from a person);
 *  - the catalog actions its steps may use. Each one still goes through the agent's own level and approvals;
 *  - the business events that make it look again (lib/events.ts wakes it), so idle objectives cost nothing;
 *  - `prepare`: reads the company's records and builds the bounded plan, the facts it rests on and what's missing;
 *  - `measure`: counts progress from the source of truth, as evidence rows, never from an agent's claim.
 *
 * A request no kind supports gets a plain answer and the nearest supported option, never a generic plan.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { Agent } from "../statuses";
import { RECRUITER_READY } from "./kinds/recruiter";
import type { Fact, ObjectiveType, Scope, Step, StepState, Target } from "./schema";

export type Ctx = QueryCtx | MutationCtx;

/** One record the measure saw: counted toward the target, or progress worth showing. */
export type EvidenceItem = {
  table: string;
  recordId: string;
  milestone: string;
  label: string;
  counted: boolean;
  reason: string;
  value: number;
  eventAt: number;
  href?: string;
};

export type Measured = {
  /** Everything in scope now (the baseline at activation). */
  total: number;
  /** The records that make up `total`, kept at activation so none of them is later counted as a gain. */
  baseline: { table: string; recordId: string; label: string }[];
  /** Records that count toward the target since it started. */
  counted: EvidenceItem[];
  /** Records that show progress but don't count (an interview booked). */
  milestones: EvidenceItem[];
  /** How many could still count before the deadline, or null when the kind can't say. */
  pipeline: number | null;
  /** Every record the measure needs could be read. */
  complete: boolean;
  /** Progress counts by stage, for the detail view's picture: [label, value]. */
  /** Stages from first contact to counted. The stage marked `counted` is filled in by the engine from stored evidence. */
  funnel: { label: string; value: number; counted?: true }[];
  /** The one thing a person should do now, if anything blocks the work. */
  blocker?: { kind: string; words: string; impact: string; action?: { label: string; href: string } };
  nextStep?: string;
  /** Each plan step's state, read from the same records. A step left out keeps its state. */
  stepStates?: Record<string, StepState>;
};

export type PrepareInput = { target: Target; scope: Scope; deadline?: number; deadlineDay?: string; request: string };

export type Prepared =
  | {
      ok: true;
      title: string;
      scope: Scope;
      steps: Step[];
      firstActions: string;
      facts: Fact[];
      gaps: string[];
      approvals: string[];
      usage: { words: string; credits: number | null };
      question?: { key: string; text: string; choices: string[] };
    }
  | { ok: false; why: string; alternative?: string };

export type KindDef = {
  key: string;
  agent: Agent;
  agents: Agent[];
  type: ObjectiveType;
  label: string;
  metric: { key: string; version: number; unit: string; unitPlural: string; label: string };
  /** Starter requests offered on Today and the agent's home, filled in by the person before sending. */
  starters: string[];
  ownerKeeps: string[];
  allowedActions: string[];
  /** Business events that make the objective look again. */
  wakeOn: readonly string[];
  /** Default target when the person names none. Never used silently: the plan card shows it as a suggestion. */
  scopeFields: (keyof Scope)[];
  prepare: (ctx: Ctx, company: Doc<"companies">, input: PrepareInput, now: number) => Promise<Prepared>;
  measure: (ctx: Ctx, company: Doc<"companies">, objective: Pick<Doc<"objectives">, "scope" | "activatedAt" | "createdAt">, now: number) => Promise<Measured>;
  /** The instruction the lead agent's run gets for a step, complete on its own. */
  goalFor: (objective: Doc<"objectives">, step: Step) => string;
};

export const KINDS: Record<string, KindDef> = {
  [RECRUITER_READY.key]: RECRUITER_READY,
};

export const KIND_KEYS = Object.keys(KINDS) as [string, ...string[]];

export function kindOf(key: string): KindDef | null {
  return KINDS[key] ?? null;
}

/** Event types that wake any kind: lib/events.ts checks this set before doing any work. */
export const OBJECTIVE_WAKE_TYPES: ReadonlySet<string> = new Set(Object.values(KINDS).flatMap((kind) => [...kind.wakeOn]));
