/**
 * Weekly hours as people enter them, and as they are stored. A stored window is on one day, so a night from 9 PM to 6 AM is
 * two: 9 PM to midnight, and midnight to 6 AM the next day. A row holds the night whole, with an end that is not after its
 * start. An end of midnight is 0.
 */
export type StoredWindow = { weekday: number; startMinute: number; endMinute: number };
export type HoursRow = { weekday: number; startMinute: number; endMinute: number };

const next = (weekday: number) => (weekday + 1) % 7;

export const overnight = (row: Pick<HoursRow, "startMinute" | "endMinute">) => row.endMinute !== 0 && row.endMinute < row.startMinute;
export const rowOk = (row: Pick<HoursRow, "startMinute" | "endMinute">) => row.endMinute === 0 || row.endMinute !== row.startMinute;

/** Stored windows as rows: a window that runs to midnight and one that starts the next day are joined when they make one night. */
export function rowsOf(windows: readonly StoredWindow[]): HoursRow[] {
  const sorted = [...windows].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  const joined = new Set<StoredWindow>();
  const mornings = new Map<StoredWindow, StoredWindow>();
  for (const evening of sorted) {
    if (evening.endMinute !== 1440 || evening.startMinute === 0) continue;
    const morning = sorted.find((row) => row.weekday === next(evening.weekday) && row.startMinute === 0 && row.endMinute < evening.startMinute && !joined.has(row));
    if (!morning) continue;
    joined.add(morning);
    mornings.set(evening, morning);
  }
  return sorted.filter((row) => !joined.has(row)).map((row) => ({ weekday: row.weekday, startMinute: row.startMinute, endMinute: mornings.get(row)?.endMinute ?? row.endMinute % 1440 }));
}

/** Rows as stored windows. */
export function windowsOf(rows: readonly HoursRow[]): StoredWindow[] {
  return rows.flatMap((row) =>
    row.endMinute === 0
      ? [{ ...row, endMinute: 1440 }]
      : overnight(row)
        ? [
            { ...row, endMinute: 1440 },
            { weekday: next(row.weekday), startMinute: 0, endMinute: row.endMinute },
          ]
        : [row],
  );
}

/**
 * For a form with one row a day: the first row of each day to edit, and the rest, which are kept and saved again as they
 * are for as long as their day is worked.
 */
export function firstRows(windows: readonly StoredWindow[]): { first: Record<number, HoursRow | null>; rest: HoursRow[] } {
  const first: Record<number, HoursRow | null> = { 0: null, 1: null, 2: null, 3: null, 4: null, 5: null, 6: null };
  const rest: HoursRow[] = [];
  for (const row of rowsOf(windows)) {
    if (first[row.weekday]) rest.push(row);
    else first[row.weekday] = row;
  }
  return { first, rest };
}
