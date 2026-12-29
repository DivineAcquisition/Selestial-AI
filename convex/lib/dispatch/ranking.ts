/**
 * The weighted order: who to ask first among cleaners who all qualify, when an Owner chose it (policy.ranking). It never
 * lets anyone in or keeps anyone out: every hard rule ran before it (eligibility.ts) and runs again when an offer is
 * accepted. Nor does it pass over what a person or a customer already decided: a building's own crew, the customer's
 * usual cleaner and whoever cleaned for them before stay first, and only cleaners alike in those are compared here.
 *
 * Four parts, each from 0 to 1, times the Owner's weights:
 *  - proximity: miles from this cleaner's nearest other visit that day. 1 next door, 0 at 25 miles or more.
 *  - rating: the average customers gave visits this cleaner was on. 1 at five stars, 0 at one.
 *  - workload: hours already booked that week, against the company's weekly mark. 1 with none, 0 at the mark.
 *  - reliability: half how many offers they accept, half how often they check in on time.
 *
 * What is not known is not guessed. A part with too few records counts as the average of the cleaners it is known for,
 * so nobody gains or loses by being new; when it is known for nobody it says nothing. The words say which it was.
 */
import type { Weights } from "./policy";
import { WEIGHT_KEYS } from "./policy";

export const PROXIMITY_ZERO_MILES = 25;
/** Fewer than this many ratings, answers or check-ins and the part is not counted from them. */
export const ENOUGH = { rating: 3, offers: 5, checkIns: 5 } as const;
/** How many cleaners' records are read for one visit. Past it, the usual order holds. */
export const RANKED_AT_MOST = 25;

/** What the record says about one cleaner. Null is "not known", never zero. */
export type RankingFacts = {
  /** Miles from their nearest other visit that day, straight line. Null with no other visit then, or one not on the map. */
  milesFromOtherVisit: number | null;
  rating: { average: number; count: number } | null;
  weekMinutes: number;
  offers: { accepted: number; counted: number } | null;
  onTime: { onTime: number; counted: number } | null;
};

export type RankPart = { key: keyof Weights; weight: number; /** 0 to 1, or null when it was not known and counted as the average. */ value: number | null; points: number; words: string };
export type Rank = { points: number; parts: RankPart[] };

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const hours = (minutes: number) => Math.round(minutes / 6) / 10;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

function known(facts: RankingFacts, weekMark: number): Record<keyof Weights, { value: number | null; words: string }> {
  const { milesFromOtherVisit: miles, rating, weekMinutes, offers, onTime } = facts;
  const answers = offers && offers.counted >= ENOUGH.offers ? offers.accepted / offers.counted : null;
  const punctual = onTime && onTime.counted >= ENOUGH.checkIns ? onTime.onTime / onTime.counted : null;
  const halves = [answers, punctual].filter((half): half is number => half !== null);
  const mark = (weekMark > 0 ? weekMark : 40) * 60;
  const reliabilityWords = [
    offers && offers.counted > 0 ? `accepted ${offers.accepted} of ${plural(offers.counted, "offer")}${answers === null ? " (too few to count)" : ""}` : null,
    onTime && onTime.counted > 0 ? `on time for ${onTime.onTime} of ${plural(onTime.counted, "check-in")}${punctual === null ? " (too few to count)" : ""}` : null,
  ].filter(Boolean);
  return {
    proximity: miles === null ? { value: null, words: "How close they'd be isn't known: no other mapped visit that day" } : { value: clamp(1 - miles / PROXIMITY_ZERO_MILES), words: `About ${miles} mi from their nearest other visit that day` },
    rating: !rating || rating.count === 0 ? { value: null, words: "No customer ratings yet" } : rating.count < ENOUGH.rating ? { value: null, words: `${plural(rating.count, "customer rating")}, too few to count` } : { value: clamp((rating.average - 1) / 4), words: `Rated ${rating.average.toFixed(1)} from ${plural(rating.count, "visit")}` },
    workload: { value: clamp(1 - weekMinutes / mark), words: `${hours(weekMinutes)} hours booked that week` },
    // One half known counts for the whole; neither known, and the part is the average like any other.
    reliability: { value: halves.length ? halves.reduce((sum, half) => sum + half, 0) / halves.length : null, words: reliabilityWords.length ? sentence(reliabilityWords.join(", ")) : "No answered offers or check-ins yet" },
  };
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Points out of 100 for each cleaner, with the parts they came from. The same facts always give the same answer. */
export function weigh(rows: { id: string; facts: RankingFacts }[], weights: Weights, weekMark: number): Map<string, Rank> {
  const values = rows.map((row) => ({ id: row.id, parts: known(row.facts, weekMark) }));
  const average = {} as Record<keyof Weights, number>;
  for (const key of WEIGHT_KEYS) {
    const found = values.map((row) => row.parts[key].value).filter((value): value is number => value !== null);
    average[key] = found.length ? found.reduce((sum, value) => sum + value, 0) / found.length : 0;
  }
  const nobody = new Set(WEIGHT_KEYS.filter((key) => values.every((row) => row.parts[key].value === null)));
  return new Map(
    values.map((row) => {
      const parts = WEIGHT_KEYS.filter((key) => weights[key] > 0).map((key) => {
        const { value, words } = row.parts[key];
        const points = Math.round(weights[key] * (value ?? average[key]) * 10) / 10;
        return { key, weight: weights[key], value, points, words: value === null ? `${words}, so ${nobody.has(key) ? "this part is left out" : "the average of the others is used"}` : words };
      });
      return [row.id, { points: Math.round(parts.reduce((sum, part) => sum + part.points, 0) * 10) / 10, parts }];
    }),
  );
}
