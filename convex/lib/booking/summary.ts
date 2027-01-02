/**
 * What a customer is buying, in one shape: every published task grouped by room, what isn't included, the
 * extras they chose with quantities, how often, and the facts about the property the price used. The review
 * before paying, the confirmation, the crew's visit and the invoice are all written from this, so they agree.
 *
 * Built from one service version and the customer's own choices. Access answers, team notes, costs and labor
 * are not in it.
 */
import { quote as runQuote, scheduleFacts, type QuoteInput } from "../services/engine";
import { formatCents, scheduleLabel } from "../services/words";
import { chosenSpaces, scopeFor, spaceWords } from "../services/spaces";
import type { Schedule, Spec } from "../services/spec";
import type { HomeFacts, Selection } from "./logic";

export type SummaryExtra = { id: string; label: string; quantity: number; included: boolean };

/**
 * How often, and what one price buys. The two are separate promises: a plan billed by the month can visit every 14
 * days (two or three times in a month) or a fixed number of times, and a repeating visit is charged each time.
 */
export type Cadence = {
  kind: "one_time" | "two_visits" | "per_visit" | "monthly_schedule" | "monthly_visits";
  /** "One time", "Every 14 days", "4 visits each calendar month". */
  visits: string;
  /** What one price buys: "per visit", "per calendar month". */
  price: string;
  /** Null for one visit. What the first amount is for, and what comes after it. */
  first: string | null;
  renews: string | null;
  /** Each later visit or month, before anything a date can change. Null for one visit or when it can't be worked out. */
  renewalCents: number | null;
  /** How extras are charged, when any were chosen. */
  extras: string | null;
};

