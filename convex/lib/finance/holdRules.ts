/**
 * Payment Protection's rules that need no database: the states a hold can be in, when it is tried, what a decline means and
 * what a person reads about it (docs/finance/payment-protection.md). Every time is milliseconds since 1970; the clock is
 * always given, never read here.
 */
import { v } from "convex/values";

import { literals } from "../statuses";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const HOLD_STATES = [
  "scheduled",
  "authorizing",
  "action_required",
  "authorized",
  "expiring",
  "release_pending",
  "released",
  "expired",
  "capture_pending",
  "captured",
  "failed",
  "reconciliation_required",
  "not_needed",
] as const;
export type HoldState = (typeof HOLD_STATES)[number];
export const holdStateValidator = literals(HOLD_STATES);

/** Which state may follow which. A state only the provider can put a hold in is reached from its answer and nothing else. */
export const HOLD_CHANGES: Record<HoldState, readonly HoldState[]> = {
  scheduled: ["authorizing", "action_required", "failed", "not_needed"],
  authorizing: ["authorized", "expiring", "scheduled", "action_required", "failed", "reconciliation_required", "captured", "released", "expired", "not_needed"],
  action_required: ["scheduled", "authorizing", "failed", "not_needed", "reconciliation_required"],
  authorized: ["expiring", "capture_pending", "release_pending", "released", "expired", "captured", "reconciliation_required"],
  expiring: ["authorized", "capture_pending", "release_pending", "released", "expired", "captured", "reconciliation_required"],
  capture_pending: ["captured", "authorized", "expiring", "released", "expired", "reconciliation_required"],
  release_pending: ["released", "expired", "captured", "authorized", "expiring", "reconciliation_required"],
  reconciliation_required: ["authorized", "expiring", "captured", "released", "expired", "scheduled", "action_required", "failed", "not_needed", "release_pending", "capture_pending"],
  released: ["scheduled", "action_required", "not_needed"],
  expired: ["scheduled", "action_required", "not_needed"],
  failed: ["scheduled", "authorizing", "action_required", "not_needed"],
  captured: [],
  not_needed: ["scheduled"],
};

/** The bank may be holding money, or is being asked to. Nothing else may collect for the same work. */
export const HOLDING: ReadonlySet<HoldState> = new Set(["authorizing", "authorized", "expiring", "capture_pending", "release_pending", "reconciliation_required"]);
/** The provider said the money is reserved and has not said otherwise since. */
export const RESERVED: ReadonlySet<HoldState> = new Set(["authorized", "expiring"]);
/** Finished for this revision of the work. */
export const ENDED: ReadonlySet<HoldState> = new Set(["captured", "released", "expired", "failed", "not_needed"]);

/** What `invoices.protection` says while the hold owns the money, or undefined when the balance may be asked for another way. */
export function stageOf(state: HoldState): "scheduled" | "held" | "settling" | undefined {
  if (state === "scheduled") return "scheduled";
  if (RESERVED.has(state)) return "held";
  return HOLDING.has(state) ? "settling" : undefined;
}

// ── When ────────────────────────────────────────────────────────────────────────────────────────────

export const LEAD_HOURS = [24, 48, 72] as const;
export type LeadHours = (typeof LEAD_HOURS)[number];
export const leadHoursValidator = v.union(v.literal(24), v.literal(48), v.literal(72));
export const DEFAULT_LEAD: LeadHours = 48;

/** The first authorization and any after it, for one revision of the work. A ceiling, never a target. */
export const MAX_ATTEMPTS = 3;
/** Later tries happen at these hours before arrival, when the bank allows another and there is time. */
const RETRY_AT_HOURS = [24, 6] as const;
/** Two tries are never closer than this. */
const RETRY_GAP = 4 * HOUR;
/** Booked this close to the visit, there is one try and then a person. */
const SHORT_NOTICE = DAY;

