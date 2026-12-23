/**
 * Both versions of a setup conflict, field by field, so the owner can choose knowingly (audit finding 05:
 * conflicting versions are kept side by side, never discarded). Pure.
 */
import { OUTCOMES, outcomeOf } from "../../../../convex/lib/setup/outcomes";
import { PRIORITY_INFO } from "../../../../convex/lib/setup/path";
import type { Priority } from "../../../../convex/lib/setup/schema";
import type { Patch } from "./autosave";
import type { Form } from "./steps";

export type CompareRow = { field: string; label: string; yours: string; saved: string };

const NOT_SET = "Not set";
const priority = (value: unknown) => (typeof value === "string" ? (PRIORITY_INFO.some((row) => row.id === value) ? OUTCOMES[outcomeOf(value as Priority)].title : value) : value);

function words(value: unknown): string {
  if (value === undefined || value === null || value === "") return NOT_SET;
  if (Array.isArray(value)) return value.length ? value.map(String).join(", ") : NOT_SET;
  return String(value);
}

/** Turns an internal key ("service_area" or "serviceArea") into words a person reads. */
export function humanize(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : key;
}

/** Every field this tab changed, with its value here and the value saved elsewhere. Unchanged fields are left out. */
export function compareRows(pending: Patch, saved: Form, labelOf: (group: "answers" | "facts", key: string) => string = (_group, key) => humanize(key)): CompareRow[] {
  const rows: CompareRow[] = [];
  const add = (field: string, label: string, yours: unknown, theirs: unknown) => {
    const row = { field, label, yours: words(yours), saved: words(theirs) };
    if (row.yours !== row.saved) rows.push(row);
  };
  if (pending.priority !== undefined) add("priority", "Main goal", priority(pending.priority), priority(saved.priority));
  if (pending.secondary !== undefined) add("secondary", "Other goals", pending.secondary.map(priority), saved.secondary.map(priority));
  if (pending.deferred !== undefined) add("deferred", "Set aside for later", pending.deferred.map(priority), saved.deferred.map(priority));
  if (pending.methods !== undefined) add("methods", "How Selestial learns about the business", pending.methods, saved.methods);
  if (pending.company?.name !== undefined) add("company.name", "Business name", pending.company.name, saved.name);
  if (pending.company?.timezone !== undefined) add("company.timezone", "Time zone", pending.company.timezone, saved.timezone);
  for (const [key, value] of Object.entries(pending.answers ?? {})) add(`answers.${key}`, labelOf("answers", key), value, saved.answers[key]);
  for (const [key, value] of Object.entries(pending.facts ?? {})) add(`facts.${key}`, labelOf("facts", key), value, saved.facts[key]);
  return rows;
}
