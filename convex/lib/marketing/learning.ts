/**
 * What Marketing learns from the company's own campaigns, and what it suggests asking other agents. Pure, so the
 * rules are tested without a database.
 *
 *  - A handoff is suggested, never sent: a person decides. Marketing asks Sales when leads arrive but don't reach a
 *    quote, and Dispatch when bookings come in faster than the schedule has room.
 *  - A lesson is a past campaign's own result, from its latest judged weekly review: what it offered, where, and
 *    what a booked job or a qualified lead cost. It is this company's evidence, labelled as such, and drafts read it.
 *    A campaign too early to judge teaches nothing yet.
 */
import type { Measure } from "./funnel";
import type { Verdict } from "./review";
import { CHANNEL_WORDS, OFFER_WORDS, type Channel, type HandoffAgent, type OfferKind } from "./spec";

export type SuggestedHandoff = { to: HandoffAgent; request: string; evidence: string[] };

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** The question this week's numbers raise for another agent, if they raise one. */
export function suggestHandoff(campaign: string, measure: Measure, input: { capacity?: { days: number; fits: number } | null } = {}): SuggestedHandoff | null {
  const { matched } = measure;
  // Leads that don't reach a quote: Sales owns the reply. Five inquiries is the least that says anything.
  if (matched.inquiries >= 5 && matched.qualified / matched.inquiries < 0.3) {
    return {
      to: "sales",
      request: `Leads from "${campaign}" aren't reaching a quote: ${matched.qualified} of ${matched.inquiries} inquiries did. Can Sales check how fast they get a first reply and what it says?`,
      evidence: [`${matched.inquiries} inquiries matched to the campaign, ${matched.qualified} qualified (${pct(matched.qualified, matched.inquiries)}%).`, "Counted from Selestial's own records by the campaign's tracking code."],
    };
  }
  // Bookings arriving with little room left: Dispatch owns the schedule.
  const room = input.capacity;
  if (matched.booked >= 3 && room && room.days > 0 && room.fits <= 2) {
    return {
      to: "dispatch",
      request: `"${campaign}" is booking work (${matched.booked} bookings) while only ${room.fits} of the next ${room.days} days have room for a three-hour visit. Can Dispatch say whether more bookings can be taken?`,
      evidence: [`${matched.booked} bookings matched to the campaign.`, "Room in the schedule as Selestial read it for this review."],
    };
  }
  return null;
}

export type LessonInput = { campaign: string; channel: Channel | undefined; offer: OfferKind | undefined; verdict: Verdict; week: string; spendCents: number; booked: number; qualified: number };

const JUDGED: Verdict[] = ["keep", "improve", "stop"];
const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;

/** One line per past campaign that has been judged, newest review first, at most `limit`. */
export function lessons(rows: readonly LessonInput[], limit = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of rows) {
    if (!JUDGED.includes(row.verdict) || seen.has(row.campaign)) continue;
    seen.add(row.campaign);
    const where = row.channel ? CHANNEL_WORDS[row.channel] : "an unknown channel";
    const offer = row.offer ? OFFER_WORDS[row.offer].toLowerCase() : "no offer recorded";
    const cost = row.booked > 0 ? `${dollars(row.spendCents / row.booked)} per booked job` : row.qualified > 0 ? `${dollars(row.spendCents / row.qualified)} per qualified lead, nothing booked yet` : `${dollars(row.spendCents)} spent with nothing qualified`;
    const verdict = row.verdict === "keep" ? "worth keeping" : row.verdict === "improve" ? "needed improving" : "was worth stopping";
    out.push(`"${row.campaign}" (${where}, ${offer}): ${cost}; its review in the week of ${row.week} said it ${verdict}.`);
    if (out.length >= limit) break;
  }
  return out;
}
