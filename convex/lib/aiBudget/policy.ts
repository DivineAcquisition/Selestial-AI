/**
 * The rules of the monthly AI ceiling (docs/economics/11-ai-ceiling.md). Pure: every number that decides whether a paid call
 * may start is worked out here, and only convex/lib/aiBudget/ledger.ts acts on it.
 *
 *   exposure = settled + open + unresolved + adjustments
 *   a call starts only if exposure + the most it can cost <= the effective limit
 *
 * HARD_LIMIT_MICROS is the founder's rule: never more than $50 of AI provider expense authorized for one company in one
 * month, whatever its plan, credits, contract, team or agents. Nothing reads it from a setting, a row or a request, and
 * every limit from anywhere passes through `effectiveLimit`, which can only lower it.
 */
export const HARD_LIMIT_MICROS = 50_000_000;
/** Where work stops in ordinary use. The $5 between the two covers provider prices or counts that turn out slightly wrong. */
export const OPERATING_LIMIT_MICROS = 45_000_000;

/**
 * A plan with a lower limit of its own (the Owner's decision of December 31, 2026: Recruiter $10, however it is paid for;
 * every other company $45). Staff can lower either for a plan, an offer or a company, and never raise it.
 */
export const PLAN_LIMITS_MICROS: Readonly<Record<string, number>> = { recruiter: 10_000_000 };
export const planLimit = (plan: string | null | undefined): number | null => (plan && Object.hasOwn(PLAN_LIMITS_MICROS, plan) ? PLAN_LIMITS_MICROS[plan]! : null);

const DAY = 86_400_000;

/** Selestial's own shared work, which belongs to no company. Each has a budget of its own; none can pay for a company's work. */
export const PLATFORM_LIMITS_MICROS = {
  /** Replies to people asking about Selestial (Growth). */
  growth: 25_000_000,
  /** Briefs staff read before a sales call. */
  prospect_brief: 10_000_000,
  /** Finding a booked prospect's website. */
  demo_research: 10_000_000,
  /** Checking that a provider's account still pays. */
  provider_check: 1_000_000,
  /** Staff-run quality comparisons on made-up cases. */
  evaluation: 10_000_000,
} as const;
export type PlatformWork = keyof typeof PLATFORM_LIMITS_MICROS;

const wholeOrZero = (value: number): number => (Number.isSafeInteger(value) && value > 0 ? value : 0);

/** The limit in force: the lowest of the hard limit, the operating limit and any approved lower one. A limit that isn't a whole number is no room at all. */
export function effectiveLimit(approved: readonly (number | null | undefined)[]): number {
  return approved.reduce<number>((lowest, value) => (value === null || value === undefined ? lowest : Math.min(lowest, wholeOrZero(value))), Math.min(HARD_LIMIT_MICROS, OPERATING_LIMIT_MICROS));
}

export type Exposure = { settledMicros: number; openMicros: number; unresolvedMicros: number; adjustmentMicros: number };
export const exposureOf = (row: Exposure): number => row.settledMicros + row.openMicros + row.unresolvedMicros + row.adjustmentMicros;

// ── Periods ─────────────────────────────────────────────────────────────────────────────────────

/** "2026-12", in UTC. The month belongs to the calendar, never to a subscription, so nothing a company buys starts a new one. */
export const monthOf = (at: number): string => new Date(at).toISOString().slice(0, 7);
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);
export function monthBounds(month: string): { from: number; to: number } {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return { from: Date.UTC(year, number - 1, 1), to: Date.UTC(year, number, 1) };
}

/**
 * The months a call may be billed in: the one it starts in, and the next one too when it could still be running past
 * midnight. It is held against both until it is known, so a call at the boundary can't be free in either.
 */
export function liableMonths(now: number, mayRunMs: number): string[] {
  const first = monthOf(now);
  const last = monthOf(now + Math.max(0, mayRunMs));
  return first === last ? [first] : [first, last];
}

/** Spend by day, for the optional rolling limit. */
export type Days = Record<string, number>;
/** What was settled in the 30 days up to and including `now`, from the days of this month and the one before. */
export function rollingSettled(days: readonly Days[], now: number, windowDays = 30): number {
  const oldest = dayOf(now - (windowDays - 1) * DAY);
  const newest = dayOf(now);
  return days.reduce((sum, one) => sum + Object.entries(one).reduce((part, [day, micros]) => (day >= oldest && day <= newest ? part + micros : part), 0), 0);
}

// ── Pace ────────────────────────────────────────────────────────────────────────────────────────

export const STAGES_BPS = [5_000, 7_000, 8_500, 9_500] as const;
export type Stage = 0 | (typeof STAGES_BPS)[number];
/** customer: someone asked for it, or it answers something that just happened. discretionary: Selestial started it on its own. */
export type WorkClass = "customer" | "discretionary";

export function stageOf(exposure: number, limit: number): Stage {
  if (limit <= 0) return 9_500;
  const used = Math.floor((exposure / limit) * 10_000);
  let reached: Stage = 0;
  for (const stage of STAGES_BPS) if (used >= stage) reached = stage;
  return reached;
}

