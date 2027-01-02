/**
 * Recurring's addresses and words, in one place (docs/recurring/01-screens.md). No client, address or amount is ever in an
 * address: a plan is named by its kind and id, and its section by a word.
 */
import { usd } from "./finance";
import type { ObligationState } from "../../../convex/lib/notices/schema";

export const RECURRING_PATH = "/app/recurring";
export const RECURRING_TABS = [
  { id: "overview", label: "Overview", path: RECURRING_PATH },
  { id: "plans", label: "Plans", path: `${RECURRING_PATH}/plans` },
  { id: "visits", label: "Visits", path: `${RECURRING_PATH}/visits` },
  { id: "billing", label: "Billing", path: `${RECURRING_PATH}/billing` },
  { id: "memberships", label: "Memberships", path: `${RECURRING_PATH}/memberships` },
] as const;
export type RecurringTab = (typeof RECURRING_TABS)[number]["id"];
export const NEW_PLAN_PATH = `${RECURRING_PATH}/new`;
export const RECURRING_SETTINGS_PATH = `${RECURRING_PATH}/settings`;

export const PLAN_SECTIONS = [
  { id: "overview", label: "Plan" },
  { id: "visits", label: "Visits" },
  { id: "billing", label: "Billing" },
  { id: "activity", label: "Activity" },
] as const;
export type PlanSection = (typeof PLAN_SECTIONS)[number]["id"];

const REF = /^(service|sales):[a-z0-9]{20,64}$/i;
/** The plan an address names, or null. Anything else in its place opens nothing. */
export const refFrom = (value: string | null): string | null => (value && REF.test(value) ? value : null);
export const planHref = (ref: string, section?: PlanSection) => `${RECURRING_PATH}/plans?plan=${encodeURIComponent(ref)}${section && section !== "overview" ? `&part=${section}` : ""}`;

export const STATE = {
  running: { label: "Running", tone: "done" },
  pending: { label: "Starts later", tone: "info" },
  paused: { label: "Paused", tone: "neutral" },
  ended: { label: "Ended", tone: "neutral" },
} as const;
export type PlanState = keyof typeof STATE;

export const COLLECT: Record<"card" | "link" | "draft" | "by_hand", { label: string; words: string }> = {
  card: { label: "Saved card", words: "The card they agreed to is charged when it is due." },
  link: { label: "Pay link", words: "Each bill goes out with a link to pay it." },
  draft: { label: "You check first", words: "Each bill is a draft until you send it." },
  by_hand: { label: "By hand", words: "You invoice each visit yourself. Nothing is billed by itself." },
};
export const BASIS: Record<"per_visit" | "monthly_fee" | "month_of_visits" | "contract_fee" | "by_hand", string> = {
  per_visit: "Each visit, once it's done",
  monthly_fee: "One fee a month, however many visits",
  month_of_visits: "One bill a month for the visits done",
  contract_fee: "The contract's monthly fee",
  by_hand: "No billing agreed on the plan",
};
export const FREQUENCY = { several_weekly: "Several a week", weekly: "Weekly", every_2_weeks: "Every 2 weeks", every_4_weeks: "Every 4 weeks", twice_monthly: "Twice a month", monthly: "Monthly", on_request: "When they ask" } as const;

export const price = (cents: number | null, unit: "visit" | "month") => (cents === null ? "No price agreed" : `${usd(cents)} a ${unit}`);

