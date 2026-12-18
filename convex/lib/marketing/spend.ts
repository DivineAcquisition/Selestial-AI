/**
 * Ad-spend authorization (docs/marketing/02-execution.md). Pure.
 *
 * An Agent Controls level says whether Marketing may turn a campaign on or change its budget. It never says how
 * much. That is the Owner's written authorization for one campaign: a daily ceiling, a monthly and a total limit,
 * the dates it covers, the range a daily budget may move in, which operations it covers, and an emergency stop.
 * Every spending step checks it at the moment it runs (`spendVerdict`), so a level alone never authorizes spending,
 * an authorization that ended or was replaced is never reused, and a material change to the campaign needs a new one.
 */

/** No authorization covers more than this: no open-ended spending. */
export const MAX_AUTHORIZATION_DAYS = 92;
/** Google Ads' own ceiling in Selestial (convex/googleAds.ts MAX_DAILY_BUDGET_CENTS), repeated so this stays pure. */
export const PLATFORM_MAX_DAILY_CENTS = 50_000;
/** How old a spend reading may be when a step would spend more. Older than this, it doesn't go ahead. */
export const SPEND_FRESH_MS = 36 * 60 * 60 * 1000;

export const SPEND_OPERATIONS = ["activate", "resume", "adjust_budget"] as const;
export type SpendOperation = (typeof SPEND_OPERATIONS)[number];
export const SPEND_OPERATION_WORDS: Record<SpendOperation, string> = { activate: "Turn it on", resume: "Turn it back on after Marketing paused it", adjust_budget: "Change its daily budget within the range" };

export type SpendTerms = {
  dailyCents: number;
  minDailyCents: number;
  monthlyCents: number;
  totalCents: number;
  startsAt: number;
  endsAt: number;
  operations: SpendOperation[];
  /** Pause at once if, after at least `afterSpendCents`, leads cost more than this. Optional. */
  stopAtCostPerLeadCents?: number;
  stopAfterSpendCents?: number;
};

const DAY = 24 * 60 * 60 * 1000;
const whole = (n: number) => Number.isInteger(n) && n >= 0;
const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Why these terms can't be authorized, or null. The same check when the Owner writes them and when a step reads them. */
export function termsProblem(terms: SpendTerms, now: number): string | null {
  for (const [name, value] of [["daily", terms.dailyCents], ["minimum daily", terms.minDailyCents], ["monthly", terms.monthlyCents], ["total", terms.totalCents]] as const) {
    if (!whole(value)) return `Give the ${name} limit in whole cents.`;
  }
  if (terms.dailyCents < 100) return "The daily limit must be at least $1.";
  if (terms.dailyCents > PLATFORM_MAX_DAILY_CENTS) return `The daily limit can't be more than ${money(PLATFORM_MAX_DAILY_CENTS)}.`;
  if (terms.minDailyCents < 100 || terms.minDailyCents > terms.dailyCents) return "The lowest daily budget must be at least $1 and no more than the daily limit.";
  if (terms.monthlyCents < terms.dailyCents) return "The monthly limit must be at least one day's limit.";
  if (terms.totalCents < terms.dailyCents) return "The total must be at least one day's limit.";
  if (!(terms.endsAt > terms.startsAt)) return "The end must be after the start.";
  if (terms.endsAt <= now) return "The end must be in the future.";
  if (terms.endsAt - terms.startsAt > MAX_AUTHORIZATION_DAYS * DAY) return `An authorization covers at most ${MAX_AUTHORIZATION_DAYS} days. Authorize again after that.`;
  if (!terms.operations.length || terms.operations.some((op) => !SPEND_OPERATIONS.includes(op))) return "Choose what this authorizes.";
  if ((terms.stopAtCostPerLeadCents === undefined) !== (terms.stopAfterSpendCents === undefined)) return "An emergency stop needs both a cost per lead and how much spend to judge it after.";
  if (terms.stopAtCostPerLeadCents !== undefined && (!whole(terms.stopAtCostPerLeadCents) || terms.stopAtCostPerLeadCents < 100 || !whole(terms.stopAfterSpendCents!) || terms.stopAfterSpendCents! < 1000)) return "The emergency stop needs a cost per lead of at least $1, judged after at least $10 of spend.";
  return null;
}

/** The authorization in a sentence, for the Owner to read before signing it and for the approval card. */
export function termsSummary(terms: SpendTerms, timezone: string): string {
  const day = (at: number) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" });
  const range = terms.minDailyCents === terms.dailyCents ? `${money(terms.dailyCents)} a day` : `${money(terms.minDailyCents)} to ${money(terms.dailyCents)} a day`;
  const stop = terms.stopAtCostPerLeadCents !== undefined ? ` Paused at once if, after ${money(terms.stopAfterSpendCents!)} spent, leads cost more than ${money(terms.stopAtCostPerLeadCents)} each.` : "";
  return `${range}, at most ${money(terms.monthlyCents)} in a calendar month and ${money(terms.totalCents)} in all, from ${day(terms.startsAt)} to ${day(terms.endsAt)}. Covers: ${terms.operations.map((op) => SPEND_OPERATION_WORDS[op].toLowerCase()).join("; ")}.${stop}`;
}

