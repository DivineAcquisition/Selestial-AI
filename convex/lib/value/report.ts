/**
 * The Owner's value report: what was paid to Selestial, what work is on record as done, and an estimate of
 * the hours that work would take a person, from minutes the Owner can change.
 *
 * Three things are kept apart and never netted against each other. Money paid is what the billing record
 * lists as paid. Work is counted only where an outcome was confirmed by someone other than the agent: the
 * provider reported a text delivered, a cleaner accepted through their link, a customer's booking was
 * confirmed by its requirements, a crew sent their report. The hours are an estimate, labelled as one, and
 * no dollar saving is worked out from them.
 */

export const VALUE_ACTIVITIES = ["messages_delivered", "visits_staffed", "bookings_confirmed", "visit_reports"] as const;
export type ValueActivity = (typeof VALUE_ACTIVITIES)[number];

export const ACTIVITY_INFO: Record<ValueActivity, { label: string; unit: string; verifiedBy: string; defaultMinutes: number; assumption: string }> = {
  messages_delivered: {
    label: "Texts and emails delivered",
    unit: "message",
    verifiedBy: "The text or email service reported each one delivered.",
    defaultMinutes: 3,
    assumption: "Writing, checking and sending one message by hand.",
  },
  visits_staffed: {
    label: "Visits staffed",
    unit: "visit",
    verifiedBy: "A cleaner accepted the offer through their own link.",
    defaultMinutes: 12,
    assumption: "Finding a free cleaner, offering the visit and confirming them.",
  },
  bookings_confirmed: {
    label: "Bookings confirmed",
    unit: "booking",
    verifiedBy: "Every requirement (payment, agreement, time) was met and the booking confirmed.",
    defaultMinutes: 15,
    assumption: "Following up on payment, the agreement and the time until the booking is firm.",
  },
  visit_reports: {
    label: "Visit reports collected",
    unit: "report",
    verifiedBy: "The crew submitted the checklist and photos from their link.",
    defaultMinutes: 6,
    assumption: "Chasing the crew for the checklist and photos after a visit.",
  },
};

/** The most minutes one item may be set to: a guard against a typo turning an estimate into a fiction. */
export const MAX_MINUTES = 240;

export type Minutes = Record<ValueActivity, number>;

export function defaultMinutes(): Minutes {
  return Object.fromEntries(VALUE_ACTIVITIES.map((key) => [key, ACTIVITY_INFO[key].defaultMinutes])) as Minutes;
}

/** The Owner's minutes over the defaults, each a whole number from 0 to MAX_MINUTES. Unknown keys are dropped. */
export function mergedMinutes(saved: Record<string, number> | null | undefined): Minutes {
  const out = defaultMinutes();
  for (const key of VALUE_ACTIVITIES) {
    const value = saved?.[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = Math.max(0, Math.min(MAX_MINUTES, Math.round(value)));
  }
  return out;
}

/** Refuses a value outside the range instead of quietly changing it: the Owner sees what they set. */
export function checkedMinutes(input: Record<string, number>): { ok: true; minutes: Minutes } | { ok: false; problem: string } {
  for (const [key, value] of Object.entries(input)) {
    if (!(VALUE_ACTIVITIES as readonly string[]).includes(key)) return { ok: false, problem: "That isn't one of the activities in the report." };
    if (!Number.isInteger(value) || value < 0 || value > MAX_MINUTES) return { ok: false, problem: `Minutes must be a whole number from 0 to ${MAX_MINUTES}.` };
  }
  return { ok: true, minutes: mergedMinutes(input) };
}

export type Counts = Record<ValueActivity, number>;

/** Hours a person would spend on the counted work, at the given minutes. An estimate, rounded to a tenth. */
export function estimatedHours(counts: Counts, minutes: Minutes): { total: number; byActivity: Record<ValueActivity, number> } {
  const byActivity = {} as Record<ValueActivity, number>;
  let total = 0;
  for (const key of VALUE_ACTIVITIES) {
    const hours = (counts[key] * minutes[key]) / 60;
    byActivity[key] = Math.round(hours * 10) / 10;
    total += hours;
  }
  return { total: Math.round(total * 10) / 10, byActivity };
}

/** Paid invoices in the period, from the billing record's own list. Refunds are listed by billing, not netted here. */
export function paidInPeriod(invoices: { status: string; cents: number; createdAt: number; currency: string }[], from: number, to: number): { cents: number; count: number; otherCurrency: boolean } {
  const paid = invoices.filter((row) => row.status === "paid" && row.createdAt >= from && row.createdAt < to);
  return { cents: paid.filter((row) => row.currency.toLowerCase() === "usd").reduce((sum, row) => sum + row.cents, 0), count: paid.length, otherCurrency: paid.some((row) => row.currency.toLowerCase() !== "usd") };
}
