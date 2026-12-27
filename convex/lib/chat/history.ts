/**
 * One list out of several (convex/chatHistory.ts): conversations with Selestial AI and private conversations with
 * agents live in different tables, and are read together newest first without copying either.
 *
 * Every row has one place in one total order (`compare`), and a cursor is a place in that order, never a position per
 * table. A page is everything between two places. So rows that share a moment are neither repeated nor skipped, and a
 * page that was already read keeps its far edge when a conversation moves up: the row it pushed down stays on the page.
 */

/** Rank 0: Selestial AI. Rank 1: agents (one table, so its creation times order it). */
export type Place = { at: number; rank: 0 | 1; ct: number; id: string };

/** Negative when `a` is listed before `b`: later activity first, then Selestial AI, then the newer record. */
export function compare(a: Place, b: Place): number {
  if (a.at !== b.at) return b.at - a.at;
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.ct !== b.ct) return b.ct - a.ct;
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
}

export const placeCursor = (place: Place): string => JSON.stringify([place.at, place.rank, place.ct, place.id]);

/** A cursor back to its place. Anything unreadable is the top of the list, never an error or another person's place. */
export function parsePlace(cursor: string | null | undefined): Place | null {
  if (!cursor || cursor.length > 200) return null;
  try {
    const [at, rank, ct, id] = JSON.parse(cursor) as unknown[];
    if (typeof at !== "number" || !Number.isFinite(at) || (rank !== 0 && rank !== 1) || typeof ct !== "number" || !Number.isFinite(ct) || typeof id !== "string") return null;
    return { at, rank, ct, id };
  } catch {
    return null;
  }
}

export type Span = { after: Place | null; until: Place | null; limit: number };

/**
 * Reads one source's rows inside the span, already newest first. It reads at most `limit` + 1 rows it can use, and
 * finishes a run of rows that share a moment, so a tie is never cut in two.
 */
export async function readSpan<Row>(rows: AsyncIterable<Row>, placeOf: (row: Row) => Place, span: Span): Promise<{ place: Place; row: Row }[]> {
  const out: { place: Place; row: Row }[] = [];
  for await (const row of rows) {
    const place = placeOf(row);
    const last = out.at(-1)?.place;
    if (out.length > span.limit && last && !(last.at === place.at && last.ct === place.ct)) break;
    if (span.after && compare(place, span.after) <= 0) continue;
    if (span.until && compare(place, span.until) > 0) {
      if (place.at < span.until.at) break;
      continue;
    }
    out.push({ place, row });
  }
  return out;
}

/** The page itself: every source merged, cut at `limit`, with the cursor to continue from, or null when nothing is left in the span. */
export function mergePage<Row>(sources: { place: Place; row: Row }[][], limit: number): { rows: { place: Place; row: Row }[]; cursor: string | null } {
  const all = sources.flat().sort((a, b) => compare(a.place, b.place));
  const rows = all.slice(0, limit);
  return { rows, cursor: all.length > limit ? placeCursor(rows[rows.length - 1].place) : null };
}

/**
 * What a search box holds: a word that is an agent's name (or the start of one, when it is all there is) narrows to that
 * agent, and the rest is looked for in titles.
 */
export function readSearch<Id extends string>(query: string, names: readonly { id: Id; name: string }[]): { who: Id[]; words: string } {
  const text = query.trim().replace(/\s+/g, " ").slice(0, 200);
  const lower = text.toLowerCase();
  if (lower.length >= 2) {
    const whole = names.filter((entry) => entry.name.toLowerCase().startsWith(lower));
    if (whole.length) return { who: whole.map((entry) => entry.id), words: "" };
  }
  for (const entry of names) {
    const name = entry.name.toLowerCase();
    if (lower.startsWith(`${name} `)) return { who: [entry.id], words: text.slice(name.length + 1).trim() };
    if (lower.endsWith(` ${name}`)) return { who: [entry.id], words: text.slice(0, -(name.length + 1)).trim() };
  }
  return { who: [], words: text };
}
