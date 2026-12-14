/**
 * Money on objectives is the Owner's to see (role-based financial visibility, ledger decision D18), as it is on every
 * other screen. Anyone else who can see an objective sees that it exists, its state and health, what is blocking
 * it, and how far along it is as a share of the target, never an amount: numbers become a share, and any dollar
 * figure in words is replaced.
 */
import type { Doc } from "../../_generated/dataModel";
import { isOwner } from "../roles";
import type { Role } from "../roles";

export const MONEY_UNIT = "cents";
/** The unit shown to someone who may not see the amounts: percent of the way to the target. */
export const SHARE_UNIT = "share";
export const HIDDEN_WORDS = "Amounts are shown to the Owner only.";

export function isMoney(objective: Pick<Doc<"objectives">, "metric">): boolean {
  return objective.metric.unit === MONEY_UNIT;
}

/** Whether this person sees the objective's amounts. */
export function seesAmounts(objective: Pick<Doc<"objectives">, "metric">, role: Role): boolean {
  return !isMoney(objective) || isOwner(role);
}

/** Dollar figures in words, replaced. */
export function maskMoney(words: string): string {
  return words.replace(/[−-]?\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:a|per)\s(?:month|mo))?/g, "$—");
}

/** How far along, in whole percent of the target (0 to 100), for someone who may not see amounts. */
export function shareOf(actual: number, target: number): number {
  if (!(target > 0)) return 0;
  return Math.max(0, Math.min(100, Math.floor((actual / target) * 100)));
}
