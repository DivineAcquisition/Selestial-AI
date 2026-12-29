/**
 * Starting a recurring plan from the booking page: visits charged one by one, or a package charged each month
 * (docs/booking/00-architecture.md, section 14). The Owner chooses it for a service on the form, says how later amounts are
 * paid and writes the cancellation terms. Everything a customer reads about later charges is written here from the plan they
 * are choosing, and is what they agree to word for word.
 *
 * Pure: the offer's shape, its dates and its words. The page reads this file too.
 */
import { v } from "convex/values";

import { userError } from "../errors";
import { formatCents, scheduleLabel } from "../services/words";
import type { Schedule } from "../services/spec";

export const repeatValidator = v.object({
  /** How each later visit or month is paid: the card saved with the first payment, or the invoice's pay link. */
  collect: v.union(v.literal("card"), v.literal("link")),
  /** The company's own cancellation terms, shown and agreed to word for word. */
  cancellation: v.string(),
  /** Another published service a customer may choose for the first visit, like a deep clean. Only for visits charged one by one. */
  firstKey: v.optional(v.string()),
});
export type RepeatRule = typeof repeatValidator.type;

export const CANCELLATION_MAX = 400;

type Clean = (value: string, label: string, max: number, allowEmpty?: boolean) => string;

export function normalizeRepeat(input: RepeatRule, serviceKey: string, plain: Clean): RepeatRule {
  const cancellation = plain(input.cancellation, "How a customer ends the plan", CANCELLATION_MAX);
  if (cancellation.length < 10) throw userError("Say how a customer ends the plan, for example how much notice you need. They agree to these words.");
  const firstKey = input.firstKey ? plain(input.firstKey, "The first visit's service", 80) : "";
  return { collect: input.collect === "card" ? "card" : "link", cancellation, ...(firstKey && firstKey !== serviceKey ? { firstKey } : {}) };
}

/** What a quote keeps about the plan it starts. The quote's own amounts are what the customer pays for the first visit or month. */
export const planQuoteValidator = v.object({
  kind: v.union(v.literal("per_visit"), v.literal("monthly")),
  schedule: v.string(),
  /** The plan's own service. The quote's is the first visit's, which can be another. */
  serviceKey: v.string(),
  serviceId: v.id("services"),
  versionId: v.id("serviceVersions"),
  version: v.number(),
  input: v.string(),
  /** Each later visit or month: before tax, and the tax on it at today's rate. */
  laterCents: v.number(),
  laterTaxCents: v.number(),
  /** One visit's part. For a month's fee it is the yearly average, and is only what the crew's pay is worked out from. */
  visitCents: v.number(),
  elapsedMinutes: v.number(),
  crew: v.number(),
  windowMinutes: v.number(),
  collect: v.union(v.literal("card"), v.literal("link")),
  cancellation: v.string(),
  firstKey: v.optional(v.string()),
});
export type PlanQuote = typeof planQuoteValidator.type;

// ── Dates, as YYYY-MM-DD on the company's calendar ──────────────────────────────────────────────────

const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const text = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The same day of the next month, or the last day of a month too short for it. `anchorDay` is the day the plan began on. */
export function nextMonth(day: string, anchorDay: number): string {
  const [y, m] = parts(day);
  const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
  return text(ny, nm, Math.min(anchorDay, new Date(Date.UTC(ny, nm, 0)).getUTCDate()));
}

export const dayOfMonth = (day: string) => parts(day)[2];

export function dayBefore(day: string): string {
  const [y, m, d] = parts(day);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

export const longDate = (day: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(`${day}T12:00:00Z`));

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────

const visitsWords: Record<string, string> = { every_7_days: "4 or 5 visits", every_14_days: "2 or 3 visits", every_28_days: "1 or 2 visits", twice_per_month: "2 visits", once_per_month: "1 visit" };

export type PlanFacts = { company: string; name: string; plan: PlanQuote; /** The first visit's day. */ startsOn: string; /** Left of the first visit or month after today, and whether anything of it is paid today. */ firstBalanceCents: number; paysToday: boolean };

/** When and how much, in one phrase: "$120.00 after each finished visit", "$300.00 on the 4th of each month". */
export function laterWords(plan: Pick<PlanQuote, "kind" | "laterCents" | "laterTaxCents">, startsOn: string): string {
  const amount = `${formatCents(plan.laterCents + plan.laterTaxCents)}${plan.laterTaxCents ? " (tax included)" : ""}`;
  if (plan.kind === "per_visit") return `${amount} after each finished visit`;
  const day = dayOfMonth(startsOn);
  return `${amount} on the ${ordinal(day)} of each month${day > 28 ? " (the last day of a shorter month)" : ""}`;
}

/** The first charge after today that isn't the rest of the first payment: a date for a month, null when it follows a visit. */
export const firstRenewal = (plan: Pick<PlanQuote, "kind">, startsOn: string): string | null => (plan.kind === "monthly" ? nextMonth(startsOn, dayOfMonth(startsOn)) : null);

/** Exactly what a customer agrees to when a plan starts. */
export function planTerms(f: PlanFacts): string {
  const { plan } = f;
  const often = scheduleLabel(plan.schedule as Schedule).toLowerCase();
  const start = `I'm starting a plan with ${f.company}: ${f.name}, ${often}, from ${longDate(f.startsOn)}.`;
  const renewal = firstRenewal(plan, f.startsOn);
  const later = `${laterWords(plan, f.startsOn)}${renewal ? `, starting ${longDate(renewal)}, the same whether a month has ${visitsWords[plan.schedule] ?? "more or fewer visits"}` : ""}`;
  const same = !f.paysToday && plan.kind === "per_visit" && f.firstBalanceCents === plan.laterCents + plan.laterTaxCents;
  const rest = f.firstBalanceCents <= 0 || same ? "" : `${f.paysToday ? `the rest of today's booking, ${formatCents(f.firstBalanceCents)},` : formatCents(f.firstBalanceCents)} after the first visit, then `;
  const pays =
    plan.collect === "card"
      ? `I allow ${f.company} to save the card I pay with today and charge it ${rest}${later}, until the plan ends. Stripe keeps the card, only for this plan.`
      : `I pay ${rest}${later}, with a link ${f.company} sends me.`;
  return `${start} ${pays} To end it: ${f.plan.cancellation}`;
}
