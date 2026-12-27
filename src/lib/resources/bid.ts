/**
 * The commercial bid calculator: one month of a contract, priced by the product's own calculator (convex/lib/chat/pricing.ts),
 * the same function the house price calculator uses. Runs in the visitor's browser and sends
 * nothing. "Continue this bid in Selestial" is the one exception, and only when pressed (src/app/resources/bid-actions.ts).
 */
import { pricing } from "../../../convex/lib/chat/pricing";
import { dollars, plainHours, readForm, shortDollars, type Spec } from "./numbers";

export const BID_FIELDS = ["people", "hours", "visits", "area", "pay", "payroll", "supplies", "other", "overhead", "margin"] as const;
export type BidField = (typeof BID_FIELDS)[number];
export type BidForm = Record<BidField, string>;

export const BID_FIELD: Record<BidField, Spec> = {
  people: { label: "People each visit", hint: "Everyone cleaning.", kind: "count", min: 1, max: 60 },
  hours: { label: "Hours each visit", hint: "On the clock, start to finish.", kind: "hours", min: 0.25, max: 24 },
  visits: { label: "Visits a week", hint: "5 is every weekday.", kind: "hours", min: 0.25, max: 21 },
  area: { label: "Square feet you’ll clean", hint: "Skip it if you don’t know yet.", kind: "area", min: 100, max: 2_000_000, optional: true },
  pay: { label: "Pay per person, per hour", hint: "Count any night or weekend extra.", kind: "money", min: 100, max: 50_000 },
  payroll: { label: "Payroll costs on top of pay", hint: "Employer taxes and insurance, as a share of pay.", kind: "percent", min: 0, max: 100 },
  supplies: { label: "Supplies a month", hint: "Liners, paper and soap too, if you provide them.", kind: "money", min: 0, max: 5_000_000 },
  other: { label: "Driving and equipment a month", hint: "For this site only.", kind: "money", min: 0, max: 5_000_000 },
  overhead: { label: "Share of your monthly bills", hint: "Insurance, software, office. This contract’s part.", kind: "money", min: 0, max: 5_000_000 },
  margin: { label: "Profit you want to keep", hint: "As a share of the price.", kind: "percent", min: 0, max: 90 },
};

/** Placeholders for the worked example, labelled as one wherever they appear. Not a wage, a rate or an average. */
export const BID_EXAMPLE: BidForm = { people: "2", hours: "3", visits: "5", area: "8000", pay: "20", payroll: "10", supplies: "120", other: "150", overhead: "300", margin: "20" };

/** A year of visits spread over twelve months. Four weeks a month would leave four weeks a year unpaid. */
export const visitsAMonth = (perWeek: number) => (perWeek * 52) / 12;

export type BidAnswer = {
  /** Rounded up to the next $5. */
  priceCents: number;
  people: number;
  hours: number;
  visitsPerWeek: number;
  visits: number;
  laborHours: number;
  loadedHourCents: number;
  /** In the drawing's order: cleaning, driving and equipment, supplies, monthly bills. */
  laborCents: number;
  otherCents: number;
  suppliesCents: number;
  overheadCents: number;
  totalCostCents: number;
  profitCents: number;
  marginPercent: number;
  markupPercent: number;
  perVisitCents: number;
  /** Only when a size was given. */
  area: { feet: number; perFootCents: number; feetPerPersonHour: number } | null;
};