/** The share of the month gone, 0 to 1. */
export function elapsedShare(now: number): number {
  const { from, to } = monthBounds(monthOf(now));
  return Math.min(1, Math.max(0, (now - from) / (to - from)));
}

/**
 * How much of the month's limit Selestial's own work may have used by now. It opens with a fifth of the limit and grows
 * evenly to 85% at the month's end. The last 15% is only ever for what people ask for.
 */
export function discretionaryAllowance(limit: number, now: number): number {
  return Math.floor(limit * (0.2 + 0.65 * elapsedShare(now)));
}

/** When the limit is reached at the pace so far, or null when it isn't this month. Nothing is said from the first day alone. */
export function forecastExhaustion(settled: number, exposure: number, limit: number, now: number): number | null {
  const { from, to } = monthBounds(monthOf(now));
  if (exposure >= limit) return now;
  const elapsed = now - from;
  if (elapsed < DAY || settled <= 0) return null;
  const at = now + ((limit - exposure) / settled) * elapsed;
  return at < to ? Math.round(at) : null;
}

/** Less room than this starts nothing worth starting, so the month counts as used. Half a cent. */
export const LEAST_USEFUL_MICROS = 5_000;

/**
 * How the month stands, for a person: it never carries an amount.
 *   open    work starts as usual
 *   low     past 85%. Extra credits bought now may have nothing to be spent on until next month, so none are sold
 *   used    nothing more starts until next month
 *   paused  Selestial stopped it, or is checking something
 */
export type RoomState = "open" | "low" | "used" | "paused";

// ── The decision ────────────────────────────────────────────────────────────────────────────────

export type DenyReason =
  /** The company's room for the month is used. Nothing more starts until next month. */
  | "exhausted"
  /** This one piece of work is larger than the room left. Smaller work may still fit. */
  | "too_large"
  /** There is room, but calls in progress hold it. Worth asking again in a moment. */
  | "busy"
  /** Selestial's own work, waiting so that people's requests have room. */
  | "paced"
  | "stopped"
  | "reconciling"
  | "blocked"
  | "duplicate"
  | "unavailable";

/** The rule itself. `unresolved` and settled spend are certain or possible bills; `open` may still come back. */
export function admit(input: { exposure: Exposure; chargeMicros: number; limit: number; work: WorkClass; now: number; rolling?: number | null }): { ok: true } | { ok: false; reason: Extract<DenyReason, "exhausted" | "too_large" | "busy" | "paced"> } {
  const { exposure, chargeMicros, limit, work, now } = input;
  if (!Number.isSafeInteger(chargeMicros) || chargeMicros < 0) return { ok: false, reason: "too_large" };
  const total = exposureOf(exposure);
  const fixed = total - exposure.openMicros;
  const over = (used: number) => used + chargeMicros > limit;
  if (over(total) || (input.rolling !== null && input.rolling !== undefined && over(input.rolling + exposure.openMicros + exposure.unresolvedMicros + exposure.adjustmentMicros))) {
    if (fixed >= limit) return { ok: false, reason: "exhausted" };
    if (exposure.openMicros > 0 && !over(fixed)) return { ok: false, reason: "busy" };
    return { ok: false, reason: "too_large" };
  }
  if (work === "discretionary" && total + chargeMicros > discretionaryAllowance(limit, now)) return { ok: false, reason: "paced" };
  return { ok: true };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "January 1", the day a new month's room opens. */
export function resumesOn(now: number): string {
  const { to } = monthBounds(monthOf(now));
  return `${MONTHS[new Date(to).getUTCMonth()]} 1`;
}

/**
 * What a person is told. It never names money, a provider or a model, and never suggests that buying credits would help,
 * because it would not.
 */
export function deniedWords(reason: DenyReason, now: number): string {
  switch (reason) {
    case "exhausted":
      return `This company has used its AI work for the month, so this wasn't started and no credits were used. It opens again on ${resumesOn(now)}. More credits don't change this limit. Everything that doesn't use AI keeps working.`;
    case "too_large":
      return `This needs more AI work than the company has left this month, so it wasn't started and no credits were used. Smaller requests may still work. The limit resets on ${resumesOn(now)}.`;
    case "busy":
      return "Other AI work is finishing for this company, so this wasn't started and no credits were used. Try again in a minute.";
    case "paced":
      return "This is waiting so there's room for what your team asks for. No credits were used.";
    case "stopped":
      return "AI work is paused while Selestial checks something. This wasn't started and no credits were used. Everything that doesn't use AI keeps working.";
    case "reconciling":
      return "Selestial is checking this month's AI use for this company, so this wasn't started and no credits were used. Everything that doesn't use AI keeps working.";
    case "blocked":
      return "This kind of AI work isn't available right now, so it wasn't started and no credits were used.";
    case "duplicate":
      return "This was already sent once, so it wasn't sent again.";
    case "unavailable":
      return "AI work couldn't be started just now. No credits were used. Try again shortly.";
  }
}
