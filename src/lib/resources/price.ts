/**
 * The public house cleaning price calculator: what an owner types, checked, then priced by the product's own calculator
 * (convex/lib/chat/pricing.ts). Everything here runs in the visitor's browser and nothing is sent, stored or put in the
 * address.
 */
import { priceCheck, pricing, type PricingResult } from "../../../convex/lib/chat/pricing";
import { dollars, plainHours, readForm, shortDollars, type Spec } from "./numbers";

export const PRICE_FIELDS = ["people", "hours", "pay", "payroll", "driveMinutes", "driveCost", "supplies", "overhead", "margin", "current"] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export type PriceForm = Record<PriceField, string>;

export const FIELD: Record<PriceField, Spec> = {
  people: { label: "People on the job", hint: "Everyone cleaning, you included.", kind: "count", min: 1, max: 20 },
  hours: { label: "Hours at the home", hint: "On the clock, start to finish.", kind: "hours", min: 0.25, max: 24 },
  pay: { label: "Pay per person, per hour", hint: "Put in pay for yourself too.", kind: "money", min: 100, max: 50_000 },
  payroll: { label: "Payroll costs on top of pay", hint: "Employer taxes and insurance, as a share of pay.", kind: "percent", min: 0, max: 100 },
  driveMinutes: { label: "Paid drive time, per person", hint: "Minutes getting to this home from the last one.", kind: "minutes", min: 0, max: 480 },
  driveCost: { label: "Gas, tolls and parking", hint: "For this visit.", kind: "money", min: 0, max: 100_000 },
  supplies: { label: "Supplies used", hint: "For this visit.", kind: "money", min: 0, max: 100_000 },
  overhead: { label: "Share of your monthly bills", hint: "Phone, insurance, software and ads for a month, divided by visits that month.", kind: "money", min: 0, max: 500_000 },
  margin: { label: "Profit you want to keep", hint: "As a share of the price.", kind: "percent", min: 0, max: 90 },
  current: { label: "What you charge now", hint: "Leave it empty if you’re not sure.", kind: "money", min: 100, max: 1_000_000, optional: true },
};

/** Placeholders for the worked example, shown as an example wherever they appear. Not a wage, a price or an average. */
export const EXAMPLE: PriceForm = { people: "2", hours: "2.5", pay: "20", payroll: "10", driveMinutes: "20", driveCost: "6", supplies: "6", overhead: "25", margin: "20", current: "180" };

/** Every price is rounded up to the next $5, so rounding never eats the margin. */
export const ROUND_TO_CENTS = 500;

export type PriceAnswer = {
  /** Rounded up to the next $5. */
  priceCents: number;
  result: PricingResult;
  /** Pay plus payroll costs, for one person for one hour. */
  loadedHourCents: number;
  drivePayCents: number;
  driveCostCents: number;
  suppliesCents: number;
  overheadCents: number;
  profitCents: number;
  marginPercent: number;
  markupPercent: number;
  perPersonHourCents: number;
  perClockHourCents: number;
  /** What today's price leaves, when one was given. */
  current: { priceCents: number; profitCents: number; marginPercent: number } | null;
};

export function priceFor(form: PriceForm): { answer: PriceAnswer | null; errors: Partial<Record<PriceField, string>> } {
  const { at, errors, ready } = readForm(FIELD, form);
  if (!ready) return { answer: null, errors };
  const people = at.people!;
  const loadedHourCents = Math.round((at.pay! * (100 + at.payroll!)) / 100);
  const drivePayCents = Math.round((people * at.driveMinutes! * loadedHourCents) / 60);
  const result = pricing({
    crewSize: people,
    elapsedHours: at.hours!,
    laborCostPerHourCents: loadedHourCents,
    suppliesCents: at.supplies!,
    travelCents: drivePayCents + at.driveCost!,
    overheadPerVisitCents: at.overhead!,
    targetMarginPercent: at.margin!,
    roundToCents: ROUND_TO_CENTS,
  });
  const check = result.checks[0];
  return {
    errors,
    answer: {
      priceCents: check.priceCents,
      result,
      loadedHourCents,
      drivePayCents,
      driveCostCents: at.driveCost!,
      suppliesCents: at.supplies!,
      overheadCents: at.overhead!,
      profitCents: check.profitCents,
      marginPercent: check.marginPercent,
      markupPercent: check.markupPercent,
      perPersonHourCents: check.perLaborHourCents,
      perClockHourCents: check.perElapsedHourCents ?? check.perLaborHourCents,
      current: at.current === null ? null : { priceCents: at.current, ...priceCheck(result.totalCostCents, at.current) },
    },
  };
}

/** The working, line by line: what each cost is and how it was reached. The page, the copy and the print all use these. */
export function workingFor(answer: PriceAnswer): { label: string; how: string; cents: number }[] {
  const { result } = answer;
  return [
    { label: "Cleaning", how: `${result.crewSize} ${result.crewSize === 1 ? "person" : "people"} × ${plainHours(result.elapsedHours ?? 0)} hours = ${plainHours(result.laborHours)} paid hours, at ${dollars(answer.loadedHourCents)}`, cents: result.laborCents },
    { label: "Driving", how: `${dollars(answer.drivePayCents)} in paid time + ${dollars(answer.driveCostCents)} in gas, tolls and parking`, cents: answer.drivePayCents + answer.driveCostCents },
    { label: "Supplies", how: "As you entered", cents: answer.suppliesCents },
    { label: "Monthly bills", how: "This visit’s share, as you entered", cents: answer.overheadCents },
  ];
}

/** The result as plain text, for the copy button. */
export function priceText(answer: PriceAnswer, targetMargin: string): string {
  const lines = workingFor(answer).map((line) => `${line.label}: ${dollars(line.cents)} (${line.how})`);
  return [
    `Estimated price: ${shortDollars(answer.priceCents)}`,
    "",
    ...lines,
    `Total cost: ${dollars(answer.result.totalCostCents)}`,
    `Price for a ${targetMargin.trim().replace(/%$/, "")}% margin, rounded up to the next $5: ${shortDollars(answer.priceCents)}`,
    `Leaves ${dollars(answer.profitCents)}: ${answer.marginPercent}% of the price.`,
    ...(answer.current ? [`At today’s price of ${shortDollars(answer.current.priceCents)}: ${answer.current.profitCents < 0 ? `a loss of ${dollars(-answer.current.profitCents)}` : `${dollars(answer.current.profitCents)} left, ${answer.current.marginPercent}% of the price`}.`] : []),
    "",
    "An estimate from the numbers entered. Worked out at selestial.io/resources/house-cleaning-price-calculator",
  ].join("\n");
}