/** How long after the visit's end a person may take to review it before a hold stops being safe to rely on. */
export const REVIEW_TIME = DAY;
/** A hold this close to its deadline is brought to a person. */
export const EXPIRY_WARNING = DAY;
/** Never asked to collect this close to the deadline: the answer could come after it. */
export const CAPTURE_MARGIN = 10 * MINUTE;
/** The shortest a card network keeps a merchant's own authorization (Visa, 4 days 18 hours). Used only to say no early. */
export const SHORTEST_HOLD = 4 * DAY + 18 * HOUR;

/** When the hold is first due: the lead time before arrival, or now when the visit is already closer. */
export const holdDueAt = (startsAt: number, leadHours: number, now: number) => Math.max(now, startsAt - leadHours * HOUR);

/** Until when a hold has to last: the end of the visit, and time to review it. */
export const neededUntil = (endsAt: number) => endsAt + REVIEW_TIME;

/** Whether a visit this long can be held for at this lead time inside the shortest window a card network gives. */
export const fitsOneHold = (startsAt: number, endsAt: number, leadHours: number) => neededUntil(endsAt) - (startsAt - leadHours * HOUR) <= SHORTEST_HOLD;

/** When to try again after a temporary refusal, or null: no tries left, too close to the visit, or a short-notice booking. */
export function nextTryAt(input: { startsAt: number; firstTryAt: number; lastTryAt: number; attempts: number }): number | null {
  if (input.attempts >= MAX_ATTEMPTS || input.startsAt - input.firstTryAt < SHORT_NOTICE) return null;
  const at = RETRY_AT_HOURS.map((hours) => input.startsAt - hours * HOUR).find((time) => time >= input.lastTryAt + RETRY_GAP);
  return at ?? null;
}

// ── What a refusal means ────────────────────────────────────────────────────────────────────────────

export const REFUSALS = ["temporary", "card", "authentication", "no_card", "account", "invalid"] as const;
export type Refusal = (typeof REFUSALS)[number];
export const refusalValidator = literals(REFUSALS);

/** Declines the same card can get past by itself later. Everything else needs the customer. */
const TEMPORARY = new Set(["insufficient_funds", "processing_error", "issuer_not_available", "try_again_later", "reenter_transaction", "withdrawal_count_limit_exceeded", "card_velocity_exceeded"]);

/**
 * What to do about a refused authorization. The network's own advice wins over the code: "do not try again" is never tried
 * again, whatever the reason was.
 */
export function refusalOf(input: { status: number; code: string | null; declineCode?: string | null; adviceCode?: string | null }): Refusal {
  if (input.code === "authentication_required" || input.declineCode === "authentication_required") return "authentication";
  if (input.status === 401 || input.status === 403 || input.code === "account_invalid") return "account";
  if (input.adviceCode === "do_not_try_again" || input.adviceCode === "confirm_card_data") return "card";
  if (input.adviceCode === "try_again_later") return "temporary";
  if (input.code === "resource_missing" || input.code === "payment_method_unactivated") return "no_card";
  const code = input.declineCode ?? input.code ?? "";
  if (TEMPORARY.has(code)) return "temporary";
  if (input.status === 402 || /^(card_|expired_card|incorrect_|invalid_(cvc|expiry|number|account))/.test(code)) return "card";
  return "invalid";
}

export const REFUSAL_WORDS: Record<Refusal, string> = {
  temporary: "The bank didn't approve the hold this time.",
  card: "The bank declined the card.",
  authentication: "The customer's bank wants them to approve the hold themselves.",
  no_card: "There is no saved card to place the hold on.",
  account: "The company's payment account can't take cards right now.",
  invalid: "The payment provider refused the hold.",
};

// ── Why it can't be captured now ────────────────────────────────────────────────────────────────────

