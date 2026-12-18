import { ConvexError } from "convex/values";

import type { PlanLimitData } from "../../../convex/lib/errors";
import { publicMessage } from "../../../convex/lib/publicMessage";

export type PlanLimit = PlanLimitData & { message: string };

const EVENT = "selestial:plan-limit";

/** The plan allowance a refusal reports (convex/lib/subscriptions/limits.ts), or null for any other failure. */
export function planLimitOf(error: unknown): PlanLimit | null {
  if (
    !(error instanceof ConvexError) ||
    !error.data ||
    typeof error.data !== "object"
  )
    return null;
  const { code, message, limit } = error.data as {
    code?: unknown;
    message?: unknown;
    limit?: unknown;
  };
  if (code !== "plan" || !limit || typeof limit !== "object") return null;
  const row = limit as Record<string, unknown>;
  if (
    typeof row.what !== "string" ||
    typeof row.plan !== "string" ||
    typeof row.used !== "number" ||
    typeof row.limit !== "number"
  )
    return null;
  const words = typeof message === "string" ? publicMessage(message) : null;
  if (!words) return null;
  return {
    what: row.what,
    plan: row.plan,
    used: row.used,
    limit: row.limit,
    message: words,
  };
}

/** Tells the workspace a plan allowance was reached, so it can explain the next step. The form keeps its own words too. */
export function announcePlanLimit(error: unknown): void {
  const limit = planLimitOf(error);
  if (!limit || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<PlanLimit>(EVENT, { detail: limit }));
}

/** Listens for reached allowances. Returns the function that stops listening. */
export function onPlanLimit(listener: (limit: PlanLimit) => void): () => void {
  const handle = (event: Event) =>
    listener((event as CustomEvent<PlanLimit>).detail);
  window.addEventListener(EVENT, handle);
  return () => window.removeEventListener(EVENT, handle);
}