export type BookingSummary = {
  name: string;
  description: string;
  /** Every published task, in the service's own order, under its room or section. An empty title is "no section". */
  sections: { title: string; items: string[] }[];
  itemCount: number;
  excluded: string[];
  extras: SummaryExtra[];
  /** How often, or null for one visit. Never null for a plan: `cadence` says the rest. */
  frequency: string | null;
  cadence: Cadence;
  property: { label: string; value: string }[];
  /** Two visits sold together: each one's own name, tasks and time. Everything above is then the first's, or for both. */
  visits?: BookingSummary[];
  /** A plan whose first visit is another service: that one's name. The tasks above are the first visit's. */
  firstName?: string;
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function propertyFacts(spec: Spec, home: HomeFacts, selection: Selection | null, sizeLabel: string | null): BookingSummary["property"] {
  const out: BookingSummary["property"] = [];
  // A home's size is the crew's to know even when it changes no price.
  const area = spec.pricing.method === "size_bands" || spec.pricing.method === "per_area" ? spec.pricing.unit : home.sizeKey && spec.pricing.method !== "per_unit" && spec.pricing.method !== "spaces" ? "sq_ft" : null;
  if (area && home.area !== undefined) out.push({ label: "Size", value: sizeLabel ?? `${home.area.toLocaleString("en-US")} ${area === "sq_ft" ? "sq ft" : "m²"}` });
  if (spec.pricing.method === "bed_bath") {
    if (home.bedrooms !== undefined) out.push({ label: "Bedrooms", value: String(home.bedrooms) });
    if (home.bathrooms !== undefined) out.push({ label: "Bathrooms", value: String(home.bathrooms + (home.halfBaths ?? 0) * 0.5) });
  }
  if (spec.str?.enabled && home.beds !== undefined) out.push({ label: "Beds", value: String(home.beds) });
  const units = selection?.units ?? home.units;
  if (spec.pricing.method === "per_unit" && units !== undefined) out.push({ label: "Quantity", value: plural(units, spec.pricing.unitWord) });
  const spaces = chosenSpaces(spec, selection?.spaces);
  if (spaces.length) out.push({ label: "Spaces", value: spaceWords(spaces) });
  const levels = spec.modifiers.condition.enabled ? spec.modifiers.condition.levels : [];
  if (levels.length) {
    const level = levels.find((l) => l.id === selection?.condition) ?? levels[0]!;
    out.push({ label: "Condition", value: level.label });
  }
  for (const q of spec.questions) {
    const answer = selection?.answers[q.id];
    if (answer !== undefined && answer !== "") out.push({ label: q.label, value: typeof answer === "boolean" ? (answer ? "Yes" : "No") : String(answer) });
  }
  return out;
}

/** The service's own word for one price: "per visit", "per turnover". */
const priceUnit = (spec: Spec) => `per ${spec.visitWord}`;

/**
 * The cadence of a choice, from the service and never from a default: only one visit is called "One time". `input` is the
 * engine's input for the quote; later visits are priced from it without the first visit's reset, its extras and its date.
 */
export function cadenceOf(spec: Spec, selection: Selection | null, input?: QuoteInput): Cadence {
  const p = spec.pricing;
  const extras = Boolean(selection?.addOns.some((a) => a.quantity > 0));
  if (p.method === "recurring_package") {
    const included = p.basis === "included";
    const facts = scheduleFacts(p.schedule);
    const [low, high] = facts.visitsPerMonthRange;
    return {
      kind: included ? "monthly_visits" : "monthly_schedule",
      visits: included ? `${plural(p.includedVisits, "visit")} each calendar month` : scheduleLabel(p.schedule),
      price: "per calendar month",
      first: "The first month",
      renews: `${formatCents(p.monthlyCents)} each calendar month, ${included ? `for ${plural(p.includedVisits, "visit")}` : low === high ? `for ${plural(low, "visit")}` : `whether it has ${low} or ${high} visits`}`,
      renewalCents: p.monthlyCents,
      extras: extras ? "Extras are billed with the visit they're done on, not every month." : null,
    };
  }
  const schedule = selection?.schedule && spec.modifiers.recurring.enabled ? (selection.schedule as Schedule) : null;
  if (!schedule) return { kind: "one_time", visits: "One time", price: priceUnit(spec), first: null, renews: null, renewalCents: null, extras: null };
  const later = input ? laterVisit(spec, input) : null;
  return {
    kind: "per_visit",
    visits: scheduleLabel(schedule),
    price: priceUnit(spec),
    first: `The first ${spec.visitWord}`,
    renews: later === null ? `Charged for each ${spec.visitWord}` : `${formatCents(later)} for each ${spec.visitWord} after the first`,
    renewalCents: later,
    extras: extras ? `Extras are for the first ${spec.visitWord} only.` : null,
  };
}

/** One later visit of a repeating schedule: the same home and choices, without what only the first visit has. */
export function laterVisit(spec: Spec, input: QuoteInput): number | null {
  const next: QuoteInput = { ...input, firstVisit: false };
  delete next.addOns;
  delete next.date;
  delete next.dayFullnessPercent;
  delete next.rush;
  // A form's promotion is for this booking, not for every visit after it.
  delete next.promotionId;
  return runQuote(spec, next).totalCents;
}

export function bookingSummary(spec: Spec, input: { displayName?: string; home: HomeFacts; selection: Selection | null; sizeLabel?: string | null; quoteInput?: QuoteInput }): BookingSummary {
  const sections: BookingSummary["sections"] = [];
  // A focused clean covers the spaces chosen: their tasks, how many of each, and nothing from the rooms left out.
  const spaces = chosenSpaces(spec, input.selection?.spaces);
  const included = scopeFor(spec, input.selection?.spaces);
  for (const item of included) {
    const own = item.section?.trim() ?? "";
    const many = spaces.find(({ space, quantity }) => quantity > 1 && space.section?.trim().toLowerCase() === own.toLowerCase())?.quantity;
    const title = own && many ? `${own} × ${many}` : own;
    let section = sections.find((s) => s.title === title);
    if (!section) sections.push((section = { title, items: [] }));
    section.items.push(item.label);
  }
  const selection = input.selection;
  const extras: SummaryExtra[] = [];
  for (const chosen of selection?.addOns ?? []) {
    const addOn = spec.addOns.find((a) => a.id === chosen.id);
    if (!addOn || chosen.quantity <= 0) continue;
    extras.push({ id: addOn.id, label: addOn.label, quantity: Math.min(chosen.quantity, addOn.maxQuantity), included: Boolean(addOn.coversItemId && spec.included.some((i) => i.id === addOn.coversItemId)) });
  }
  // A bought extra is in this booking, so the same words are not also listed as left out.
  const bought = new Set(extras.map((e) => e.label.trim().toLowerCase()));
  const cadence = cadenceOf(spec, selection, input.quoteInput);
  return {
    name: input.displayName?.trim() || spec.name,
    description: spec.summary,
    sections,
    itemCount: included.length,
    excluded: spec.excluded.filter((line) => !bought.has(line.trim().toLowerCase())),
    extras,
    frequency: cadence.kind === "one_time" ? null : cadence.visits,
    cadence,
    property: propertyFacts(spec, input.home, selection, input.sizeLabel ?? null),
  };
}

/** "Every 14 days, $300.00 per calendar month": how often and what the price is for, in one line. */
export function cadenceWords(cadence: Cadence, amountCents: number | null | undefined): string {
  if (cadence.kind === "one_time") return cadence.visits;
  return `${cadence.visits}, ${amountCents ? `${formatCents(amountCents)} ` : "priced "}${cadence.price}`;
}

/** "Inside the oven × 2" */
export const extraWords = (extra: Pick<SummaryExtra, "label" | "quantity">) => (extra.quantity > 1 ? `${extra.label} × ${extra.quantity}` : extra.label);

/** The longest scope a visit keeps. Long enough for every published task a service may list, with its extras. */
export const SCOPE_LIMIT = 12_000;

/**
 * A visit's scope inside one sentence of a decision or a notice, which has room for a paragraph. Cut between tasks and
 * said so, never mid-word: a scope longer than the notice used to stop the booking it belonged to.
 */
export function briefScope(scope: string, max = 1200): string {
  if (scope.length <= max) return scope;
  const lines = scope.split("\n");
  const kept: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > max) break;
    kept.push(line);
    length += line.length + 1;
  }
  if (!kept.length) return `${scope.slice(0, max - 1).trimEnd()}…`;
  const left = lines.length - kept.length;
  return `${kept.join("\n")}\nand ${left} more line${left === 1 ? "" : "s"}, listed on the visit`;
}

/** The same summary as the crew's scope: every task, the extras bought and what is left out. */
export function summaryScope(summary: BookingSummary): string {
  const lines = [summary.description || summary.name];
  for (const section of summary.sections) for (const item of section.items) lines.push(`- ${section.title ? `${section.title}: ` : ""}${item}`);
  if (summary.extras.length) lines.push(`Extras booked: ${summary.extras.map(extraWords).join("; ")}.`);
  if (summary.excluded.length) lines.push(`Not included: ${summary.excluded.join("; ")}.`);
  return lines.join("\n").slice(0, SCOPE_LIMIT);
}
