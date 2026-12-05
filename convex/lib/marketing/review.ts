/**
 * The weekly review of a launched campaign: a verdict and the evidence for it, worked out from the campaign's
 * measurement (lib/marketing/funnel.ts) alone. Pure, so the rules are tested without a database.
 *
 * Verdicts:
 *  - too_early: not enough days, spend or clicks to judge (funnel JUDGE thresholds). Say when it can be judged.
 *  - no_data: launched, but nothing reported and nothing matched. Usually a missing connection or a lost tracking code.
 *  - keep: the cost per booked job (or, before bookings settle, per qualified lead) is within the Owner's target.
 *  - improve: it brings leads, but they cost more than the target, or leads don't turn into bookings.
 *  - stop: spend past the evidence threshold with nothing qualified or booked.
 *
 * The verdict is a recommendation. Marketing never pauses, edits or changes the budget of a campaign: the
 * Owner does that in Meta or Google.
 */
import type { Finding } from "./spec";
import type { Measure } from "./funnel";
import { JUDGE } from "./funnel";

export type Verdict = "too_early" | "no_data" | "keep" | "improve" | "stop";

export type ReviewInput = {
  measure: Measure;
  /** The Owner's targets, if they set them. Without one, a verdict leans on conversion rates instead. */
  targetCostPerBookedCents?: number;
  targetCostPerQualifiedCents?: number;
  /** The average price of a completed visit, to compare cost per booked job with. */
  averageJobCents?: number | null;
};

const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

export function weeklyVerdict(input: ReviewInput): { verdict: Verdict; findings: Finding[]; recommendation: string } {
  const { reported, matched, readiness, costPerBookedCents, costPerQualifiedCents } = input.measure;
  const findings: Finding[] = [];
  if (reported.days > 0) findings.push({ statement: `${dollars(reported.spendCents)} spent, ${reported.clicks} clicks and ${reported.platformLeads} platform leads over ${reported.days} day${reported.days === 1 ? "" : "s"}.`, basis: "reported", detail: `Reported by ${reported.sources.join(", ")}.` });
  if (matched.visits + matched.inquiries > 0) findings.push({ statement: `${matched.visits} booking page visit${matched.visits === 1 ? "" : "s"}, ${matched.inquiries} inquir${matched.inquiries === 1 ? "y" : "ies"}, ${matched.qualified} qualified, ${matched.booked} booked, ${matched.completed} completed.`, basis: "record", detail: "Matched by the campaign's tracking code in Selestial's own records." });

  if (!readiness.judged) {
    if (readiness.daysRunning !== null && readiness.daysRunning >= JUDGE.minDays && reported.days === 0 && matched.visits + matched.inquiries === 0) {
      return { verdict: "no_data", findings, recommendation: "Nothing has been reported or matched. Connect the ad account or enter results, and check that the ad's link still carries its tracking code." };
    }
    return { verdict: "too_early", findings, recommendation: readiness.why ?? "Too early to judge." };
  }

  const targetBooked = input.targetCostPerBookedCents ?? (input.averageJobCents ? Math.round(input.averageJobCents * 0.6) : undefined);
  if (matched.booked === 0 && matched.qualified === 0) {
    if (readiness.bookingsJudged || reported.spendCents >= JUDGE.minSpendCents * 2) {
      findings.push({ statement: `Nothing qualified or booked after ${dollars(reported.spendCents)}.`, basis: "record" });
      return { verdict: "stop", findings, recommendation: "Consider pausing it in the ad platform and changing the offer, audience or destination before spending more. Marketing has not changed anything." };
    }
    return { verdict: "improve", findings, recommendation: "Clicks are arriving but no lead has qualified yet. Check the destination page and the speed of the first reply before spending more." };
  }

  if (costPerBookedCents !== null && readiness.bookingsJudged) {
    findings.push({ statement: `Cost per booked job: ${dollars(costPerBookedCents)}.`, basis: "estimate", detail: "Reported spend divided by bookings matched to the campaign." });
    if (targetBooked !== undefined) {
      const within = costPerBookedCents <= targetBooked;
      findings.push({ statement: `${input.targetCostPerBookedCents ? "Your target" : "Sixty percent of an average completed visit"} is ${dollars(targetBooked)}.`, basis: input.targetCostPerBookedCents ? "owner" : "estimate" });
      return within ? { verdict: "keep", findings, recommendation: "It books work within the target. Keep it running, and consider a modest budget increase in the ad platform if the schedule has room." } : { verdict: "improve", findings, recommendation: "It books work, but each booking costs more than the target. Try a sharper offer or a tighter area before raising the budget." };
    }
    return { verdict: "keep", findings, recommendation: "It books work. Set a target cost per booked job in Marketing's Playbook so future reviews can say whether it is worth the spend." };
  }

  if (costPerQualifiedCents !== null) {
    findings.push({ statement: `Cost per qualified lead: ${dollars(costPerQualifiedCents)}.`, basis: "estimate", detail: "Reported spend divided by inquiries matched to the campaign that reached a quote." });
    const target = input.targetCostPerQualifiedCents ?? (targetBooked !== undefined ? Math.round(targetBooked / 2) : undefined);
    if (target !== undefined && costPerQualifiedCents > target) return { verdict: "improve", findings, recommendation: `Qualified leads cost more than ${dollars(target)}. Bookings settle after ${JUDGE.minDays + JUDGE.bookingLagDays} days, so look again then before deciding.` };
  }
  return { verdict: "keep", findings, recommendation: readiness.bookingsJudged ? "Results look healthy. Keep it running." : `Leads are qualifying. Bookings settle after ${JUDGE.minDays + JUDGE.bookingLagDays} days: look again then.` };
}

/** The Monday that starts the week holding `day` (YYYY-MM-DD), as YYYY-MM-DD. */
export function weekOf(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  const back = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - back);
  return date.toISOString().slice(0, 10);
}
