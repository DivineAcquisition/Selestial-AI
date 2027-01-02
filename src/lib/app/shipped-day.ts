/** "December 6, 2026" for a ship date written YYYY-MM-DD. A calendar day, not a moment: the same words in every time zone. */
export function formatShipped(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