export const BLOCKS = ["concern", "bank_dispute", "review_overdue", "expiry_unknown", "expiry_early", "collection_off", "account_changed", "collect_refused"] as const;
export type Block = (typeof BLOCKS)[number];
export const blockValidator = literals(BLOCKS);
export const BLOCK_WORDS: Record<Block, string> = {
  concern: "There is an open concern about this visit. Settle it before anything is collected.",
  bank_dispute: "The customer disputed a payment on this invoice with their bank.",
  review_overdue: "The visit is over and nobody has reviewed it yet.",
  expiry_unknown: "The provider didn't say how long the hold lasts, so it can't be relied on.",
  expiry_early: "The hold ends before the visit can be finished and reviewed.",
  collection_off: "Collecting from saved cards is switched off.",
  account_changed: "The hold is on a payment account that isn't connected any more.",
  collect_refused: "The provider refused to collect from the hold. Check the payment there before trying again.",
};

// ── Words and looks ─────────────────────────────────────────────────────────────────────────────────

export type HoldTone = "muted" | "info" | "warning" | "danger" | "success" | "progress";
export type HoldFacts = {
  state: HoldState;
  block?: { reason: Block } | null;
  capturableCents?: number;
  captureBefore?: number;
  checkedAt?: number;
  problem?: string;
};

/**
 * Whether this hold can be called protection for what is owed: the provider said so, its deadline is known and late enough,
 * and it covers the whole amount. Anything less is said for what it is.
 */
export function isProtected(hold: HoldFacts, owedCents: number, endsAt: number, now: number): boolean {
  return hold.state === "authorized" && hold.checkedAt !== undefined && !hold.block && owedCents > 0 && (hold.capturableCents ?? 0) >= owedCents && hold.captureBefore !== undefined && hold.captureBefore > now && hold.captureBefore >= neededUntil(endsAt);
}

/** The one badge every staff screen shows. No amounts, so it can be shown to people who don't see money. */
export function badgeOf(hold: HoldFacts, owedCents: number, endsAt: number, now: number): { label: string; tone: HoldTone; next: string } {
  const past = hold.captureBefore !== undefined && hold.captureBefore <= now;
  switch (hold.state) {
    case "scheduled":
      return { label: "Hold scheduled", tone: "info", next: "The card is asked to reserve the balance before the visit." };
    case "authorizing":
      return { label: "Placing the hold", tone: "progress", next: "Waiting for the bank's answer." };
    case "action_required":
      return { label: "Card needs attention", tone: "danger", next: "The customer has to update or approve their card, or pay another way." };
    case "authorized":
      if (past) return { label: "Checking the hold", tone: "warning", next: "The hold's deadline has passed. Selestial is reading it from the provider." };
      if (hold.block) return { label: "Held, collection blocked", tone: "warning", next: BLOCK_WORDS[hold.block.reason] };
      if (!isProtected(hold, owedCents, endsAt, now)) return { label: "Partly held", tone: "warning", next: "The hold doesn't cover everything that is owed." };
      return { label: "Payment protected", tone: "success", next: "Collected after the finished visit is reviewed." };
    case "expiring":
      return { label: past ? "Checking the hold" : "Hold ends soon", tone: "warning", next: hold.block ? BLOCK_WORDS[hold.block.reason] : "Review the visit, or release the hold and ask for payment another way." };
    case "capture_pending":
      return { label: "Collecting", tone: "progress", next: "Waiting for the provider to confirm the payment." };
    case "captured":
      return { label: "Collected", tone: "success", next: "The balance was collected from the hold." };
    case "release_pending":
      return { label: "Releasing the hold", tone: "progress", next: "Waiting for the provider to confirm the release." };
    case "released":
      return { label: "Hold released", tone: "muted", next: "The money was never taken. Ask for the balance another way if any is owed." };
    case "expired":
      return { label: "Hold expired", tone: "danger", next: "The money was never taken. Ask for the balance another way." };
    case "failed":
      return { label: "Not protected", tone: "danger", next: "No hold could be placed. Decide whether the visit goes ahead, and ask for payment another way." };
    case "reconciliation_required":
      return { label: "Checking with the bank", tone: "warning", next: "The last answer was lost or didn't match. Nothing else is tried until it is known." };
    case "not_needed":
      return { label: "No hold needed", tone: "muted", next: "Nothing was reserved." };
  }
}
