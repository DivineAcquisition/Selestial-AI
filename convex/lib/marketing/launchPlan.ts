/**
 * The money and the days of a launch across channels (docs/marketing/04-launch.md). Pure.
 *
 * The owner gives one combined amount. It is divided between the chosen channels, never given to each. Everything is
 * whole cents: a total that doesn't divide evenly is rounded down, so the plan never passes what was asked.
 */
import { CHANNEL_NAME } from "./instructions";
import type { AdPlatform } from "./schema";
import { MAX_AUTHORIZATION_DAYS, PLATFORM_MAX_DAILY_CENTS } from "./spend";
import type { Channel } from "./spec";

const DAY = 86_400_000;
export const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Days from the first to the last, both counted. */
export const dayCount = (startOn: string, endOn: string) => Math.round((Date.parse(`${endOn}T00:00:00Z`) - Date.parse(`${startOn}T00:00:00Z`)) / DAY) + 1;
export const dayWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });

/** A total spread over the days, rounded down to a whole cent. */
export const dailyFromTotal = (totalCents: number, days: number) => Math.floor(totalCents / Math.max(1, days));

/** One amount divided by weight. The parts always add up to exactly the amount. */
export function divide(cents: number, weights: readonly number[]): number[] {
  const all = weights.reduce((sum, w) => sum + w, 0);
  if (!weights.length) return [];
  const parts = weights.map((w) => Math.floor(all > 0 ? (cents * w) / all : cents / weights.length));
  let left = cents - parts.reduce((sum, p) => sum + p, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length, left -= 1) parts[i] += 1;
  return parts;
}

export type Allocation = { channel: Channel; dailyCents: number };
export function planned(rows: readonly Allocation[], days: number) {
  const each = rows.map((row) => ({ ...row, totalCents: row.dailyCents * days }));
  return { rows: each, days, dailyCents: each.reduce((sum, r) => sum + r.dailyCents, 0), totalCents: each.reduce((sum, r) => sum + r.totalCents, 0) };
}

/** Why these dates and amounts can't be launched, each in a sentence. */
export function planProblems(input: { rows: readonly Allocation[]; startOn: string; endOn: string; today: string; currencies?: readonly (string | null)[] }): string[] {
  const out: string[] = [];
  if (!input.rows.length) out.push("Choose where the ads run.");
  if (!isDay(input.startOn) || !isDay(input.endOn)) return [...out, "Choose the first and last day."];
  const days = dayCount(input.startOn, input.endOn);
  if (days < 1) out.push("The last day is before the first.");
  if (input.startOn < input.today) out.push("The first day has passed. Choose today or later.");
  if (days > MAX_AUTHORIZATION_DAYS) out.push(`Plan at most ${MAX_AUTHORIZATION_DAYS} days at a time.`);
  for (const row of input.rows) {
    const name = CHANNEL_NAME[row.channel] ?? row.channel;
    if (!Number.isInteger(row.dailyCents)) out.push(`${name}: give the daily amount in whole cents.`);
    else if (row.dailyCents < 100) out.push(`${name}: plan at least $1 a day.`);
    else if (row.dailyCents > PLATFORM_MAX_DAILY_CENTS) out.push(`${name}: plan at most ${usd(PLATFORM_MAX_DAILY_CENTS)} a day.`);
  }
  const known = [...new Set((input.currencies ?? []).filter((c): c is string => Boolean(c)))];
  if (known.length > 1) out.push(`These ad accounts use different currencies (${known.join(" and ")}). One plan can't add them up. Choose accounts in the same currency, or launch one channel.`);
  else if (known.length === 1 && known[0] !== "USD") out.push(`This ad account uses ${known[0]}. Selestial plans budgets in US dollars for now, so it won't launch in this account.`);
  return out;
}

/**
 * What a budget really means on each platform (provider pages read December 27, 2026, listed in docs/marketing/
 * 04-launch.md). Selestial's own watching is never called a cap.
 */
export function budgetMeaning(platform: AdPlatform, hardLimit: boolean): string {
  if (platform === "google")
    return hardLimit
      ? "Google holds this campaign to a total budget over its dates and doesn't charge past it. It decides how much to spend each day."
      : "A daily average. Google may spend up to twice this on one day, and less on others.";
  return hardLimit
    ? "Meta holds this ad set to a lifetime budget over its dates and doesn't charge past it. It decides how much to spend each day."
    : "A daily average. Meta says it may spend up to 25% more on a good day, and less on others.";
}
export const WATCHING = "Selestial reads reported spend every few hours and pauses the ads when it reaches the planned total. Reports run late, so a little more can be spent before a pause. That is a safeguard, not a cap.";

