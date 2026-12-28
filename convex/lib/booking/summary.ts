/**
 * What a customer is buying, in one shape: every published task grouped by room, what isn't included, the
 * extras they chose with quantities, how often, and the facts about the property the price used. The review
 * before paying, the confirmation, the crew's visit and the invoice are all written from this, so they agree.
 *
 * Built from one service version and the customer's own choices. Access answers, team notes, costs and labor
 * are not in it.
 */
import { scheduleLabel } from "../services/words";
import type { Schedule, Spec } from "../services/spec";
import type { HomeFacts, Selection } from "./logic";

export type SummaryExtra = { id: string; label: string; quantity: number; included: boolean };

export type BookingSummary = {
  name: string;
  description: string;
  /** Every published task, in the service's own order, under its room or section. An empty title is "no section". */
  sections: { title: string; items: string[] }[];
  itemCount: number;
  excluded: string[];
  extras: SummaryExtra[];
  /** How often, or null for one visit. */
  frequency: string | null;
  property: { label: string; value: string }[];
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function propertyFacts(spec: Spec, home: HomeFacts, selection: Selection | null, sizeLabel: string | null): BookingSummary["property"] {
  const out: BookingSummary["property"] = [];
  const area = spec.pricing.method === "size_bands" || spec.pricing.method === "per_area" ? spec.pricing.unit : null;
  if (area && home.area !== undefined) out.push({ label: "Size", value: sizeLabel ?? `${home.area.toLocaleString("en-US")} ${area === "sq_ft" ? "sq ft" : "m²"}` });
  if (spec.pricing.method === "bed_bath") {
    if (home.bedrooms !== undefined) out.push({ label: "Bedrooms", value: String(home.bedrooms) });
    if (home.bathrooms !== undefined) out.push({ label: "Bathrooms", value: String(home.bathrooms + (home.halfBaths ?? 0) * 0.5) });
  }
  if (spec.str?.enabled && home.beds !== undefined) out.push({ label: "Beds", value: String(home.beds) });
  const units = selection?.units ?? home.units;
  if (spec.pricing.method === "per_unit" && units !== undefined) out.push({ label: "Quantity", value: plural(units, spec.pricing.unitWord) });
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

export function bookingSummary(spec: Spec, input: { displayName?: string; home: HomeFacts; selection: Selection | null; sizeLabel?: string | null }): BookingSummary {
  const sections: BookingSummary["sections"] = [];
  for (const item of spec.included) {
    const title = item.section?.trim() ?? "";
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
  return {
    name: input.displayName?.trim() || spec.name,
    description: spec.summary,
    sections,
    itemCount: spec.included.length,
    excluded: spec.excluded.filter((line) => !bought.has(line.trim().toLowerCase())),
    extras,
    frequency: selection?.schedule && spec.modifiers.recurring.enabled ? scheduleLabel(selection.schedule as Schedule) : null,
    property: propertyFacts(spec, input.home, selection, input.sizeLabel ?? null),
  };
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
