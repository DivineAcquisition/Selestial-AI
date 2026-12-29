/**
 * Changes to a role's rules as an owner says them in chat ("make Sunday preferred", "worth 25 points"), applied to a copy.
 * Saying what a change would do and saving it run the same function, so the preview is the change.
 */
import { userError } from "../../errors";
import { WEEKDAYS } from "../formDefinition";
import { clockWords } from "./rules";
import type { Rubric, Rule } from "./shapes";
import { shared } from "./templates";

export type RuleChange =
  | { do: "set"; rule: string; use?: Rule["use"]; weight?: number; label?: string; ask?: string; value?: number; days?: string[]; match?: "all" | "any"; from?: number; to?: number }
  | { do: "remove"; rule: string }
  /** Some of a rule's days stop being required and earn points instead: the rest stay required. */
  | { do: "prefer_days"; rule: string; days: string[]; weight?: number }
  | { do: "threshold"; value: number };

const find = (rules: Rule[], key: string) => {
  const rule = rules.find((row) => row.key === key || row.label.toLowerCase() === key.trim().toLowerCase());
  if (!rule) throw userError(`There is no rule called "${key}". The rules are: ${rules.map((row) => row.key).join(", ") || "none yet"}.`);
  return rule;
};
const weekdays = (days: string[]): string[] => {
  const good = WEEKDAYS.filter((day) => days.some((name) => name.trim().toLowerCase() === day.toLowerCase()));
  if (!good.length || good.length !== new Set(days.map((day) => day.trim().toLowerCase())).size) throw userError("Name days of the week, such as Sunday.");
  return [...good];
};
const joined = (days: string[], word: string) => (days.length < 2 ? days.join("") : `${days.slice(0, -1).join(", ")} ${word} ${days.at(-1)}`);
const free = (rules: Rule[], wanted: string) => {
  let key = wanted;
  for (let index = 2; rules.some((row) => row.key === key); index += 1) key = `${wanted}_${index}`;
  return key;
};

/** `reshared`: the points no longer added up to 100, so they were shared out again in the same proportions. */
export function applyChanges(rubric: Rubric, changes: RuleChange[]): { rubric: Rubric; reshared: boolean } {
  let rules = rubric.rules.map((rule) => ({ ...rule }));
  let threshold = rubric.threshold;
  let pointsSet = false;
  for (const change of changes) {
    if (change.do === "threshold") {
      threshold = change.value;
      continue;
    }
    const rule = find(rules, change.rule);
    if (change.do === "remove") {
      rules = rules.filter((row) => row.key !== rule.key);
      continue;
    }
    if (change.do === "prefer_days") {
      if (rule.test.kind !== "hours" && !(rule.test.kind === "includes" && rule.field === "availableDays")) throw userError(`"${rule.label}" isn't about days.`);
      const named = rule.test.kind === "hours" ? rule.test.days : rule.test.values;
      const moving = weekdays(change.days);
      const left = named.filter((day) => !moving.includes(day));
      if (moving.some((day) => !named.includes(day))) throw userError(`"${rule.label}" doesn't name ${joined(moving, "or")}.`);
      if (!left.length) throw userError(`That would leave "${rule.label}" with no days. Make the whole rule preferred instead.`);
      const hours = rule.test.kind === "hours" ? `, ${clockWords(rule.test.from)} to ${clockWords(rule.test.to)}` : "";
      const words = (days: string[], match: "all" | "any") => `Can work ${joined(days, match === "all" ? "and" : "or")}${hours}`;
      const over = (days: string[]): Rule["test"] => (rule.test.kind === "hours" ? { ...rule.test, days, atLeast: undefined } : { kind: "includes", values: days, match: (rule.test as { match: "all" | "any" }).match });
      const strip = (test: Rule["test"]): Rule["test"] => JSON.parse(JSON.stringify(test));
      // A preference for more time on the same days would count the moved days twice: it keeps only the days still required.
      rules = rules.flatMap((row): Rule[] => {
        if (row.use !== "preferred" || row.field !== rule.field || row.test.kind !== "hours" || !row.test.days.some((day) => moving.includes(day))) return [row];
        const days = row.test.days.filter((day) => !moving.includes(day));
        if (!days.length) return [];
        const span = `${clockWords(row.test.from)} to ${clockWords(row.test.to)}`;
        return [{ ...row, test: strip({ ...row.test, days, atLeast: undefined }), label: row.label.startsWith("Also free") ? `Also free from ${span} on ${joined(days, "and")}` : `Can work ${joined(days, "and")}, ${span}` }];
      });
      const at = rules.findIndex((row) => row.key === rule.key);
      rules[at] = { ...rule, test: strip(over(left)), label: words(left, "all") };
      rules.splice(at + 1, 0, { ...rule, key: free(rules, `${rule.key}_${moving[0].toLowerCase()}`), use: "preferred", weight: change.weight ?? 20, label: words(moving, "all"), test: strip(over(moving)), ask: `Can you also work ${joined(moving, "and")}${hours}?` });
      continue;
    }
    const at = rules.findIndex((row) => row.key === rule.key);
    const next: Rule = { ...rule, ...(change.label ? { label: change.label } : {}), ...(change.ask ? { ask: change.ask } : {}) };
    if (change.use && change.use !== rule.use) {
      next.use = change.use;
      next.weight = change.use === "preferred" ? (change.weight ?? 20) : 0;
    } else if (change.weight !== undefined) {
      if (rule.use !== "preferred") throw userError(`"${rule.label}" is ${rule.use === "required" ? "required" : "for a person to check"}, so it has no points.`);
      next.weight = change.weight;
      pointsSet = true;
    }
    if (change.value !== undefined) {
      if (rule.test.kind !== "at_least") throw userError(`"${rule.label}" isn't a minimum number.`);
      next.test = { kind: "at_least", value: change.value };
    }
    if (change.days || change.match || change.from !== undefined || change.to !== undefined) {
      if (rule.test.kind === "hours") next.test = { ...rule.test, ...(change.days ? { days: weekdays(change.days) } : {}), ...(change.match ? { match: change.match } : {}), ...(change.from !== undefined ? { from: change.from } : {}), ...(change.to !== undefined ? { to: change.to } : {}) };
      else if (rule.test.kind === "includes" && rule.field === "availableDays") {
        if (change.from !== undefined || change.to !== undefined) throw userError(`"${rule.label}" reads days only. Its application doesn't ask for hours.`);
        next.test = { ...rule.test, ...(change.days ? { values: weekdays(change.days) } : {}), ...(change.match ? { match: change.match } : {}) };
      } else throw userError(`"${rule.label}" isn't about days or hours.`);
      if (!change.label) {
        const test = next.test;
        const days = test.kind === "hours" ? test.days : test.kind === "includes" ? test.values : [];
        const match = test.kind === "hours" || test.kind === "includes" ? test.match : "all";
        next.label = `Can work ${joined(days, match === "all" ? "and" : "or")}${test.kind === "hours" ? `, ${clockWords(test.from)} to ${clockWords(test.to)}` : ""}`;
      }
    }
    rules[at] = next;
  }
  const preferred = rules.filter((rule) => rule.use === "preferred");
  const total = preferred.reduce((sum, rule) => sum + rule.weight, 0);
  // Points an owner named exactly are left alone, so a total that is off is shown to them instead of quietly changed.
  const reshared = !pointsSet && preferred.length > 0 && total !== 100 && total > 0;
  if (reshared) {
    const again = shared(preferred);
    rules = rules.map((rule) => again.find((row) => row.key === rule.key) ?? rule);
  }
  return { rubric: { ...rubric, threshold, rules }, reshared };
}