/** Below this a day on each channel, splitting usually buys too few clicks to learn from. Selestial's rule of thumb, said as one. */
export const PRACTICAL_DAILY_CENTS = 20_00;

export type Signals = {
  dailyCents: number;
  /** The owner named the channels. Their choice stands; the reason still says what is known. */
  asked: Channel[] | null;
  /** The Meta channel that fits the destination: a lead form when one is published and chosen, else the page. */
  meta: Channel;
  approvedPhotos: number;
  googleReady: boolean;
  metaReady: boolean;
  /** Past results in this company by platform, from its own matched records. */
  past: { platform: AdPlatform; spendCents: number; booked: number; qualified: number }[];
  commercial: boolean;
};

/** One recommendation with the reason and what it rests on. A new advertiser is told it is a starting point. */
export function recommend(s: Signals): { channels: Channel[]; why: string; evidence: string[]; certain: boolean } {
  const evidence: string[] = [];
  const of = (platform: AdPlatform) => s.past.find((row) => row.platform === platform);
  const g = of("google");
  const m = of("meta");
  for (const row of s.past) evidence.push(`${row.platform === "google" ? "Google Search" : "Facebook and Instagram"} so far: ${usd(row.spendCents)} reported, ${row.qualified} qualified, ${row.booked} booked in your records.`);
  if (!s.past.length) evidence.push("You have no past ad results in Selestial yet.");
  evidence.push(s.approvedPhotos ? `${s.approvedPhotos} approved photo${s.approvedPhotos === 1 ? "" : "s"} you may use in ads.` : "No approved photo for ads yet. Google Search needs none.");
  evidence.push(`${usd(s.dailyCents)} a day in all.`);
  if (s.asked?.length) return { channels: s.asked, why: s.asked.length > 1 && s.dailyCents < PRACTICAL_DAILY_CENTS * 2 ? `You asked for both. ${usd(s.dailyCents)} a day is thin for two: each may take longer to show what works.` : "You asked for this.", evidence, certain: false };
  const rate = (row?: { spendCents: number; booked: number }) => (row && row.booked >= 3 ? row.spendCents / row.booked : null);
  const [gRate, mRate] = [rate(g), rate(m)];
  if (gRate !== null && (mRate === null || gRate <= mRate) && (m || !s.approvedPhotos)) return { channels: ["google_search"], why: `Google Search has brought you jobs at about ${usd(Math.round(gRate))} each. Keep the money there.`, evidence, certain: true };
  if (mRate !== null && s.approvedPhotos && (gRate === null || mRate < gRate) && g) return { channels: [s.meta], why: `Facebook and Instagram have brought you jobs at about ${usd(Math.round(mRate))} each. Keep the money there.`, evidence, certain: true };
  const start = "It's a starting point, not a prediction: you have no results to go by yet.";
  if (!s.approvedPhotos) return { channels: ["google_search"], why: `Google Search reaches people already looking for this, and it needs no photo. ${start}`, evidence, certain: false };
  if (s.dailyCents < PRACTICAL_DAILY_CENTS * 2) return { channels: ["google_search"], why: `Google Search reaches people already looking for this. ${usd(s.dailyCents)} a day is better spent in one place than split across two. ${start}`, evidence, certain: false };
  if (s.googleReady && !s.metaReady) return { channels: ["google_search"], why: `Google Search reaches people already looking for this, and it's connected. You can add Facebook and Instagram once Meta is. ${start}`, evidence, certain: false };
  if (s.commercial) return { channels: ["google_search"], why: `People looking for ${"commercial cleaning"} usually search for it. ${start}`, evidence, certain: false };
  return { channels: ["google_search", s.meta], why: `Google Search reaches people already looking. Facebook and Instagram put your photos in front of people nearby. ${start}`, evidence, certain: false };
}

/** Even, when the owner hasn't said: with nothing to go by, no channel has earned more. The owner can change each amount. */
export const defaultWeights = (channels: readonly Channel[]) => channels.map(() => 1);