export function bidFor(form: BidForm): { answer: BidAnswer | null; errors: Partial<Record<BidField, string>> } {
  const { at, errors, ready } = readForm(BID_FIELD, form);
  if (!ready) return { answer: null, errors };
  const visits = visitsAMonth(at.visits!);
  const perVisit = at.people! * at.hours!;
  // The shared calculator prices up to 10,000 labor-hours at once.
  if (perVisit * visits > 10_000) return { answer: null, errors: { ...errors, hours: "That’s more than 10,000 hours a month. Price a site this big in parts." } };
  const loadedHourCents = Math.round((at.pay! * (100 + at.payroll!)) / 100);
  const result = pricing({
    laborHours: perVisit * visits,
    laborCostPerHourCents: loadedHourCents,
    suppliesCents: at.supplies!,
    travelCents: 0,
    otherDirectCents: at.other!,
    overheadPerVisitCents: at.overhead!,
    targetMarginPercent: at.margin!,
    roundToCents: 500,
  });
  const check = result.checks[0];
  return {
    errors,
    answer: {
      priceCents: check.priceCents,
      people: at.people!,
      hours: at.hours!,
      visitsPerWeek: at.visits!,
      visits,
      laborHours: result.laborHours,
      loadedHourCents,
      laborCents: result.laborCents,
      otherCents: at.other!,
      suppliesCents: at.supplies!,
      overheadCents: at.overhead!,
      totalCostCents: result.totalCostCents,
      profitCents: check.profitCents,
      marginPercent: check.marginPercent,
      markupPercent: check.markupPercent,
      perVisitCents: Math.round(check.priceCents / visits),
      area: at.area === null ? null : { feet: at.area, perFootCents: Math.round((check.priceCents / at.area) * 10) / 10, feetPerPersonHour: Math.round(at.area / perVisit) },
    },
  };
}

export function bidWorking(answer: BidAnswer): { label: string; how: string; cents: number }[] {
  return [
    { label: "Cleaning", how: `${answer.people} ${answer.people === 1 ? "person" : "people"} × ${plainHours(answer.hours)} hours × ${plainHours(answer.visits)} visits = ${plainHours(answer.laborHours)} paid hours, at ${dollars(answer.loadedHourCents)}`, cents: answer.laborCents },
    { label: "Driving and equipment", how: "For the month, as you entered", cents: answer.otherCents },
    { label: "Supplies", how: "For the month, as you entered", cents: answer.suppliesCents },
    { label: "Monthly bills", how: "This contract’s share, as you entered", cents: answer.overheadCents },
  ];
}

export const footWords = (cents: number) => `${cents.toLocaleString("en-US")}¢`;

export function bidText(answer: BidAnswer, targetMargin: string): string {
  return [
    `Estimated monthly price: ${shortDollars(answer.priceCents)}`,
    "",
    ...bidWorking(answer).map((line) => `${line.label}: ${dollars(line.cents)} (${line.how})`),
    `Total cost a month: ${dollars(answer.totalCostCents)}`,
    `Price for a ${targetMargin.trim().replace(/%$/, "")}% margin, rounded up to the next $5: ${shortDollars(answer.priceCents)}`,
    `Leaves ${dollars(answer.profitCents)} a month: ${answer.marginPercent}% of the price.`,
    `About ${dollars(answer.perVisitCents)} a visit${answer.area ? `, or ${footWords(answer.area.perFootCents)} a square foot each month` : ""}.`,
    "",
    "An estimate from the numbers entered. Worked out at selestial.io/resources/commercial-cleaning-bid-calculator",
  ].join("\n");
}

/** What to find out on site before naming a price. */
export const SITE_VISIT: { title: string; items: string[] }[] = [
  { title: "Measure", items: ["The rooms you’ll clean, not the whole building", "Restrooms: how many, and how many toilets and sinks", "Floors: how much is carpet, and how much is hard", "Trash: how many bins, and how far to the dumpster"] },
  { title: "Ask", items: ["Which days, and between what hours?", "Who gives you keys, codes and the alarm?", "Who pays for paper, soap and liners?", "What does the cleaner you have now get wrong?", "Who says yes, and when do they need the bid?"] },
  { title: "Look for", items: ["Floors that need stripping or a deep clean first", "Stairs, high glass and anything that needs a ladder", "Food, medical or lab areas with their own rules", "Somewhere to park, fill a bucket and lock up supplies"] },
];

export const siteVisitText = () => ["Before you price it: the site visit", "", ...SITE_VISIT.flatMap((group) => [group.title, ...group.items.map((item) => `[ ] ${item}`), ""])].join("\n").trim();
