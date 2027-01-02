/**
 * What the Clients pages say, in a few plain words read from the records: how the year has gone, what a visit still needs, who
 * wrote last. Nothing here says a cleaner is coming, a visit is done or a bill is paid unless its record does.
 */
import { actBy, callName, usd } from "./agreement-words";

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
/** A count as a word at the start of a sentence: "One", "Two", then figures. */
export const countWord = (count: number) => NUMBERS[count] ?? String(count);
export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** What to call a client in a sentence: a person by their first name, a business or a family by its whole one. */
export const callClient = (client: { name: string; type: "person" | "business" }) => (client.type === "business" || /^the\s/i.test(client.name) ? client.name : callName(client.name));

export const dayKey = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const part = (at: number, timezone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...options }).format(new Date(at));
export const timeOf = (at: number, timezone: string) => part(at, timezone, { hour: "numeric", minute: "2-digit" });
/** A day as a wall calendar shows it. */
export const dayParts = (at: number, timezone: string) => ({ top: part(at, timezone, { weekday: "short" }), day: part(at, timezone, { day: "numeric" }), under: part(at, timezone, { month: "short" }) });

/** "today", "tomorrow", "Wednesday" this week, then "Dec 30". */
export const dayWord = (at: number, now: number, timezone: string) => actBy(dayKey(at, timezone), dayKey(now, timezone));
/** The same day inside a sentence: "today", "tomorrow", "on Wednesday". */
export const onDay = (at: number, now: number, timezone: string) => {
  const day = dayWord(at, now, timezone);
  return day === "today" || day === "tomorrow" ? day : `on ${day}`;
};
/** The start of a phrase inside a sentence: "every 2 weeks on Wednesday" keeps its Wednesday. */
export const midway = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "Tomorrow, 1:00 PM", "Wed, 9:00 AM", "Wed, Dec 30, 9:00 AM". */
export function visitWhen(at: number, now: number, timezone: string): string {
  const day = dayWord(at, now, timezone);
  const short = day === "today" || day === "tomorrow" ? upper(day) : at > now && at - now < 6.5 * 86_400_000 ? part(at, timezone, { weekday: "short" }) : part(at, timezone, { weekday: "short", month: "short", day: "numeric" });
  return `${short}, ${timeOf(at, timezone)}`;
}

export type Staffing = { state: "full" | "partial" | "none"; words: string | null; handling: string | null; required: number; accepted: number; open: number; offersOut: number };
export type VisitFacts = { status: string; outcome: string; staffing: Staffing | null };
/** What a visit still needs, or how it ended. `short` is true while it has fewer cleaners than it needs. */
export function crewSays(visit: VisitFacts): { say: string; short: boolean } {
  const crew = visit.staffing;
  if (visit.status === "in_progress") return { say: visit.outcome === "In progress" ? "There now" : visit.outcome, short: false };
  if (!crew) return { say: visit.outcome, short: false };
  if (crew.open === 0) return { say: crew.required === 1 ? "The cleaner said yes" : "Everyone said yes", short: false };
  if (crew.accepted > 0) return { say: `${countWord(crew.open)} cleaner${crew.open === 1 ? "" : "s"} short`, short: true };
  return { say: crew.offersOut > 0 ? "Asked, no yes yet" : "No cleaner yet", short: true };
}

/** The headline on a client's page: how the year has gone, and what is next. */
export function yearSays({ visits, capped, nextAt, now, timezone }: { visits: number; capped: boolean; nextAt: number | null; now: number; timezone: string }): string {
  const next = nextAt === null ? null : onDay(nextAt, now, timezone);
  const soon = next === null ? "Nothing booked." : next.startsWith("on ") ? `Next ${next}.` : `Next is ${next}.`;
  if (visits === 0) return next === null ? "Nothing booked yet." : `First visit is ${next}.`;
  return `${capped ? "Over " : ""}${plural(visits, "visit")} this past year. ${soon}`;
}

const DAY = 86_400_000;
const month = (at: number, timezone: string) => part(at, timezone, { month: "long" });
const date = (at: number, timezone: string) => part(at, timezone, { month: "long", day: "numeric" });
/** Each break in the year, said once. A client who came back on their own is never put down to an agent. */
export function breakSays(gap: { from: number; to: number | null; invitedBack: boolean }, who: string, timezone: string): string {
  if (gap.to === null) return `No visit since ${date(gap.from, timezone)}. ${gap.invitedBack ? "Retention sent a return offer, and nothing is booked yet." : `That is longer than ${who} usually goes, and nothing is booked.`}`;
  return gap.invitedBack ? `Came back in ${month(gap.to, timezone)} after Retention’s offer.` : `Away ${date(gap.from, timezone)} to ${date(gap.to, timezone)}, then booked again.`;
}
export const weeksAway = (gap: { from: number; to: number | null }, now: number) => Math.max(1, Math.round(((gap.to ?? now) - gap.from) / (7 * DAY)));

/** A plan's price as one figure and what it pays for. */
export function planPrice(plan: { kind: string; priceCents: number | null; billing?: { kind: string; cents: number } | null }): { figure: string; unit: string } | null {
  if (plan.billing?.kind === "monthly") return { figure: usd(plan.billing.cents), unit: "a month" };
  if (plan.priceCents === null) return null;
  return { figure: usd(plan.priceCents), unit: plan.kind === "standing" ? "a turnover" : "a visit" };
}

/** How long a visit takes: "3 hours", "2.5 hours", "45 minutes". */
export const hoursOf = (minutes: number) => (minutes < 60 ? `${minutes} minutes` : `${Math.round(minutes / 30) / 2} hour${Math.round(minutes / 30) === 2 ? "" : "s"}`);

/** (312) 555-0142 from +13125550142; anything else as it is. */
export function phoneWords(value: string | null | undefined): string {
  const digits = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(value ?? "");
  return digits ? `(${digits[1]}) ${digits[2]}-${digits[3]}` : (value ?? "");
}

export type Owed = { overdueCents: number; dueCents: number; processingCents: number; invoicedCents: number };
/** Where a client's bills stand, in the fewest words. Late is the only one said in red. */
export function moneySays(amounts: Owed): { say: string; bad: boolean } {
  if (amounts.overdueCents > 0) return { say: `${usd(amounts.overdueCents)} is late.`, bad: true };
  if (amounts.dueCents > 0) return { say: `${usd(amounts.dueCents)} to come.`, bad: false };
  if (amounts.processingCents > 0) return { say: `${usd(amounts.processingCents)} is on its way.`, bad: false };
  return { say: amounts.invoicedCents > 0 ? "Paid up." : "No bills yet.", bad: false };
}
/** The same as one figure and a word under it, beside the list. */
export function moneyFigure(amounts: Owed): { figure: string; unit: string; bad: boolean } {
  if (amounts.overdueCents > 0) return { figure: usd(amounts.overdueCents), unit: "late", bad: true };
  if (amounts.dueCents > 0) return { figure: usd(amounts.dueCents), unit: "to come", bad: false };
  if (amounts.processingCents > 0) return { figure: usd(amounts.processingCents), unit: "on its way", bad: false };
  return amounts.invoicedCents > 0 ? { figure: "Paid up", unit: "nothing owed", bad: false } : { figure: "No bills", unit: "sent yet", bad: false };
}
