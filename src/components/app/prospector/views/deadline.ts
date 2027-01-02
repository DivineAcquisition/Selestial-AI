/** When a bid closes, in words. An instant is said in the company's own time with its zone; a day alone is never given an hour. Pure. */
export type Deadline = { deadlineAt: number | null; deadlineText: string | null };

export function deadlineWords({ deadlineAt, deadlineText }: Deadline, timezone: string): { main: string; note: string | null } | null {
  if (deadlineAt !== null) return { main: new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(deadlineAt)), note: null };
  if (!deadlineText) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(deadlineText);
  const main = day ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(new Date(`${day[0]}T12:00:00Z`)) : deadlineText;
  return { main, note: "The time or time zone isn’t stated. Check the notice." };
}

/** The same on a row: the day, and how soon when it is near. */
export function deadlineShort(row: Deadline, timezone: string, now: number): string | null {
  const day = (at: number, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric" }).format(new Date(at));
  if (row.deadlineAt !== null) {
    const hours = (row.deadlineAt - now) / 3_600_000;
    if (now && hours > 0 && hours < 48) return `Due in ${hours < 1 ? "under an hour" : `${Math.floor(hours)} hour${Math.floor(hours) === 1 ? "" : "s"}`}`;
    return `Due ${day(row.deadlineAt, timezone)}`;
  }
  const date = /^(\d{4}-\d{2}-\d{2})/.exec(row.deadlineText ?? "");
  return date ? `${day(Date.parse(`${date[1]}T12:00:00Z`), "UTC")}, no time given` : null;
}

export const toneOf = (evidence: "open_bid" | "check_deadline" | "planned" | "signal" | "over") => (evidence === "open_bid" ? ("bid" as const) : evidence === "check_deadline" ? ("check" as const) : evidence === "signal" ? ("signal" as const) : ("quiet" as const));
