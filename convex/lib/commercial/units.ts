/** Pure, so the workspace and the backend say an amount the same way. */

/** "1 case", "7 cases", "2 boxes": the unit as people say it. */
export function countWords(count: number, unit: string): string {
  if (count === 1 || /s$/i.test(unit)) return `${count} ${unit}`;
  return `${count} ${unit}${/(x|z|ch|sh)$/i.test(unit) ? "es" : "s"}`;
}
