/**
 * The owner's quote follow-up rule (Selestial Workflows › Sales › "Follow up a sent quote",
 * docs/workflows/04-quote-follow-up.md). Sales keeps the one reminder planner it has (lib/sales/agentFollowUps.ts):
 * the rule only says, for the kinds of work it names, how many reminders follow a sent quote and when each goes.
 * Everything that stops a reminder (a reply, a booking, a decline, an opt-out, a person stepping in, a revised or
 * expired quote) is Sales' own check and is never relaxed by a rule.
 *
 * A wait counts from the message before it: the quote for the first reminder, the reminder before for the next.
 *  - hours           that many hours later;
 *  - days            the same clock time that many days later, on the company's clock (daylight saving included);
 *  - business_days   that many business days later, when the company opens. A business day is a weekday on which
 *                    the company lists operating hours (Business & hours), or Monday to Friday when it lists none;
 *                    it opens at the start of that day's first window, or 9:00 AM.
 * Quiet hours are applied after this, as for every Sales reminder.
 *
 * A sequence keeps the rule it started under (`QuotePin`, stored on each reminder), so publishing a new revision
 * changes quotes sent from then on. Switching Workflows off stops the rule at once: Sales goes back to its Playbook
 * timing for the next reminder.
 */
import { v } from "convex/values";

import type { Doc } from "../../_generated/dataModel";
import { localParts, type WeeklyWindow } from "../availability";
import { workflowPaused, workflowsOn } from "../dispatch/coverRule";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../time";
import { cleanDesign, messageDesignValidator, STANDARD, type MessageDesign } from "../workflows/messageDesign";
import { applyTest } from "../workflows/tests";
import { quoteStepValidator, type QuotePin, type QuoteStep } from "./quoteSteps";
import { serviceKindValidator, type ServiceKind } from "./serviceKinds";

const HOUR = 60 * 60_000;

/** companies.quoteRule: written only by publishing the workflow (convex/workflowsSales.ts). */
export const quoteRuleValidator = v.object({ revision: v.number(), kinds: v.array(serviceKindValidator), steps: v.array(quoteStepValidator), message: v.optional(messageDesignValidator) });
export type QuoteRule = typeof quoteRuleValidator.type;

/** When a business day starts with no operating hours listed. */
export const DEFAULT_OPENING_MINUTE = 9 * 60;

/**
 * The rule a quote on this kind of work follows now, or null: the Playbook's quote timing applies. With `quoteKey`, a
 * one-setting test running on this workflow assigns the quote a side (lib/workflows/tests.ts). Which quotes follow the
 * workflow is never tested, so both sides cover the same kinds of work.
 */
export function quoteRuleFor(company: Pick<Doc<"companies">, "workflows" | "quoteRule" | "pausedWorkflows" | "workflowTests">, kind: ServiceKind, quoteKey?: string): QuotePin | null {
  if (!workflowsOn(company) || workflowPaused(company, "sales.quote_follow_up")) return null;
  const live = company.quoteRule;
  if (!live || !live.kinds.includes(kind)) return null;
  const rule = applyTest(company, "sales.quote_follow_up", live, quoteKey);
  return { revision: rule.revision, steps: rule.steps, ...(rule.message ? { message: rule.message } : {}), ...(rule.test ? { test: rule.test } : {}) };
}

/**
 * The wording a due quote reminder goes in: the one its sequence was pinned with, while Workflows are on. Switching
 * Workflows off goes back to Sales' standard words at once, as it does for the waits.
 */
export function quoteReminderDesign(company: Pick<Doc<"companies">, "workflows">, pinned: QuotePin | null | undefined): MessageDesign {
  if (!workflowsOn(company) || !pinned?.message) return STANDARD;
  return cleanDesign(pinned.message);
}

/** Whether the local day starting at `dayStart` is a business day for this company. */
export function isBusinessDay(dayStart: number, timezone: string, hours: readonly WeeklyWindow[]): boolean {
  const weekday = localParts(dayStart + HOUR * 12, timezone).weekday;
  return hours.length ? hours.some((window) => window.weekday === weekday && window.endMinute > window.startMinute) : weekday >= 1 && weekday <= 5;
}

/** When the company opens on the local day starting at `dayStart`. */
export function openingMinute(dayStart: number, timezone: string, hours: readonly WeeklyWindow[]): number {
  const weekday = localParts(dayStart + HOUR * 12, timezone).weekday;
  const starts = hours.filter((window) => window.weekday === weekday && window.endMinute > window.startMinute).map((window) => window.startMinute);
  return starts.length ? Math.min(...starts) : DEFAULT_OPENING_MINUTE;
}

/** When a reminder with this wait is due, counted from the message before it (`from`). */
export function stepDueAt(step: QuoteStep, from: number, timezone: string, hours: readonly WeeklyWindow[]): number {
  if (step.unit === "hours") return from + step.wait * HOUR;
  const today = startOfLocalDay(from, timezone);
  if (step.unit === "days") return atLocalMinute(addLocalDays(today, step.wait, timezone), localParts(from, timezone).minute, timezone);
  let day = today;
  let counted = 0;
  // Bounded: ten business days fit in five weeks even for a company open one day a week, with room to spare.
  for (let i = 0; i < 400 && counted < step.wait; i += 1) {
    day = addLocalDays(day, 1, timezone);
    if (isBusinessDay(day, timezone, hours)) counted += 1;
  }
  return atLocalMinute(day, openingMinute(day, timezone, hours), timezone);
}