export type IssueCode = "no_next_visit" | "visit_overdue" | "no_cleaner" | "date_undecided" | "booking_behind" | "service_archived" | "payment_unknown" | "payment_failed" | "card_not_allowed" | "invoice_overdue" | "benefits_expiring" | "ending_soon" | "import_held";
type Facts = { day?: string; at?: number; count?: number; cents?: number } | null;
const dayWords = (day: string | undefined) => (day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "that day");
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** What is wrong, in a few words, and the one thing to press about it. */
export const ISSUE: Record<IssueCode, { short: string; say: (facts: Facts) => string; act: string; section: PlanSection }> = {
  payment_unknown: { short: "Payment not confirmed", say: (f) => `The bank hasn't said whether ${f?.cents ? usd(f.cents) : "a payment"} went through`, act: "Check with the bank", section: "billing" },
  payment_failed: { short: "Payment didn't go through", say: (f) => `The card was refused${f?.cents ? `, ${usd(f.cents)} still owed` : ""}`, act: "See the payment", section: "billing" },
  card_not_allowed: { short: "No card to charge", say: () => "This plan is paid by card, and there is no permission to charge one", act: "See the billing", section: "billing" },
  invoice_overdue: { short: "Bill is late", say: (f) => `${f?.cents ? usd(f.cents) : "A bill"} is past its due date`, act: "See the bill", section: "billing" },
  no_next_visit: { short: "No visit booked", say: (f) => `Nothing is booked, and ${dayWords(f?.day)} is due`, act: "See the visits", section: "visits" },
  visit_overdue: { short: "Visit not closed", say: (f) => `${dayWords(f?.day)}'s visit was never finished or cancelled`, act: "Open the visit", section: "visits" },
  no_cleaner: { short: "Needs a cleaner", say: (f) => `${dayWords(f?.day)} still needs ${many(f?.count ?? 1, "cleaner")}`, act: "Find someone", section: "visits" },
  date_undecided: { short: "Day to agree", say: (f) => `${dayWords(f?.day)} falls on a day you're closed`, act: "Choose a day", section: "visits" },
  booking_behind: { short: "Booking is behind", say: (f) => `Visits are only booked through ${dayWords(f?.day)}`, act: "See the visits", section: "visits" },
  service_archived: { short: "Service is archived", say: () => "No more visits are booked until the service is live again", act: "See the plan", section: "overview" },
  import_held: { short: "Brought in, not started", say: () => "It books and bills nothing until you release it", act: "See the plan", section: "overview" },
  benefits_expiring: { short: "Visits running out", say: (f) => `${many(f?.count ?? 1, "included visit")} can be used until ${dayWords(f?.day)}`, act: "See the plan", section: "overview" },
  ending_soon: { short: "Ends soon", say: (f) => `The last day is ${dayWords(f?.day)}`, act: "See the plan", section: "overview" },
};

/** The days a person picks between, as moments on the company's clock. */
export const VISIT_RANGES = [
  { id: "today", label: "Today", from: 0, days: 1 },
  { id: "tomorrow", label: "Tomorrow", from: 1, days: 1 },
  { id: "week", label: "7 days", from: 0, days: 7 },
  { id: "month", label: "30 days", from: 0, days: 30 },
  { id: "open", label: "Needs a cleaner", from: 0, days: 14 },
  { id: "undecided", label: "Days to agree", from: 0, days: 0 },
] as const;
export type VisitRange = (typeof VISIT_RANGES)[number]["id"];

const TYPES: Record<string, string> = {
  "plan.set_up": "set up the plan",
  "plan.started": "started the plan",
  "plan.standing_set_up": "set up the agreement",
  "plan.visit_skipped": "skipped a visit",
  "plan.paused": "paused the plan",
  "plan.resumed": "started it again",
  "plan.ended": "ended the plan",
  "plan.series_changed": "changed the schedule",
  "plan.price_changed": "changed the price",
  "plan.visits_booked": "booked visits ahead",
  "recurring_plan.created": "started the plan",
  "recurring_plan.visit_skipped": "skipped a visit",
  "recurring_plan.paused": "paused the plan",
  "recurring_plan.resumed": "started it again",
  "recurring_plan.changed": "changed the plan",
  "recurring_plan.ended": "ended the plan",
  "recurring.issue_assigned": "gave someone this to look at",
  "recurring.issue_set_aside": "set something aside",
  "recurring.plan_started": "reviewed it and started it",
  "recurring.client_asked": "asked for a change",
  "recurring.link_made": "made a page for the client",
  "recurring.link_ended": "ended the client's page",
  "membership.joined": "added the membership",
  "membership.adjusted": "changed the included visits",
  "membership.visit_used": "used an included visit",
  "membership.change_planned": "planned a change of membership",
  "membership.refund_settled": "settled a refunded month",
};
/** One line of a plan's history: what was done, with its day and its reason when the record has them. */
export function activityWords(type: string, facts: Record<string, string | number | boolean | null>): { what: string; more: string | null } {
  const day = facts.from ?? facts.day ?? facts.date ?? facts.lastDate ?? facts.effectiveFrom;
  const isDay = typeof day === "string" && /^\d{4}-/.test(day);
  const count = typeof facts.visits === "number" ? many(facts.visits, "visit") : typeof facts.cancelled === "number" && facts.cancelled > 0 ? `${many(facts.cancelled, "visit")} taken off` : null;
  return { what: TYPES[type] ?? type.split(".").at(-1)!.replaceAll("_", " "), more: [isDay ? dayWords(day) : null, count, typeof facts.reason === "string" && facts.reason ? facts.reason : null].filter(Boolean).join(" · ") || null };
}
export const NOTICE_STATE: Record<ObligationState, string> = { awaiting_approval: "waits for your yes", pending: "on its way", sent: "sent", delivered: "delivered", unknown: "not confirmed, and not sent again by itself", blocked: "couldn't go", failed: "didn't arrive", met: "they were told another way", superseded: "replaced by a newer one", preview: "nothing was sent: you're only previewing" };
export { dayWords, many };
