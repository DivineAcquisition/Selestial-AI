/**
 * Whether agents may work together for a company, and how much (docs/agents/collaboration.md, "Turning it on and off").
 *
 *   COLLABORATION_STOPPED=1   the deployment's stop, for every company
 *   enabled                   on for every company with no row; Selestial staff can switch one company off
 *   stopped                   the Owner's own off switch, in Settings › Agent permissions
 *
 * Off means nothing new is asked, resumed or passed on. Nothing is deleted: open questions keep their place and say why
 * they wait, approvals already waiting are decided as before, and everything else agents do is unchanged.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

type Ctx = QueryCtx | MutationCtx;

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Questions deep one piece of work may go, the same limit as asking an agent one way (tools/workspace.ts MAX_ASK_DEPTH). */
export const MAX_DEPTH = 3;
/** Times one question may come back for something missing. */
export const MAX_ROUNDS = 3;
/** Tries at one revision after a run ended without an answer, the first included. */
export const MAX_ATTEMPTS = 3;
/** Times one delivery is tried before a person is told. */
export const MAX_DELIVERIES = 4;
/** Times an answer is checked again because a record changed under it, before it is given with that said. */
export const MAX_RECHECKS = 2;
/** Agents one question may go to at once. */
export const MAX_FAN_OUT = 6;
/** How long a question waits when the asker names no time. */
export const DEFAULT_DUE_MS = 4 * HOUR;
export const MAX_DUE_MS = 14 * DAY;
/** How long a person has when the question comes back to them, if that is later than the deadline. */
export const PERSON_DUE_MS = 2 * DAY;

/** One budget for everything under a first question. A follow-on question or a retry never opens a new one. */
export const ROOT_LIMITS = { runs: 16, costMicros: 3_000_000, requests: 10 } as const;
/** What answering one question may take. */
export const ANSWER_LIMITS = { maxSteps: 12, maxCostMicros: 600_000, timeoutMs: 8 * MINUTE } as const;

/** The most watches a company keeps at once, and the longest one lasts. */
export const MAX_SUBSCRIPTIONS = 50;
export const MAX_WATCH_MS = 60 * DAY;

export function collaborationStopped(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.COLLABORATION_STOPPED?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on";
}

export async function collaborationSettings(ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"collaborationSettings"> | null> {
  return ctx.db
    .query("collaborationSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .unique();
}

/** Whether Selestial has it on for this company: on unless staff switched it off (as Objectives, lib/objectives/schema.ts). */
export const availableIn = (row: Pick<Doc<"collaborationSettings">, "enabled"> | null): boolean => row?.enabled !== false;

/** Why it is off when staff switched it off for the company. */
export const NOT_AVAILABLE = "Selestial has switched off agents working together for this company.";

/** Why agents can't work together for this company now, or null. */
export async function collaborationOff(ctx: Ctx, companyId: Id<"companies">): Promise<string | null> {
  if (collaborationStopped()) return "Selestial has paused agents working together.";
  const row = await collaborationSettings(ctx, companyId);
  if (!availableIn(row)) return NOT_AVAILABLE;
  if (row?.stopped) return "The Owner has switched off agents working together.";
  return null;
}

export async function collaborationOn(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  return (await collaborationOff(ctx, companyId)) === null;
}

export function budgetOf(row: Doc<"collaborationSettings"> | null): number {
  return Math.min(ROOT_LIMITS.costMicros, Math.max(100_000, row?.budgetMicros ?? ROOT_LIMITS.costMicros));
}
