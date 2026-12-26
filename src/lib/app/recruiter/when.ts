/**
 * When a role works, as the days and hours picked on screen and as the words saved with it. A role's availability is one
 * sentence of the Owner's (applicants read it), so what they wrote elsewhere must never be bent to fit: words that
 * don't come from these controls are read as `null`, and the screen shows them as they are.
 */
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export type Day = (typeof DAYS)[number];
export type When = { days: Day[]; hours: string };

const PRESET: [string, readonly Day[]][] = [
  ["Any day of the week", DAYS],
  ["Weekdays", DAYS.slice(0, 5)],
  ["Weekends", DAYS.slice(5)],
];

export function sayWhen({ days, hours }: When): string {
  const chosen = DAYS.filter((day) => days.includes(day));
  if (!chosen.length) return "";
  const words = PRESET.find(([, set]) => set.length === chosen.length && set.every((day) => chosen.includes(day)))?.[0] ?? chosen.join(", ");
  return hours.trim() ? `${words}, ${hours.trim()}` : words;
}

export function readWhen(words: string): When | null {
  if (!words.trim()) return { days: [], hours: "" };
  const parts = words.split(", ");
  const preset = PRESET.find(([label]) => label === parts[0]);
  const count = preset ? 1 : parts.findIndex((part) => !DAYS.some((day) => day === part));
  const cut = count === -1 ? parts.length : count;
  const when: When = { days: preset ? [...preset[1]] : (parts.slice(0, cut) as Day[]), hours: parts.slice(cut).join(", ") };
  return sayWhen(when) === words ? when : null;
}
