/**
 * A tool's result, made to fit what a model is sent. Cut at a length, a result loses its last records in the middle of one,
 * with nothing to say so, and the model answers from what is left as if it were everything: the busier the company, the more
 * wrong the answer. Here whole records are left out, from the end of the longest list, and the first thing said is how many.
 */

/** How much of one result a model is sent, in both engines. */
export const RESULT_CHARS = 20_000;
/** A draft is read to be written again in full: read in part, the rest of it would be lost with the new version. */
const ROOMS: Record<string, number> = { read_draft: 210_000 };
export const roomFor = (tool: string) => ROOMS[tool] ?? RESULT_CHARS;
/** What the words round a result take, so one that was made to fit once is never cut a second time. */
export const AROUND = 2_500;

const size = (value: unknown) => JSON.stringify(value)?.length ?? 0;
type Spot = { holder: Record<string, unknown> | unknown[]; key: string | number; name: string; value: unknown[] | string; size: number };

/** Every list and long text inside a value, with where it is. */
function spots(value: unknown, name: string, holder: Spot["holder"], key: string | number, out: Spot[]): void {
  if (typeof value === "string") {
    if (value.length > 400) out.push({ holder, key, name, value, size: size(value) });
  } else if (Array.isArray(value)) {
    if (value.length > 1) out.push({ holder, key, name, value, size: size(value) });
    value.forEach((item, index) => spots(item, name, value, index, out));
  } else if (value && typeof value === "object") for (const [inner, item] of Object.entries(value)) spots(item, inner, value as Record<string, unknown>, inner, out);
}

const NOTE_ROOM = 600;

export function fitJson(value: unknown, room: number = RESULT_CHARS): string {
  const whole = JSON.stringify(value) ?? "null";
  if (whole.length <= room) return whole;
  const root: Record<string, unknown> = { result: JSON.parse(whole) as unknown };
  const wrapped = root.result === null || typeof root.result !== "object" || Array.isArray(root.result);
  const target = room - Math.min(NOTE_ROOM, Math.floor(room / 2));
  /** What was shortened, by the name a reader knows it by, with its first length. */
  const cut = new Map<string, { of: number; left: number; text: boolean }>();
  for (let tries = 0; tries < 60 && size(wrapped ? root : root.result) > target; tries += 1) {
    const found: Spot[] = [];
    spots(root.result, "result", root, "result", found);
    // The longest list first. A long text only once no list is longer than it.
    const longest = found.sort((a, b) => b.size - a.size)[0];
    if (!longest) break;
    const over = size(wrapped ? root : root.result) - target;
    const text = typeof longest.value === "string";
    const keep = Math.max(text ? 200 : 1, Math.min(longest.value.length - 1, Math.floor(longest.value.length * Math.max(0.05, 1 - (over * 1.05) / longest.size))));
    const kept = text ? (longest.value as string).slice(0, keep) : (longest.value as unknown[]).slice(0, keep);
    (longest.holder as Record<string | number, unknown>)[longest.key] = kept;
    const before = cut.get(longest.name);
    cut.set(longest.name, { of: before?.of ?? longest.value.length, left: kept.length, text });
  }
  const parts = [...cut].map(([name, row]) => (row.text ? `${name}: its first ${row.left} characters of ${row.of}` : `${name}: ${row.left} of ${row.of}`)).join("; ").slice(0, 220);
  const notWhole = `Only part of this fits here (${parts}). Take counts and totals from the summary, never from this list, and don't say it is everything. Ask again for less at a time (fewer days, one stage, one person) to see the rest.`;
  const fitted = JSON.stringify(wrapped ? { notWhole, ...root } : { notWhole, ...(root.result as Record<string, unknown>) });
  return fitted.length <= room ? fitted : JSON.stringify({ notWhole: "This result was too long to show. Ask again for less at a time." }).slice(0, room);
}
