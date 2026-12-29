/** A notice's choices as a sentence, for Settings. Pure. */
import { RULES } from "./catalog";
import type { Rule } from "./settings";

/** "5 minutes", "24 hours", "3 days". */
export function minutesWords(minutes: number): string {
  const [n, unit] = minutes >= 48 * 60 && minutes % (24 * 60) === 0 ? [minutes / (24 * 60), "day"] : minutes >= 60 && minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

export function ruleWords(rule: Pick<Rule, "key" | "sms" | "email" | "mode" | "minutes">): string {
  const { timing } = RULES[rule.key];
  const how = rule.sms && rule.email ? (rule.mode === "both" ? "A text and an email" : RULES[rule.key].channels[0] === "email" ? "An email, or a text if an email can't go" : "A text, or an email if a text can't go") : rule.sms ? "A text" : rule.email ? "An email" : "No channel chosen";
  if (!timing || rule.minutes === null) return `${how}.`;
  return rule.key === "running_late" ? `${how}. Waiting for you, it is passed on after ${minutesWords(rule.minutes)}.` : `${how}, ${minutesWords(rule.minutes)} ${timing.when} ${timing.from}.`;
}