/** A stable fingerprint of what was authorized and for which approved version, so a changed campaign is never covered. */
export function termsKey(versionId: string, terms: SpendTerms): string {
  return JSON.stringify([versionId, terms.dailyCents, terms.minDailyCents, terms.monthlyCents, terms.totalCents, terms.startsAt, terms.endsAt, [...terms.operations].sort(), terms.stopAtCostPerLeadCents ?? null, terms.stopAfterSpendCents ?? null]);
}

export type AuthorizationState = "active" | "revoked" | "expired" | "superseded" | "stopped";

export type SpendRequest = {
  operation: SpendOperation;
  /** The daily budget the campaign would run at after this step. */
  dailyCents: number;
  /** Its daily budget now, for a change. */
  currentDailyCents?: number;
};

export type SpendFacts = {
  now: number;
  /** The campaign's approved version now. An authorization for another version covers nothing. */
  approvedVersionId: string | null;
  /** Reported spend so far, in all and this calendar month, and when it was read. Null when not known. */
  spentTotalCents: number | null;
  spentMonthCents: number | null;
  spendReadAt: number | null;
  /** The campaign has never run, so it has spent nothing whatever any reading says. */
  neverRan: boolean;
  /** When the numbers rule out more spend (lib/marketing/metrics.ts raiseBlocked), why. */
  raiseBlockedBy: string | null;
};

export type Authorization = { state: AuthorizationState; versionId: string; terms: SpendTerms };

export type Verdict = { ok: true } | { ok: false; why: string; ownerMust: boolean };

const no = (why: string, ownerMust = false): Verdict => ({ ok: false, why, ownerMust });

/**
 * Whether one spending step may go ahead now under this authorization. Checked when it is prepared, when a person
 * approves it, and again immediately before the platform is asked.
 */
export function spendVerdict(auth: Authorization | null, request: SpendRequest, facts: SpendFacts): Verdict {
  if (!auth) return no("There is no ad-spend authorization for this campaign. The Owner sets one on the campaign's Launch page.", true);
  if (auth.state !== "active") return no(`The ad-spend authorization for this campaign was ${auth.state === "stopped" ? "ended by Stop Advertising" : auth.state}. The Owner authorizes again before anything spends.`, true);
  if (!facts.approvedVersionId || facts.approvedVersionId !== auth.versionId) return no("The campaign changed since its spending was authorized. The Owner approves the new version and authorizes again.", true);
  const terms = auth.terms;
  const broken = termsProblem(terms, Math.min(facts.now, terms.endsAt - 1));
  if (broken) return no(`The authorization can't be used: ${broken}`, true);
  if (facts.now < terms.startsAt) return no("The authorization hasn't started yet.");
  if (facts.now >= terms.endsAt) return no("The authorization has ended. The Owner authorizes again before anything spends.", true);
  if (!terms.operations.includes(request.operation)) return no(`The authorization doesn't cover this: ${SPEND_OPERATION_WORDS[request.operation].toLowerCase()}.`, true);
  if (!whole(request.dailyCents) || request.dailyCents < 100) return no("The daily budget must be at least $1.");
  if (request.dailyCents > terms.dailyCents) return no(`${money(request.dailyCents)} a day is more than the ${money(terms.dailyCents)} authorized. Only the Owner can authorize more.`, true);
  if (request.dailyCents < terms.minDailyCents) return no(`${money(request.dailyCents)} a day is below the ${money(terms.minDailyCents)} the authorization allows.`);
  const raising = request.operation !== "adjust_budget" || request.dailyCents > (request.currentDailyCents ?? 0);
  if (!raising) return { ok: true };
  // Anything that would spend more needs to know what was spent: a stale or missing reading stops it.
  const spentTotal = facts.neverRan ? 0 : facts.spentTotalCents;
  const spentMonth = facts.neverRan ? 0 : facts.spentMonthCents;
  if (!facts.neverRan && (spentTotal === null || spentMonth === null || facts.spendReadAt === null || facts.now - facts.spendReadAt > SPEND_FRESH_MS)) return no("What this campaign has spent hasn't been read from the ad account recently, so nothing that spends more goes ahead.");
  if (spentTotal! + request.dailyCents > terms.totalCents) return no(`Another day at ${money(request.dailyCents)} would pass the ${money(terms.totalCents)} total authorized (${money(spentTotal!)} spent).`, true);
  if (spentMonth! + request.dailyCents > terms.monthlyCents) return no(`Another day at ${money(request.dailyCents)} would pass this month's ${money(terms.monthlyCents)} limit (${money(spentMonth!)} spent this month).`, true);
  if (request.operation === "adjust_budget" && facts.raiseBlockedBy) return no(`Not raised: ${facts.raiseBlockedBy}`);
  return { ok: true };
}

/** Whether the emergency stop the Owner set has tripped: pause now, whatever else is set. */
export function emergencyStop(terms: SpendTerms, reported: { spendCents: number | null; leads: number | null }): string | null {
  if (terms.stopAtCostPerLeadCents === undefined || terms.stopAfterSpendCents === undefined) return null;
  if (reported.spendCents === null || reported.spendCents < terms.stopAfterSpendCents) return null;
  const leads = reported.leads ?? 0;
  const cpl = leads > 0 ? reported.spendCents / leads : Infinity;
  if (cpl <= terms.stopAtCostPerLeadCents) return null;
  return leads === 0
    ? `${money(reported.spendCents)} spent with no leads, past the emergency stop you set.`
    : `Leads cost ${money(Math.round(cpl))} each after ${money(reported.spendCents)} spent, more than the ${money(terms.stopAtCostPerLeadCents)} emergency stop you set.`;
}
